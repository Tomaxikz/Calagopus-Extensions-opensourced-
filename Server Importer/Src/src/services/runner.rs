use crate::{
    models::{
        settings::Settings,
        types::{BrowseItem, MAX_SELECTED, TestResponse},
    },
    services::{
        connection::{Resolved, bad},
        validation,
    },
};
use axum::http::StatusCode;
use compact_str::CompactString;
use indexmap::IndexMap;
use serde_json::{Value, json};
use shared::{State, models::server::Server, response::ApiResponse};
use std::{net::IpAddr, time::Duration};
use tokio::io::AsyncReadExt;
use wings_api::{InstallationScript, ServerPowerAction, ServerState, client::WingsClient};

const SHELL: &str = include_str!("../../runtime/importer.sh");
const HEREDOC: &str = "__SERVER_IMPORTER_PY__";

macro_rules! runner_modules {
    ($($name:literal),+ $(,)?) => {
        &[$(($name, include_str!(concat!("../../runtime/importer/", $name)))),+]
    };
}

const MODULES: &[(&str, &str)] = runner_modules![
    "__init__.py",
    "__main__.py",
    "console.py",
    "constants.py",
    "credentials.py",
    "errors.py",
    "formatting.py",
    "hostkeys.py",
    "job.py",
    "localfs.py",
    "panel.py",
    "parsing.py",
    "paths.py",
    "planning.py",
    "process.py",
    "rclone_remote.py",
    "remote.py",
    "report.py",
    "scp_remote.py",
    "sftp_session.py",
    "validation.py",
    "verification.py",
];
const RESULT_PREFIX: &str = "@@RESULT ";
const OPERATION_TIMEOUT: Duration = Duration::from_secs(90);
const OUTPUT_LIMIT: u64 = 16 * 1024 * 1024;

pub fn script() -> String {
    let files = MODULES
        .iter()
        .map(|(name, body)| {
            format!(
                "cat > \"$work/importer/{name}\" <<'{HEREDOC}'\n{}\n{HEREDOC}",
                body.trim_end()
            )
        })
        .collect::<Vec<_>>()
        .join("\n");
    SHELL.replace("{{IMPORTER_PY}}", &files)
}

pub async fn client(state: &State, server: &Server) -> anyhow::Result<WingsClient> {
    server
        .node
        .fetch_cached(&state.database)
        .await?
        .api_client(&state.database)
        .await
}

fn text(value: impl Into<String>) -> Value {
    Value::String(value.into())
}

pub fn connection_env(
    operation: &str,
    conn: &Resolved,
    address: IpAddr,
    path: Option<&str>,
    allow_private: bool,
) -> IndexMap<CompactString, Value> {
    let mut env: IndexMap<CompactString, Value> = IndexMap::new();
    env.insert("IMPORTER_OP".into(), text(operation));
    env.insert("IMPORTER_PROTOCOL".into(), text(conn.protocol.as_str()));
    env.insert("IMPORTER_AUTH".into(), text(conn.auth.as_str()));
    env.insert("IMPORTER_HOST".into(), text(address.to_string()));
    env.insert("IMPORTER_HOST_NAME".into(), text(conn.host.clone()));
    env.insert("IMPORTER_PORT".into(), text(conn.port.to_string()));
    env.insert("IMPORTER_USER".into(), text(conn.username.clone()));
    env.insert(
        "IMPORTER_ALLOW_PRIVATE".into(),
        text(if allow_private { "1" } else { "0" }),
    );
    for (key, value) in [
        ("IMPORTER_PASSWORD", &conn.password),
        ("IMPORTER_SSH_KEY", &conn.ssh_key),
        ("IMPORTER_SSH_KEY_PASSPHRASE", &conn.passphrase),
        ("IMPORTER_FINGERPRINT", &conn.fingerprint),
    ] {
        if let Some(value) = value {
            env.insert(key.into(), text(value.clone()));
        }
    }
    if let Some(path) = path {
        env.insert("IMPORTER_PATH".into(), text(path));
    }
    env
}

pub fn install_script(
    settings: &Settings,
    panel_url: &str,
    job: uuid::Uuid,
    token: &str,
) -> InstallationScript {
    let mut environment: IndexMap<CompactString, Value> = IndexMap::new();
    environment.insert("IMPORTER_PANEL_URL".into(), text(panel_url));
    environment.insert("IMPORTER_JOB".into(), text(job.to_string()));
    environment.insert("IMPORTER_TOKEN".into(), text(token));
    InstallationScript {
        container_image: settings.container_image.as_str().into(),
        entrypoint: "sh".into(),
        script: script().into(),
        environment,
    }
}

fn parse_result(output: &[u8]) -> Result<Value, ApiResponse> {
    let output = String::from_utf8_lossy(output);
    output
        .lines()
        .rev()
        .find_map(|line| line.trim().strip_prefix(RESULT_PREFIX))
        .and_then(|json| serde_json::from_str::<Value>(json).ok())
        .filter(Value::is_object)
        .ok_or_else(|| {
            ApiResponse::error("The remote host check did not return a result")
                .with_status(StatusCode::BAD_GATEWAY)
        })
}

pub async fn run_operation(
    state: &State,
    server: &Server,
    settings: &Settings,
    environment: IndexMap<CompactString, Value>,
) -> Result<Value, ApiResponse> {
    let script = InstallationScript {
        container_image: settings.container_image.as_str().into(),
        entrypoint: "sh".into(),
        script: self::script().into(),
        environment,
    };
    let client = client(state, server).await?;
    let output = tokio::time::timeout(OPERATION_TIMEOUT, async {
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
        ApiResponse::error("The remote host check timed out")
            .with_status(StatusCode::GATEWAY_TIMEOUT)
    })?
    .map_err(|error| {
        tracing::warn!(server = %server.uuid, %error, "Server Importer script call failed");
        ApiResponse::error("The node could not run the remote host check")
            .with_status(StatusCode::BAD_GATEWAY)
    })?;
    parse_result(&output)
}

pub fn test_outcome(result: &Value) -> TestResponse {
    let ok = result.get("ok").and_then(Value::as_bool).unwrap_or(false);
    let (field, fallback) = if ok {
        ("message", "Connection successful")
    } else {
        ("error", "Connection failed")
    };
    let message = result
        .get(field)
        .and_then(Value::as_str)
        .unwrap_or(fallback);
    let fingerprint = result
        .get("fingerprint")
        .and_then(Value::as_str)
        .and_then(|value| validation::normalize_fingerprint(value).ok().flatten());
    TestResponse {
        ok,
        message: validation::clean_text(message, 500),
        fingerprint,
    }
}

pub fn browse_items(result: &Value) -> Result<(Option<String>, Vec<BrowseItem>), ApiResponse> {
    if !result.get("ok").and_then(Value::as_bool).unwrap_or(false) {
        let error = result
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("The remote directory could not be listed");
        return Err(bad(validation::clean_text(error, 500)));
    }
    let path = result
        .get("path")
        .and_then(Value::as_str)
        .and_then(|path| validation::normalize_path(path).ok());
    let items = result
        .get("items")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .take(MAX_SELECTED * 2)
        .filter_map(|item| {
            let name = item.get("name")?.as_str()?;
            let kind = item.get("type")?.as_str()?;
            if !matches!(kind, "file" | "directory" | "symlink") || name.len() > 1024 {
                return None;
            }
            Some(BrowseItem {
                name: validation::clean_text(name, 1024),
                path: validation::normalize_path(item.get("path")?.as_str()?).ok()?,
                kind: kind.to_string(),
                size: item.get("size").and_then(Value::as_i64).unwrap_or(0).max(0),
                modified: item.get("modified").and_then(Value::as_i64),
            })
        })
        .collect();
    Ok((path, items))
}

pub async fn server_state(client: &WingsClient, server: &Server) -> anyhow::Result<ServerState> {
    Ok(client
        .get_servers_server_utilization(server.uuid)
        .await?
        .utilization
        .state)
}

pub async fn stop_server(state: &State, server: &Server) -> anyhow::Result<()> {
    let client = client(state, server).await?;
    if matches!(server_state(&client, server).await?, ServerState::Offline) {
        return Ok(());
    }
    client
        .post_servers_server_power(
            server.uuid,
            &wings_api::servers_server_power::post::RequestBody {
                action: ServerPowerAction::Stop,
                wait_seconds: None,
            },
        )
        .await?;
    let mut last_error = None;
    for _ in 0..90 {
        tokio::time::sleep(Duration::from_secs(1)).await;
        match server_state(&client, server).await {
            Ok(ServerState::Offline) => return Ok(()),
            Ok(_) => last_error = None,
            Err(error) => last_error = Some(error),
        }
    }
    match last_error {
        Some(error) => Err(error),
        None => anyhow::bail!("the server did not stop within 90 seconds"),
    }
}

pub async fn start_server(state: &State, server: &Server) -> anyhow::Result<()> {
    client(state, server)
        .await?
        .post_servers_server_power(
            server.uuid,
            &wings_api::servers_server_power::post::RequestBody {
                action: ServerPowerAction::Start,
                wait_seconds: None,
            },
        )
        .await?;
    Ok(())
}

pub async fn abort_install(state: &State, server: &Server) -> anyhow::Result<bool> {
    match client(state, server)
        .await?
        .post_servers_server_install_abort(server.uuid)
        .await
    {
        Ok(_) => Ok(true),
        Err(wings_api::client::ApiHttpError::Http(StatusCode::CONFLICT, _)) => Ok(false),
        Err(error) => Err(error.into()),
    }
}

pub fn transfer_settings(settings: &Settings) -> Value {
    json!({
        "transfers": settings.rclone_transfers,
        "checkers": settings.rclone_checkers,
        "sftp_concurrency": settings.sftp_concurrency,
        "sftp_connections": settings.sftp_connections,
        "sftp_chunk_size": settings.sftp_chunk_size,
        "multi_thread_streams": settings.multi_thread_streams,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn last_result_line_wins() {
        let output = b"noise\n@@RESULT {\"ok\":false}\nmore\n@@RESULT {\"ok\":true}\n";
        assert_eq!(parse_result(output).unwrap()["ok"], true);
        assert!(parse_result(b"nothing").is_err());
    }

    #[test]
    fn script_inlines_every_module_once() {
        let script = script();
        assert!(!script.contains("{{IMPORTER_PY}}"));
        assert!(SHELL.lines().any(|line| line == "{{IMPORTER_PY}}"));
        for (name, body) in MODULES {
            assert!(body.lines().all(|line| line != HEREDOC), "{name}");
            assert!(script.contains(&format!("cat > \"$work/importer/{name}\" <<'{HEREDOC}'")));
        }
        assert_eq!(
            script.lines().filter(|line| *line == HEREDOC).count(),
            MODULES.len()
        );
    }

    #[test]
    fn every_runner_module_is_embedded() {
        let folder = concat!(env!("CARGO_MANIFEST_DIR"), "/runtime/importer");
        let mut on_disk: Vec<String> = std::fs::read_dir(folder)
            .unwrap()
            .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
            .filter(|name| name.ends_with(".py"))
            .collect();
        on_disk.sort();
        let mut embedded: Vec<&str> = MODULES.iter().map(|(name, _)| *name).collect();
        embedded.sort();
        assert_eq!(on_disk, embedded);
    }

    #[test]
    fn test_outcome_hides_invalid_fingerprints() {
        let outcome = test_outcome(&json!({"ok": true, "fingerprint": "bogus"}));
        assert!(outcome.ok);
        assert!(outcome.fingerprint.is_none());
    }
}
