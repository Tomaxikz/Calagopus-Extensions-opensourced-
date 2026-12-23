use super::validate;
use axum::http::StatusCode;
use base64::{Engine, engine::general_purpose::STANDARD};
use compact_str::CompactString;
use indexmap::IndexMap;
use serde_json::{Value, json};
use shared::{State, models::server::Server, response::ApiResponse};
use std::{collections::HashMap, sync::Arc, time::Duration};
use tokio::io::AsyncReadExt;
use uuid::Uuid;
use wings_api::InstallationScript;

const SCRIPT: &str = include_str!("runtime/git.sh");
const RESULT_PREFIX: &str = "@@RESULT ";
const OUTPUT_LIMIT: u64 = 16 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Op {
    Status,
    Diff,
    Branches,
    Fetch,
    Pull,
    Push,
    Commit,
    Switch,
    Discard,
    AbortMerge,
    Clone,
}

impl Op {
    pub fn name(self) -> &'static str {
        match self {
            Self::Status => "status",
            Self::Diff => "diff",
            Self::Branches => "branches",
            Self::Fetch => "fetch",
            Self::Pull => "pull",
            Self::Push => "push",
            Self::Commit => "commit",
            Self::Switch => "switch",
            Self::Discard => "discard",
            Self::AbortMerge => "abort-merge",
            Self::Clone => "clone",
        }
    }

    pub fn is_write(self) -> bool {
        !matches!(self, Self::Status | Self::Diff | Self::Branches)
    }

    fn uses_network(self) -> bool {
        matches!(self, Self::Fetch | Self::Pull | Self::Push | Self::Clone)
    }

    pub fn timeout(self) -> Duration {
        Duration::from_secs(if self.uses_network() { 600 } else { 120 })
    }
}

#[derive(Debug)]
pub struct Failure {
    pub code: String,
    pub message: String,
    pub conflicts: Vec<String>,
    pub status: StatusCode,
}

impl Failure {
    fn new(code: &str, message: impl Into<String>, status: StatusCode) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            conflicts: Vec::new(),
            status,
        }
    }

    pub fn into_response(self) -> ApiResponse {
        ApiResponse::new_serialized(json!({
            "errors": [self.message],
            "code": self.code,
            "conflicts": self.conflicts,
        }))
        .with_status(self.status)
    }
}

pub struct Invocation {
    pub op: Op,
    pub image: String,
    pub env: IndexMap<CompactString, Value>,
    pub secrets: Vec<String>,
}

impl Invocation {
    pub fn new(op: Op, image: &str, identity: (&str, &str)) -> Self {
        let mut invocation = Self {
            op,
            image: image.to_string(),
            env: IndexMap::new(),
            secrets: Vec::new(),
        };
        invocation.set("FT_GIT_OP", op.name());
        invocation.set(
            "FT_GIT_TIMEOUT",
            if op.uses_network() { "540" } else { "90" },
        );
        invocation.set("FT_GIT_NAME", identity.0);
        invocation.set("FT_GIT_EMAIL", identity.1);
        invocation
    }

    pub fn set(&mut self, key: &str, value: impl Into<String>) -> &mut Self {
        self.env.insert(key.into(), Value::String(value.into()));
        self
    }

    pub fn path(&mut self, path: &str) -> &mut Self {
        self.set("FT_GIT_PATH", path)
    }

    pub fn token(&mut self, token: &str, host: &str) -> &mut Self {
        self.set("FT_GIT_TOKEN", token);
        self.set("FT_GIT_TOKEN_HOST", host);
        self.secrets.push(token.to_string());
        self
    }
}

static LOCKS: std::sync::LazyLock<std::sync::Mutex<HashMap<Uuid, Arc<tokio::sync::Mutex<()>>>>> =
    std::sync::LazyLock::new(Default::default);

fn lock_for(server: Uuid) -> Arc<tokio::sync::Mutex<()>> {
    let mut locks = LOCKS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    locks.retain(|_, lock| Arc::strong_count(lock) > 1);
    locks.entry(server).or_default().clone()
}

pub fn parse_result(output: &[u8]) -> Option<Value> {
    String::from_utf8_lossy(output)
        .lines()
        .rev()
        .find_map(|line| line.trim().strip_prefix(RESULT_PREFIX))
        .and_then(|json| serde_json::from_str::<Value>(json).ok())
        .filter(Value::is_object)
}

pub fn decode(value: &Value, key: &str) -> Vec<u8> {
    value
        .get(key)
        .and_then(Value::as_str)
        .and_then(|text| STANDARD.decode(text).ok())
        .unwrap_or_default()
}

pub fn decode_text(value: &Value, key: &str) -> String {
    String::from_utf8_lossy(&decode(value, key)).into_owned()
}

pub fn classify(code: &str, output: &str, conflicts: Vec<String>) -> Failure {
    let lower = output.to_lowercase();
    let tail = validate::clean_text(output, 1500);
    let bad = StatusCode::BAD_REQUEST;
    let conflict = StatusCode::CONFLICT;
    match code {
        "git_missing" | "runtime" => Failure::new(code, tail, StatusCode::BAD_GATEWAY),
        "not_repo" => Failure::new(code, "This folder is not inside a git repository", bad),
        "not_found" => Failure::new(code, "The folder does not exist", bad),
        "no_remote" => Failure::new(code, "This repository has no remote named origin", bad),
        "nothing_to_commit" => Failure::new(code, "There is nothing to commit", conflict),
        "git_failed" => {
            let mut failure = if !conflicts.is_empty() || lower.contains("automatic merge failed") {
                Failure::new(
                    "conflict",
                    "The merge stopped because of conflicts. Resolve the conflicting files and commit, or abort the merge.",
                    conflict,
                )
            } else if lower.contains("not possible to fast-forward")
                || lower.contains("diverging branches")
            {
                Failure::new(
                    "not_fast_forward",
                    "The branches have diverged and cannot be fast-forwarded. Pull with merge instead.",
                    conflict,
                )
            } else if lower.contains("[rejected]")
                || lower.contains("non-fast-forward")
                || lower.contains("fetch first")
            {
                Failure::new(
                    "push_rejected",
                    "The remote has commits you do not have. Pull first, then push again.",
                    conflict,
                )
            } else if lower.contains("authentication failed")
                || lower.contains("could not read username")
                || lower.contains("could not read password")
                || lower.contains("invalid username or password")
                || lower.contains("terminal prompts disabled")
                || lower.contains("write access to repository not granted")
                || lower.contains("permission to ") && lower.contains("denied")
                || lower.contains("requested url returned error: 403")
                || lower.contains("requested url returned error: 401")
            {
                Failure::new(
                    "auth",
                    "GitHub rejected the request. Link a GitHub account with access to this repository.",
                    bad,
                )
            } else if lower.contains("repository not found")
                || lower.contains("returned error: 404")
            {
                Failure::new(
                    "repo_not_found",
                    "The repository was not found. For private repositories, link a GitHub account with access.",
                    bad,
                )
            } else if lower.contains("would be overwritten")
                || lower.contains("commit your changes or stash")
                || lower.contains("local changes")
            {
                Failure::new(
                    "local_changes",
                    format!(
                        "Local changes would be overwritten. Commit or discard them first.\n{tail}"
                    ),
                    conflict,
                )
            } else if lower.contains("unable to access") || lower.contains("could not resolve host")
            {
                Failure::new("network", tail, StatusCode::BAD_GATEWAY)
            } else if tail.is_empty() {
                Failure::new(
                    "git_failed",
                    "The git command failed or timed out",
                    StatusCode::BAD_GATEWAY,
                )
            } else {
                Failure::new("git_failed", tail, bad)
            };
            failure.conflicts = conflicts;
            failure
        }
        other => Failure::new(other, tail, bad),
    }
}

pub fn interpret(output: &[u8], secrets: &[String]) -> Result<Value, Failure> {
    let Some(result) = parse_result(output) else {
        return Err(Failure::new(
            "no_result",
            "The node did not return a result for the git command",
            StatusCode::BAD_GATEWAY,
        ));
    };
    if result.get("ok") == Some(&Value::Bool(true)) {
        return Ok(result);
    }
    let refs: Vec<&str> = secrets.iter().map(String::as_str).collect();
    let code = result
        .get("code")
        .and_then(Value::as_str)
        .unwrap_or("git_failed");
    let message = validate::scrub(&decode_text(&result, "error"), &refs);
    let conflicts = decode_text(&result, "conflicts")
        .lines()
        .map(|line| validate::scrub(line, &refs))
        .filter(|line| !line.is_empty())
        .take(200)
        .collect();
    Err(classify(code, &message, conflicts))
}

pub async fn run(
    state: &State,
    server: &Server,
    invocation: Invocation,
) -> Result<Value, ApiResponse> {
    let write = invocation.op.is_write();
    let timeout = invocation.op.timeout();
    let _guard = if write {
        Some(lock_for(server.uuid).lock_owned().await)
    } else {
        None
    };
    let script = InstallationScript {
        container_image: invocation.image.as_str().into(),
        entrypoint: "sh".into(),
        script: SCRIPT.into(),
        environment: invocation.env,
    };
    let client = server
        .node
        .fetch_cached(&state.database)
        .await?
        .api_client(&state.database)
        .await?;
    let output = tokio::time::timeout(timeout, async {
        let mut reader = client
            .post_servers_server_script(
                server.uuid,
                &wings_api::servers_server_script::post::RequestBody {
                    installation_script: script,
                    timeout_seconds: None,
                },
            )
            .await?;
        let mut buffer = Vec::new();
        (&mut reader)
            .take(OUTPUT_LIMIT)
            .read_to_end(&mut buffer)
            .await?;
        Ok::<_, anyhow::Error>(buffer)
    })
    .await
    .map_err(|_| {
        ApiResponse::error("The git command timed out").with_status(StatusCode::GATEWAY_TIMEOUT)
    })?
    .map_err(|error| {
        tracing::warn!(server = %server.uuid, %error, "File Tools git script call failed");
        ApiResponse::error("The node could not run the git command")
            .with_status(StatusCode::BAD_GATEWAY)
    })?;
    interpret(&output, &invocation.secrets).map_err(Failure::into_response)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn b64(text: &str) -> String {
        STANDARD.encode(text)
    }

    #[test]
    fn last_result_line_wins() {
        let output = b"noise\n@@RESULT {\"ok\":false}\nmore\n@@RESULT {\"ok\":true}\n";
        assert_eq!(parse_result(output).unwrap()["ok"], true);
        assert!(parse_result(b"nothing").is_none());
        assert!(parse_result(b"@@RESULT [1]").is_none());
        assert!(parse_result(b"@@RESULT {broken").is_none());
    }

    #[test]
    fn success_payloads_decode() {
        let line = format!(
            "log\n@@RESULT {{\"ok\":true,\"data\":\"{}\"}}\n",
            b64("hello")
        );
        let result = interpret(line.as_bytes(), &[]).unwrap();
        assert_eq!(decode_text(&result, "data"), "hello");
        assert!(decode(&result, "missing").is_empty());
    }

    #[test]
    fn failures_are_scrubbed_and_classified() {
        let token = "ghp_secret_token_value_123456";
        let message =
            format!("fatal: Authentication failed for 'https://oauth:{token}@github.com/o/r'");
        let line = format!(
            "@@RESULT {{\"ok\":false,\"code\":\"git_failed\",\"error\":\"{}\",\"conflicts\":\"\"}}",
            b64(&message)
        );
        let failure = interpret(line.as_bytes(), &[token.to_string()]).unwrap_err();
        assert_eq!(failure.code, "auth");
        assert!(!failure.message.contains(token));
        let leaked = classify(
            "git_failed",
            &validate::scrub(&message, &[token]),
            Vec::new(),
        );
        assert!(!leaked.message.contains(token));
    }

    #[test]
    fn conflicts_are_reported() {
        let line = format!(
            "@@RESULT {{\"ok\":false,\"code\":\"git_failed\",\"error\":\"{}\",\"conflicts\":\"{}\"}}",
            b64("CONFLICT (content): Merge conflict in a.txt\nAutomatic merge failed"),
            b64("a.txt\nb/c.txt\n")
        );
        let failure = interpret(line.as_bytes(), &[]).unwrap_err();
        assert_eq!(failure.code, "conflict");
        assert_eq!(failure.status, StatusCode::CONFLICT);
        assert_eq!(failure.conflicts, vec!["a.txt", "b/c.txt"]);
    }

    #[test]
    fn common_git_errors_map_to_codes() {
        let cases = [
            (
                "fatal: Not possible to fast-forward, aborting.",
                "not_fast_forward",
            ),
            (
                " ! [rejected]        main -> main (fetch first)",
                "push_rejected",
            ),
            (
                "remote: Repository not found.\nfatal: repository 'https://github.com/o/r/' not found",
                "repo_not_found",
            ),
            (
                "error: Your local changes to the following files would be overwritten by merge",
                "local_changes",
            ),
            (
                "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
                "auth",
            ),
            (
                "fatal: unable to access 'https://x/': Could not resolve host: x",
                "network",
            ),
        ];
        for (text, code) in cases {
            assert_eq!(
                classify("git_failed", text, Vec::new()).code,
                code,
                "{text}"
            );
        }
        assert_eq!(classify("git_failed", "", Vec::new()).code, "git_failed");
    }

    #[test]
    fn missing_result_is_a_gateway_error() {
        let failure = interpret(b"just noise", &[]).unwrap_err();
        assert_eq!(failure.status, StatusCode::BAD_GATEWAY);
    }

    #[test]
    fn script_is_embedded_and_clean() {
        let script = SCRIPT;
        assert!(script.starts_with("#!/bin/sh"));
        assert!(script.contains("op_clone"));
        assert!(!script.contains("echo \"$FT_GIT_TOKEN"));
        assert!(!script.contains("set -x"));
    }

    #[test]
    fn active_writers_share_a_lock_and_idle_servers_are_released() {
        let server = Uuid::new_v4();
        let active = lock_for(server);
        let waiting = lock_for(server);
        let other = lock_for(Uuid::new_v4());
        assert!(Arc::ptr_eq(&active, &waiting));
        assert!(!Arc::ptr_eq(&active, &other));

        let previous = Arc::downgrade(&active);
        drop(active);
        assert!(Arc::ptr_eq(&waiting, &lock_for(server)));
        drop(waiting);
        let _next = lock_for(server);
        assert!(previous.upgrade().is_none());
    }

    #[test]
    fn invocation_tracks_secrets() {
        let mut invocation = Invocation::new(Op::Pull, "alpine/git", ("A", "a@example.com"));
        invocation.path("a/b").token("tok", "github.com");
        assert_eq!(invocation.env["FT_GIT_OP"], "pull");
        assert_eq!(invocation.secrets, vec!["tok"]);
        assert!(Op::Pull.is_write() && !Op::Status.is_write());
        assert_eq!(invocation.env["FT_GIT_TIMEOUT"], "540");
        assert_eq!(Op::Clone.timeout().as_secs(), 600);
        assert_eq!(Op::Status.timeout().as_secs(), 120);
    }
}
