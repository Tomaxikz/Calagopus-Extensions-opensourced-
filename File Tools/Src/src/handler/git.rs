use crate::model::settings::GitSettings;
use crate::service::git::{
    account, git_settings,
    parse::{self, BranchInfo, LastCommit, StatusEntry},
    runner::{self, Invocation, Op},
    validate,
};
use axum::{extract::Query, http::StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use shared::{
    GetState, State,
    models::{
        server::{GetServer, GetServerActivityLogger, Server},
        user::{GetPermissionManager, GetUser, User},
    },
    response::{ApiResponse, ApiResponseResult},
};
use utoipa::ToSchema;

const READ: [&str; 1] = ["files.read-content"];
const WRITE: [&str; 2] = ["files.create", "files.update"];

fn require(permissions: &GetPermissionManager, keys: &[&str]) -> Result<(), ApiResponse> {
    for key in keys {
        permissions.has_server_permission(key)?;
    }
    Ok(())
}

fn forbidden(message: &str) -> ApiResponse {
    ApiResponse::error(message).with_status(StatusCode::FORBIDDEN)
}

fn identity(user: &User) -> (String, String) {
    let full = [user.name_first.as_deref(), user.name_last.as_deref()]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" ");
    let name = if full.trim().is_empty() {
        user.username.to_string()
    } else {
        full
    };
    (
        validate::identity_part(&name, "Panel user"),
        validate::identity_part(&user.email, "user@panel.invalid"),
    )
}

async fn prepare(
    state: &State,
    server: &Server,
    user: &User,
    op: Op,
    path: &str,
) -> Result<(Invocation, GitSettings), ApiResponse> {
    let settings = git_settings(state).await?;
    if !settings.enabled {
        return Err(forbidden("Git integration is disabled"));
    }
    if server.suspended {
        return Err(forbidden("The server is suspended"));
    }
    if server
        .subuser_ignored_files
        .as_ref()
        .is_some_and(|list| !list.is_empty())
    {
        return Err(forbidden(
            "Git is not available while your file access is restricted",
        ));
    }
    let path = validate::relative_path(path, true).map_err(account::bad)?;
    let (name, email) = identity(user);
    let mut invocation = Invocation::new(op, &settings.container_image, (&name, &email));
    invocation.path(&path);
    Ok((invocation, settings))
}

async fn attach_token(
    state: &State,
    user: &User,
    invocation: &mut Invocation,
    allowed: bool,
) -> Result<(), ApiResponse> {
    if !allowed {
        return Ok(());
    }
    if let Some(token) = account::token(state, user.uuid).await? {
        invocation.token(&token, "github.com");
    }
    Ok(())
}

fn absolute(rel: &str) -> String {
    format!("/{}", rel.trim_matches('/'))
}

#[derive(Deserialize)]
pub struct PathQuery {
    path: Option<String>,
}

#[derive(Deserialize)]
pub struct DiffQuery {
    path: Option<String>,
    file: String,
}

#[derive(Serialize, ToSchema)]
pub struct StatusResponse {
    repo: bool,
    root: String,
    remote: Option<String>,
    head: Option<String>,
    merging: bool,
    last: Option<LastCommit>,
    branch: Option<String>,
    detached: bool,
    upstream: Option<String>,
    ahead: u32,
    behind: u32,
    entries: Vec<StatusEntry>,
}

#[utoipa::path(get, path = "/status", responses((status = OK, body = StatusResponse)))]
pub async fn status(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    server: GetServer,
    Query(query): Query<PathQuery>,
) -> ApiResponseResult {
    require(&permissions, &READ)?;
    let (invocation, _) = prepare(
        &state,
        &server,
        &user,
        Op::Status,
        query.path.as_deref().unwrap_or(""),
    )
    .await?;
    let result = runner::run(&state, &server, invocation).await?;
    let repo = result.get("repo").and_then(Value::as_bool).unwrap_or(false);
    let response = if repo {
        let summary = parse::parse_status(&runner::decode(&result, "status"));
        let remote = runner::decode_text(&result, "remote");
        let head = runner::decode_text(&result, "head");
        StatusResponse {
            repo,
            root: absolute(&runner::decode_text(&result, "root")),
            remote: Some(validate::strip_userinfo(&remote)).filter(|value| !value.is_empty()),
            head: Some(head).filter(|value| !value.is_empty()),
            merging: result
                .get("merging")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            last: parse::parse_last(&runner::decode_text(&result, "last")),
            branch: summary.branch,
            detached: summary.detached,
            upstream: summary.upstream,
            ahead: summary.ahead,
            behind: summary.behind,
            entries: summary.entries,
        }
    } else {
        StatusResponse {
            repo: false,
            root: String::new(),
            remote: None,
            head: None,
            merging: false,
            last: None,
            branch: None,
            detached: false,
            upstream: None,
            ahead: 0,
            behind: 0,
            entries: Vec::new(),
        }
    };
    ApiResponse::new_serialized(response)
        .with_header("cache-control", "no-store")
        .ok()
}

#[derive(Serialize, ToSchema)]
pub struct DiffResponse {
    binary: bool,
    too_large: bool,
    original: String,
    modified: String,
    exists_before: bool,
    exists_after: bool,
}

#[utoipa::path(get, path = "/diff", responses((status = OK, body = DiffResponse)))]
pub async fn diff(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    mut server: GetServer,
    Query(query): Query<DiffQuery>,
) -> ApiResponseResult {
    require(&permissions, &READ)?;
    let file = validate::relative_path(&query.file, false).map_err(account::bad)?;
    let (mut invocation, _) = prepare(
        &state,
        &server,
        &user,
        Op::Diff,
        query.path.as_deref().unwrap_or(""),
    )
    .await?;
    let base =
        validate::relative_path(query.path.as_deref().unwrap_or(""), true).map_err(account::bad)?;
    if server.is_ignored(format!("/{base}/{file}"), false) {
        return Err(ApiResponse::error("file not found").with_status(StatusCode::NOT_FOUND));
    }
    invocation.set("FT_GIT_FILE", file);
    let result = runner::run(&state, &server, invocation).await?;
    let flag = |key: &str| result.get(key).and_then(Value::as_bool).unwrap_or(false);
    ApiResponse::new_serialized(DiffResponse {
        binary: flag("binary"),
        too_large: flag("too_large"),
        original: runner::decode_text(&result, "original"),
        modified: runner::decode_text(&result, "modified"),
        exists_before: flag("exists_before"),
        exists_after: flag("exists_after"),
    })
    .with_header("cache-control", "no-store")
    .ok()
}

#[derive(Serialize, ToSchema)]
pub struct BranchesResponse {
    current: Option<String>,
    branches: Vec<BranchInfo>,
}

#[utoipa::path(get, path = "/branches", responses((status = OK, body = BranchesResponse)))]
pub async fn branches(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    server: GetServer,
    Query(query): Query<PathQuery>,
) -> ApiResponseResult {
    require(&permissions, &READ)?;
    let (invocation, _) = prepare(
        &state,
        &server,
        &user,
        Op::Branches,
        query.path.as_deref().unwrap_or(""),
    )
    .await?;
    let result = runner::run(&state, &server, invocation).await?;
    ApiResponse::new_serialized(BranchesResponse {
        current: Some(runner::decode_text(&result, "current")).filter(|value| !value.is_empty()),
        branches: parse::parse_branches(&runner::decode_text(&result, "branches")),
    })
    .with_header("cache-control", "no-store")
    .ok()
}

#[derive(Deserialize, ToSchema)]
pub struct PathBody {
    path: String,
}

#[derive(Serialize, ToSchema)]
pub struct OutputResponse {
    output: String,
}

fn output_of(result: &Value, invocation_secrets: &[String]) -> String {
    let refs: Vec<&str> = invocation_secrets.iter().map(String::as_str).collect();
    validate::clean_text(
        &validate::scrub(&runner::decode_text(result, "output"), &refs),
        4000,
    )
}

macro_rules! network_route {
    ($name:ident, $path:literal, $op:expr, $event:literal) => {
        #[utoipa::path(post, path = $path, request_body = PathBody, responses((status = OK, body = OutputResponse)))]
        pub async fn $name(
            state: GetState,
            permissions: GetPermissionManager,
            user: GetUser,
            server: GetServer,
            logger: GetServerActivityLogger,
            shared::Payload(body): shared::Payload<PathBody>,
        ) -> ApiResponseResult {
            require(&permissions, &WRITE)?;
            let (mut invocation, _) = prepare(&state, &server, &user, $op, &body.path).await?;
            attach_token(&state, &user, &mut invocation, true).await?;
            let secrets = invocation.secrets.clone();
            let result = runner::run(&state, &server, invocation).await?;
            logger.log($event, json!({ "directory": absolute(&body.path) })).await;
            ApiResponse::new_serialized(OutputResponse {
                output: output_of(&result, &secrets),
            })
            .ok()
        }
    };
}

network_route!(fetch, "/fetch", Op::Fetch, "server:file.git-fetch");
network_route!(push, "/push", Op::Push, "server:file.git-push");

#[derive(Deserialize, ToSchema)]
pub struct PullBody {
    path: String,
    #[serde(default)]
    mode: Option<String>,
}

#[utoipa::path(post, path = "/pull", request_body = PullBody, responses((status = OK, body = OutputResponse)))]
pub async fn pull(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    server: GetServer,
    logger: GetServerActivityLogger,
    shared::Payload(body): shared::Payload<PullBody>,
) -> ApiResponseResult {
    require(&permissions, &WRITE)?;
    let mode = match body.mode.as_deref() {
        None | Some("merge") => "merge",
        Some("ff") => "ff",
        Some(_) => return Err(account::bad("Unknown pull mode")),
    };
    let (mut invocation, _) = prepare(&state, &server, &user, Op::Pull, &body.path).await?;
    invocation.set("FT_GIT_MODE", mode);
    attach_token(&state, &user, &mut invocation, true).await?;
    let secrets = invocation.secrets.clone();
    let result = runner::run(&state, &server, invocation).await?;
    logger
        .log(
            "server:file.git-pull",
            json!({ "directory": absolute(&body.path), "mode": mode }),
        )
        .await;
    ApiResponse::new_serialized(OutputResponse {
        output: output_of(&result, &secrets),
    })
    .ok()
}

#[derive(Deserialize, ToSchema)]
pub struct CommitBody {
    path: String,
    message: String,
}

#[derive(Serialize, ToSchema)]
pub struct CommitResponse {
    commit: String,
}

#[utoipa::path(post, path = "/commit", request_body = CommitBody, responses((status = OK, body = CommitResponse)))]
pub async fn commit(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    server: GetServer,
    logger: GetServerActivityLogger,
    shared::Payload(body): shared::Payload<CommitBody>,
) -> ApiResponseResult {
    require(&permissions, &WRITE)?;
    let message = validate::commit_message(&body.message).map_err(account::bad)?;
    let (mut invocation, _) = prepare(&state, &server, &user, Op::Commit, &body.path).await?;
    invocation.set("FT_GIT_MESSAGE", message);
    let result = runner::run(&state, &server, invocation).await?;
    let commit = runner::decode_text(&result, "commit");
    logger
        .log(
            "server:file.git-commit",
            json!({ "directory": absolute(&body.path), "commit": commit }),
        )
        .await;
    ApiResponse::new_serialized(CommitResponse { commit }).ok()
}

#[derive(Deserialize, ToSchema)]
pub struct SwitchBody {
    path: String,
    branch: String,
    #[serde(default)]
    create: bool,
    #[serde(default)]
    start_point: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct SwitchResponse {
    current: Option<String>,
}

#[utoipa::path(post, path = "/switch", request_body = SwitchBody, responses((status = OK, body = SwitchResponse)))]
pub async fn switch(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    server: GetServer,
    logger: GetServerActivityLogger,
    shared::Payload(body): shared::Payload<SwitchBody>,
) -> ApiResponseResult {
    require(&permissions, &WRITE)?;
    let branch = validate::branch_name(&body.branch).map_err(account::bad)?;
    let (mut invocation, _) = prepare(&state, &server, &user, Op::Switch, &body.path).await?;
    invocation.set("FT_GIT_BRANCH", branch.clone());
    if body.create {
        invocation.set("FT_GIT_CREATE", "1");
        if let Some(start) = body
            .start_point
            .as_deref()
            .filter(|value| !value.is_empty())
        {
            invocation.set(
                "FT_GIT_START",
                validate::branch_name(start).map_err(account::bad)?,
            );
        }
    }
    let result = runner::run(&state, &server, invocation).await?;
    logger
        .log(
            "server:file.git-switch",
            json!({ "directory": absolute(&body.path), "branch": branch, "create": body.create }),
        )
        .await;
    ApiResponse::new_serialized(SwitchResponse {
        current: Some(runner::decode_text(&result, "current")).filter(|value| !value.is_empty()),
    })
    .ok()
}

#[derive(Deserialize, ToSchema)]
pub struct DiscardBody {
    path: String,
    file: String,
}

#[utoipa::path(post, path = "/discard", request_body = DiscardBody, responses((status = OK, body = Value)))]
pub async fn discard(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    mut server: GetServer,
    logger: GetServerActivityLogger,
    shared::Payload(body): shared::Payload<DiscardBody>,
) -> ApiResponseResult {
    require(&permissions, &WRITE)?;
    let file = validate::relative_path(&body.file, false).map_err(account::bad)?;
    let base = validate::relative_path(&body.path, true).map_err(account::bad)?;
    if server.is_ignored(format!("/{base}/{file}"), false) {
        return Err(ApiResponse::error("file not found").with_status(StatusCode::NOT_FOUND));
    }
    let (mut invocation, _) = prepare(&state, &server, &user, Op::Discard, &body.path).await?;
    invocation.set("FT_GIT_FILE", file.clone());
    runner::run(&state, &server, invocation).await?;
    logger
        .log(
            "server:file.git-discard",
            json!({ "directory": absolute(&body.path), "file": file }),
        )
        .await;
    ApiResponse::new_serialized(json!({})).ok()
}

#[utoipa::path(post, path = "/abort-merge", request_body = PathBody, responses((status = OK, body = Value)))]
pub async fn abort_merge(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    server: GetServer,
    shared::Payload(body): shared::Payload<PathBody>,
) -> ApiResponseResult {
    require(&permissions, &WRITE)?;
    let (invocation, _) = prepare(&state, &server, &user, Op::AbortMerge, &body.path).await?;
    runner::run(&state, &server, invocation).await?;
    ApiResponse::new_serialized(json!({})).ok()
}

#[derive(Deserialize, ToSchema)]
pub struct CloneBody {
    url: String,
    path: String,
    #[serde(default)]
    branch: Option<String>,
    #[serde(default)]
    shallow: bool,
}

#[derive(Serialize, ToSchema)]
pub struct CloneResponse {
    root: String,
}

#[utoipa::path(post, path = "/clone", request_body = CloneBody, responses((status = OK, body = CloneResponse)))]
pub async fn clone_repository(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    mut server: GetServer,
    logger: GetServerActivityLogger,
    shared::Payload(body): shared::Payload<CloneBody>,
) -> ApiResponseResult {
    require(&permissions, &WRITE)?;
    let url = validate::remote_url(&body.url).map_err(account::bad)?;
    let target = validate::relative_path(&body.path, false).map_err(account::bad)?;
    if server.is_ignored_subtree(format!("/{target}")) {
        return Err(ApiResponse::error("file not found").with_status(StatusCode::NOT_FOUND));
    }
    let (mut invocation, _) = prepare(&state, &server, &user, Op::Clone, &target).await?;
    invocation.set("FT_GIT_URL", url.to_string());
    if let Some(branch) = body
        .branch
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        invocation.set(
            "FT_GIT_BRANCH",
            validate::branch_name(branch).map_err(account::bad)?,
        );
    }
    if body.shallow {
        invocation.set("FT_GIT_SHALLOW", "1");
    }
    attach_token(
        &state,
        &user,
        &mut invocation,
        validate::token_host(&url).is_some(),
    )
    .await?;
    let result = runner::run(&state, &server, invocation).await?;
    logger
        .log(
            "server:file.git-clone",
            json!({ "url": url.to_string(), "directory": absolute(&target), "branch": body.branch }),
        )
        .await;
    ApiResponse::new_serialized(CloneResponse {
        root: absolute(&runner::decode_text(&result, "root")),
    })
    .ok()
}
