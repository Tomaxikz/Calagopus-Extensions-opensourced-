use crate::service::git::{
    account::{self, Account, Repository, bad},
    git_settings,
};
use axum::{
    extract::Query,
    http::{StatusCode, header},
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use shared::{
    GetState, State,
    models::{
        admin_activity::GetAdminActivityLogger,
        user::{GetPermissionManager, GetUser},
    },
    response::{ApiResponse, ApiResponseResult},
};
use utoipa::ToSchema;

const CALLBACK_PATH: &str = "/api/extensions/dev.tomaxikz.filetools/github/callback";

async fn app_url(state: &State) -> Result<String, ApiResponse> {
    Ok(state
        .settings
        .get()
        .await?
        .app
        .url
        .to_string()
        .trim_end_matches('/')
        .to_string())
}

async fn redirect_uri(state: &State) -> Result<String, ApiResponse> {
    Ok(format!("{}{CALLBACK_PATH}", app_url(state).await?))
}

async fn oauth_credentials(state: &State) -> Result<Option<(String, String)>, ApiResponse> {
    let settings = git_settings(state).await?;
    if settings.github_client_id.is_empty() {
        return Ok(None);
    }
    Ok(account::client_secret(state)
        .await?
        .map(|secret| (settings.github_client_id, secret)))
}

#[derive(Serialize, ToSchema)]
pub struct StateResponse {
    enabled: bool,
    oauth_available: bool,
    account: Option<Account>,
}

#[utoipa::path(get, path = "/", responses((status = OK, body = StateResponse)))]
pub async fn overview(state: GetState, user: GetUser) -> ApiResponseResult {
    let settings = git_settings(&state).await?;
    ApiResponse::new_serialized(StateResponse {
        enabled: settings.enabled,
        oauth_available: settings.enabled && oauth_credentials(&state).await?.is_some(),
        account: account::find(&state, user.uuid).await?,
    })
    .with_header("cache-control", "no-store")
    .ok()
}

#[derive(Deserialize, ToSchema)]
pub struct TokenBody {
    token: String,
}

#[derive(Serialize, ToSchema)]
pub struct AccountResponse {
    account: Account,
}

#[utoipa::path(put, path = "/token", request_body = TokenBody, responses((status = OK, body = AccountResponse)))]
pub async fn link_token(
    state: GetState,
    user: GetUser,
    shared::Payload(body): shared::Payload<TokenBody>,
) -> ApiResponseResult {
    if !git_settings(&state).await?.enabled {
        return Err(
            ApiResponse::error("Git integration is disabled").with_status(StatusCode::FORBIDDEN)
        );
    }
    state
        .cache
        .ratelimit(
            "dev.tomaxikz.filetools:github-token",
            10,
            60,
            user.uuid.to_string(),
        )
        .await?;
    let token = body.token.trim().to_string();
    if !account::token_shape_ok(&token) {
        return Err(bad("That does not look like a GitHub token"));
    }
    let profile = account::fetch_profile(&state, &token).await?;
    account::save(&state, user.uuid, &profile, &token, "token").await?;
    ApiResponse::new_serialized(AccountResponse {
        account: Account {
            login: profile.login,
            avatar_url: profile.avatar_url,
            method: "token".into(),
        },
    })
    .ok()
}

#[utoipa::path(delete, path = "/", responses((status = OK, body = serde_json::Value)))]
pub async fn unlink(state: GetState, user: GetUser) -> ApiResponseResult {
    let current = account::find(&state, user.uuid).await?;
    if let (Some(current), Some((client_id, secret))) = (current, oauth_credentials(&state).await?)
        && current.method == "oauth"
        && let Some(token) = account::token(&state, user.uuid).await?
    {
        account::revoke_grant(&state, &client_id, &secret, &token).await;
    }
    account::remove(&state, user.uuid).await?;
    ApiResponse::new_serialized(json!({})).ok()
}

#[derive(Deserialize, ToSchema)]
pub struct StartBody {
    return_to: String,
}

#[derive(Serialize, ToSchema)]
pub struct StartResponse {
    url: String,
}

#[utoipa::path(post, path = "/oauth/start", request_body = StartBody, responses((status = OK, body = StartResponse)))]
pub async fn oauth_start(
    state: GetState,
    user: GetUser,
    shared::Payload(body): shared::Payload<StartBody>,
) -> ApiResponseResult {
    state
        .cache
        .ratelimit(
            "dev.tomaxikz.filetools:github-oauth",
            20,
            60,
            user.uuid.to_string(),
        )
        .await?;
    if !account::safe_return_to(&body.return_to) {
        return Err(bad("Invalid return path"));
    }
    let Some((client_id, _)) = oauth_credentials(&state).await? else {
        return Err(bad("GitHub sign-in is not configured"));
    };
    if !git_settings(&state).await?.enabled {
        return Err(
            ApiResponse::error("Git integration is disabled").with_status(StatusCode::FORBIDDEN)
        );
    }
    let value = account::begin_oauth(&state, user.uuid, &body.return_to).await?;
    ApiResponse::new_serialized(StartResponse {
        url: account::authorize_url(&client_id, &redirect_uri(&state).await?, &value),
    })
    .ok()
}

#[derive(Deserialize)]
pub struct ReposQuery {
    page: Option<usize>,
    search: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct ReposResponse {
    repositories: Vec<Repository>,
    has_more: bool,
    page: usize,
}

#[utoipa::path(get, path = "/repos", responses((status = OK, body = ReposResponse)))]
pub async fn repositories(
    state: GetState,
    user: GetUser,
    Query(query): Query<ReposQuery>,
) -> ApiResponseResult {
    if !git_settings(&state).await?.enabled {
        return Err(
            ApiResponse::error("Git integration is disabled").with_status(StatusCode::FORBIDDEN)
        );
    }
    state
        .cache
        .ratelimit(
            "dev.tomaxikz.filetools:github-repos",
            60,
            60,
            user.uuid.to_string(),
        )
        .await?;
    let Some(token) = account::token(&state, user.uuid).await? else {
        return Err(bad("Link a GitHub account first"));
    };
    let page = query.page.unwrap_or(1).clamp(1, 1000);
    let search = query
        .search
        .as_deref()
        .map(|value| value.chars().take(100).collect::<String>());
    let (repositories, has_more) =
        account::list_repositories(&state, &token, page, search.as_deref()).await?;
    ApiResponse::new_serialized(ReposResponse {
        repositories,
        has_more,
        page,
    })
    .with_header("cache-control", "no-store")
    .ok()
}

#[derive(Deserialize)]
pub struct CallbackQuery {
    code: Option<String>,
    state: Option<String>,
}

fn redirect(base: &str, path: &str, outcome: &str) -> ApiResponseResult {
    let separator = if path.contains('?') { '&' } else { '?' };
    ApiResponse::new(axum::body::Body::empty())
        .with_status(StatusCode::FOUND)
        .with_header(
            header::LOCATION.as_str(),
            format!("{base}{path}{separator}ft_github={outcome}"),
        )
        .with_header("cache-control", "no-store")
        .ok()
}

async fn finish_callback(
    state: &State,
    query: &CallbackQuery,
) -> Result<String, (String, &'static str)> {
    let fallback = String::from("/");
    let (Some(code), Some(value)) = (query.code.as_deref(), query.state.as_deref()) else {
        return Err((fallback, "error"));
    };
    if value.len() > 128 || code.len() > 512 {
        return Err((fallback, "error"));
    }
    let consumed = account::consume_oauth(state, value)
        .await
        .map_err(|_| (fallback.clone(), "error"))?;
    let Some((user, return_to)) = consumed else {
        return Err((fallback, "error"));
    };
    let fail = |_| (return_to.clone(), "error");
    let Some((client_id, secret)) = oauth_credentials(state).await.map_err(fail)? else {
        return Err((return_to, "error"));
    };
    let redirect = redirect_uri(state).await.map_err(fail)?;
    let token = account::exchange_code(state, &client_id, &secret, code, &redirect)
        .await
        .map_err(fail)?;
    let profile = account::fetch_profile(state, &token).await.map_err(fail)?;
    account::save(state, user, &profile, &token, "oauth")
        .await
        .map_err(|_| (return_to.clone(), "error"))?;
    Ok(return_to)
}

#[utoipa::path(get, path = "/callback", responses((status = FOUND, body = String)))]
pub async fn callback(state: GetState, Query(query): Query<CallbackQuery>) -> ApiResponseResult {
    let base = app_url(&state).await?;
    match finish_callback(&state, &query).await {
        Ok(path) => redirect(&base, &path, "linked"),
        Err((path, outcome)) => redirect(&base, &path, outcome),
    }
}

#[derive(Serialize, ToSchema)]
pub struct AdminResponse {
    has_client_secret: bool,
    callback_url: String,
}

async fn admin_state(state: &State) -> Result<AdminResponse, ApiResponse> {
    Ok(AdminResponse {
        has_client_secret: account::client_secret(state).await?.is_some(),
        callback_url: redirect_uri(state).await?,
    })
}

#[utoipa::path(get, path = "/", responses((status = OK, body = AdminResponse)))]
pub async fn admin_get(state: GetState, permissions: GetPermissionManager) -> ApiResponseResult {
    permissions.has_admin_permission("settings.read")?;
    ApiResponse::new_serialized(admin_state(&state).await?)
        .with_header("cache-control", "no-store")
        .ok()
}

#[derive(Deserialize, ToSchema)]
pub struct SecretBody {
    #[serde(default)]
    client_secret: Option<String>,
}

#[utoipa::path(put, path = "/secret", request_body = SecretBody, responses((status = OK, body = AdminResponse)))]
pub async fn admin_secret(
    state: GetState,
    permissions: GetPermissionManager,
    activity_logger: GetAdminActivityLogger,
    shared::Payload(body): shared::Payload<SecretBody>,
) -> ApiResponseResult {
    permissions.has_admin_permission("settings.update")?;
    let secret = body
        .client_secret
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if let Some(secret) = secret
        && (secret.len() > 255 || secret.chars().any(|c| c.is_control() || c.is_whitespace()))
    {
        return Err(bad("The client secret is not valid"));
    }
    account::save_client_secret(&state, secret).await?;
    activity_logger
        .log(
            "dev.tomaxikz.filetools:git.secret",
            json!({ "configured": secret.is_some() }),
        )
        .await;
    ApiResponse::new_serialized(admin_state(&state).await?).ok()
}
