use axum::http::StatusCode;
use rand::distr::SampleString;
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use shared::{State, response::ApiResponse};
use sqlx::Row;
use std::time::Duration;
use utoipa::ToSchema;
use uuid::Uuid;

const API: &str = "https://api.github.com";
const AGENT: &str = "Calagopus-FileTools";
const STATE_TTL_MINUTES: i64 = 10;
pub const PAGE_SIZE: usize = 30;
const SEARCH_PAGES: usize = 5;

#[derive(Serialize, ToSchema, Clone)]
pub struct Account {
    pub login: String,
    pub avatar_url: Option<String>,
    pub method: String,
}

#[derive(Serialize, ToSchema)]
pub struct Repository {
    pub full_name: String,
    pub description: Option<String>,
    pub private: bool,
    pub fork: bool,
    pub default_branch: String,
    pub clone_url: String,
    pub updated_at: Option<String>,
}

pub struct Profile {
    pub id: i64,
    pub login: String,
    pub avatar_url: Option<String>,
}

pub fn bad(message: impl AsRef<str>) -> ApiResponse {
    ApiResponse::error(message).with_status(StatusCode::BAD_REQUEST)
}

fn upstream(message: &str) -> ApiResponse {
    ApiResponse::error(message).with_status(StatusCode::BAD_GATEWAY)
}

pub fn token_shape_ok(token: &str) -> bool {
    (8..=255).contains(&token.len())
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn hash_state(state: &str) -> String {
    hex::encode(Sha256::digest(state.as_bytes()))
}

pub fn safe_return_to(value: &str) -> bool {
    value.starts_with('/')
        && !value.starts_with("//")
        && !value.contains('\\')
        && value.len() <= 512
        && !value.chars().any(|c| c.is_control() || c.is_whitespace())
}

pub async fn find(state: &State, user: Uuid) -> anyhow::Result<Option<Account>> {
    let row = sqlx::query(
        "SELECT login, avatar_url, method FROM filetools_github_accounts WHERE user_uuid = $1",
    )
    .bind(user)
    .fetch_optional(state.database.read())
    .await?;
    row.map(|row| {
        Ok(Account {
            login: row.try_get("login")?,
            avatar_url: row.try_get("avatar_url")?,
            method: row.try_get("method")?,
        })
    })
    .transpose()
}

pub async fn token(state: &State, user: Uuid) -> anyhow::Result<Option<String>> {
    let row = sqlx::query("SELECT token FROM filetools_github_accounts WHERE user_uuid = $1")
        .bind(user)
        .fetch_optional(state.database.read())
        .await?;
    match row {
        Some(row) => {
            let sealed: String = row.try_get("token")?;
            Ok(Some(
                state.database.decrypt_base64(&sealed).await?.to_string(),
            ))
        }
        None => Ok(None),
    }
}

pub async fn save(
    state: &State,
    user: Uuid,
    profile: &Profile,
    token: &str,
    method: &str,
) -> anyhow::Result<()> {
    let sealed = state
        .database
        .encrypt_base64(token.to_owned())
        .await?
        .to_string();
    let now = chrono::Utc::now().naive_utc();
    sqlx::query(
        "INSERT INTO filetools_github_accounts (user_uuid, github_id, login, avatar_url, token, method, created, updated) \
         VALUES ($1,$2,$3,$4,$5,$6,$7,$7) \
         ON CONFLICT (user_uuid) DO UPDATE SET github_id = EXCLUDED.github_id, login = EXCLUDED.login, \
         avatar_url = EXCLUDED.avatar_url, token = EXCLUDED.token, method = EXCLUDED.method, updated = EXCLUDED.updated",
    )
    .bind(user)
    .bind(profile.id)
    .bind(&profile.login)
    .bind(&profile.avatar_url)
    .bind(sealed)
    .bind(method)
    .bind(now)
    .execute(state.database.write())
    .await?;
    Ok(())
}

pub async fn remove(state: &State, user: Uuid) -> anyhow::Result<bool> {
    Ok(
        sqlx::query("DELETE FROM filetools_github_accounts WHERE user_uuid = $1")
            .bind(user)
            .execute(state.database.write())
            .await?
            .rows_affected()
            > 0,
    )
}

pub async fn client_secret(state: &State) -> anyhow::Result<Option<String>> {
    let row = sqlx::query("SELECT github_client_secret FROM filetools_git_secrets WHERE id = 1")
        .fetch_optional(state.database.read())
        .await?;
    let sealed: Option<String> = match row {
        Some(row) => row.try_get("github_client_secret")?,
        None => None,
    };
    match sealed.filter(|value| !value.is_empty()) {
        Some(sealed) => Ok(Some(
            state.database.decrypt_base64(&sealed).await?.to_string(),
        )),
        None => Ok(None),
    }
}

pub async fn save_client_secret(state: &State, secret: Option<&str>) -> anyhow::Result<()> {
    let sealed = match secret.filter(|value| !value.is_empty()) {
        Some(secret) => Some(
            state
                .database
                .encrypt_base64(secret.to_owned())
                .await?
                .to_string(),
        ),
        None => None,
    };
    sqlx::query(
        "INSERT INTO filetools_git_secrets (id, github_client_secret) VALUES (1, $1) \
         ON CONFLICT (id) DO UPDATE SET github_client_secret = EXCLUDED.github_client_secret",
    )
    .bind(sealed)
    .execute(state.database.write())
    .await?;
    Ok(())
}

pub async fn begin_oauth(state: &State, user: Uuid, return_to: &str) -> anyhow::Result<String> {
    let value = rand::distr::Alphanumeric.sample_string(&mut rand::rng(), 40);
    let expires = chrono::Utc::now().naive_utc() + chrono::Duration::minutes(STATE_TTL_MINUTES);
    sqlx::query("DELETE FROM filetools_github_states WHERE expires < now() OR user_uuid = $1")
        .bind(user)
        .execute(state.database.write())
        .await?;
    sqlx::query("INSERT INTO filetools_github_states (state_hash, user_uuid, return_to, expires) VALUES ($1,$2,$3,$4)")
        .bind(hash_state(&value))
        .bind(user)
        .bind(return_to)
        .bind(expires)
        .execute(state.database.write())
        .await?;
    Ok(value)
}

pub async fn consume_oauth(state: &State, value: &str) -> anyhow::Result<Option<(Uuid, String)>> {
    let row = sqlx::query(
        "DELETE FROM filetools_github_states WHERE state_hash = $1 AND expires > now() RETURNING user_uuid, return_to",
    )
    .bind(hash_state(value))
    .fetch_optional(state.database.write())
    .await?;
    row.map(|row| Ok((row.try_get("user_uuid")?, row.try_get("return_to")?)))
        .transpose()
}

pub fn authorize_url(client_id: &str, redirect: &str, state: &str) -> String {
    format!(
        "https://github.com/login/oauth/authorize?client_id={}&redirect_uri={}&scope={}&state={}&allow_signup=false",
        urlencoding::encode(client_id),
        urlencoding::encode(redirect),
        urlencoding::encode("repo read:user"),
        urlencoding::encode(state),
    )
}

async fn read_json(response: reqwest::Response) -> Result<(StatusCode, Value), ApiResponse> {
    let status = response.status();
    let bytes = response
        .bytes()
        .await
        .map_err(|_| upstream("GitHub did not respond"))?;
    let value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    Ok((status, value))
}

fn api_request(state: &State, token: &str, url: &str) -> reqwest::RequestBuilder {
    state
        .client
        .get(url)
        .header("accept", "application/vnd.github+json")
        .header("user-agent", AGENT)
        .header("x-github-api-version", "2022-11-28")
        .header("authorization", format!("Bearer {token}"))
        .timeout(Duration::from_secs(20))
}

pub async fn fetch_profile(state: &State, token: &str) -> Result<Profile, ApiResponse> {
    let response = api_request(state, token, &format!("{API}/user"))
        .send()
        .await
        .map_err(|_| upstream("GitHub could not be reached"))?;
    let (status, body) = read_json(response).await?;
    if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
        return Err(bad("GitHub rejected that token"));
    }
    if !status.is_success() {
        return Err(upstream("GitHub returned an unexpected response"));
    }
    let id = body.get("id").and_then(Value::as_i64);
    let login = body.get("login").and_then(Value::as_str);
    match (id, login) {
        (Some(id), Some(login)) => Ok(Profile {
            id,
            login: login.chars().take(255).collect(),
            avatar_url: body
                .get("avatar_url")
                .and_then(Value::as_str)
                .filter(|url| url.starts_with("https://") && url.len() <= 1024)
                .map(str::to_string),
        }),
        _ => Err(upstream("GitHub returned an unexpected response")),
    }
}

pub async fn exchange_code(
    state: &State,
    client_id: &str,
    client_secret: &str,
    code: &str,
    redirect: &str,
) -> Result<String, ApiResponse> {
    let response = state
        .client
        .post("https://github.com/login/oauth/access_token")
        .header("accept", "application/json")
        .header("user-agent", AGENT)
        .timeout(Duration::from_secs(20))
        .form(&[
            ("client_id", client_id),
            ("client_secret", client_secret),
            ("code", code),
            ("redirect_uri", redirect),
        ])
        .send()
        .await
        .map_err(|_| upstream("GitHub could not be reached"))?;
    let (status, body) = read_json(response).await?;
    let token = body.get("access_token").and_then(Value::as_str);
    match token {
        Some(token) if status.is_success() && token_shape_ok(token) => Ok(token.to_string()),
        _ => Err(bad("GitHub did not accept the authorization code")),
    }
}

pub async fn revoke_grant(state: &State, client_id: &str, client_secret: &str, token: &str) {
    let _ = state
        .client
        .delete(format!("{API}/applications/{client_id}/grant"))
        .basic_auth(client_id, Some(client_secret))
        .header("accept", "application/vnd.github+json")
        .header("user-agent", AGENT)
        .timeout(Duration::from_secs(10))
        .json(&serde_json::json!({ "access_token": token }))
        .send()
        .await;
}

fn parse_repository(value: &Value) -> Option<Repository> {
    let clone_url = value.get("clone_url")?.as_str()?;
    if !clone_url.starts_with("https://github.com/") {
        return None;
    }
    Some(Repository {
        full_name: value.get("full_name")?.as_str()?.to_string(),
        description: value
            .get("description")
            .and_then(Value::as_str)
            .map(|text| text.chars().take(300).collect()),
        private: value
            .get("private")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        fork: value.get("fork").and_then(Value::as_bool).unwrap_or(false),
        default_branch: value
            .get("default_branch")
            .and_then(Value::as_str)
            .unwrap_or("main")
            .to_string(),
        clone_url: clone_url.to_string(),
        updated_at: value
            .get("pushed_at")
            .and_then(Value::as_str)
            .map(str::to_string),
    })
}

pub fn parse_repositories(body: &Value) -> Vec<Repository> {
    body.as_array()
        .map(|items| items.iter().filter_map(parse_repository).collect())
        .unwrap_or_default()
}

pub fn matches_search(repo: &Repository, needle: &str) -> bool {
    let needle = needle.to_lowercase();
    repo.full_name.to_lowercase().contains(&needle)
        || repo
            .description
            .as_deref()
            .is_some_and(|text| text.to_lowercase().contains(&needle))
}

async fn repository_page(
    state: &State,
    token: &str,
    page: usize,
    size: usize,
) -> Result<(Vec<Repository>, bool), ApiResponse> {
    let url = format!(
        "{API}/user/repos?per_page={size}&page={page}&sort=pushed&affiliation=owner,collaborator,organization_member"
    );
    let response = api_request(state, token, &url)
        .send()
        .await
        .map_err(|_| upstream("GitHub could not be reached"))?;
    let (status, body) = read_json(response).await?;
    if status == StatusCode::UNAUTHORIZED {
        return Err(bad(
            "The GitHub token is no longer valid. Link your account again.",
        ));
    }
    if !status.is_success() {
        return Err(upstream("GitHub returned an unexpected response"));
    }
    let raw_len = body.as_array().map_or(0, Vec::len);
    Ok((parse_repositories(&body), raw_len >= size))
}

pub async fn list_repositories(
    state: &State,
    token: &str,
    page: usize,
    search: Option<&str>,
) -> Result<(Vec<Repository>, bool), ApiResponse> {
    match search.map(str::trim).filter(|value| !value.is_empty()) {
        None => repository_page(state, token, page.max(1), PAGE_SIZE).await,
        Some(needle) => {
            let mut found = Vec::new();
            for index in 1..=SEARCH_PAGES {
                let (repos, more) = repository_page(state, token, index, 100).await?;
                found.extend(
                    repos
                        .into_iter()
                        .filter(|repo| matches_search(repo, needle)),
                );
                if !more {
                    break;
                }
            }
            found.truncate(100);
            Ok((found, false))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn token_shapes_are_restricted() {
        assert!(token_shape_ok(concat!(
            "ghp_",
            "000000000000000000000000000000000000"
        )));
        assert!(token_shape_ok("github_pat_11AAAA_bbbbCCCC"));
        assert!(!token_shape_ok("short"));
        assert!(!token_shape_ok("has space in it 12345"));
        assert!(!token_shape_ok("quote\"inject12345"));
        assert!(!token_shape_ok(&"a".repeat(300)));
    }

    #[test]
    fn return_paths_stay_on_the_panel() {
        assert!(safe_return_to("/server/abc/files"));
        assert!(safe_return_to("/account"));
        assert!(!safe_return_to("//evil.example"));
        assert!(!safe_return_to("https://evil.example"));
        assert!(!safe_return_to("/\\evil.example"));
        assert!(!safe_return_to("/a b"));
        assert!(!safe_return_to(""));
    }

    #[test]
    fn authorize_url_encodes_every_part() {
        let url = authorize_url("id1", "https://panel.example/api/cb?x=1", "st4te");
        assert!(url.starts_with("https://github.com/login/oauth/authorize?client_id=id1"));
        assert!(url.contains("redirect_uri=https%3A%2F%2Fpanel.example%2Fapi%2Fcb%3Fx%3D1"));
        assert!(url.contains("scope=repo%20read%3Auser"));
        assert!(url.contains("state=st4te"));
    }

    #[test]
    fn repositories_are_parsed_and_filtered() {
        let body = json!([
            {"full_name": "octo/alpha", "description": "Game plugin", "private": true, "fork": false,
             "default_branch": "dev", "clone_url": "https://github.com/octo/alpha.git", "pushed_at": "2026-01-01T00:00:00Z"},
            {"full_name": "octo/beta", "description": null, "private": false, "fork": true,
             "default_branch": "main", "clone_url": "https://github.com/octo/beta.git"},
            {"full_name": "octo/evil", "clone_url": "https://evil.example/octo/evil.git"},
            {"full_name": "octo/missing"}
        ]);
        let repos = parse_repositories(&body);
        assert_eq!(repos.len(), 2);
        assert!(repos[0].private);
        assert_eq!(repos[0].default_branch, "dev");
        assert!(matches_search(&repos[0], "PLUGIN"));
        assert!(matches_search(&repos[1], "beta"));
        assert!(!matches_search(&repos[1], "alpha"));
        assert!(parse_repositories(&Value::Null).is_empty());
    }

    #[test]
    fn state_hashes_are_stable_hex() {
        let hashed = hash_state("abc");
        assert_eq!(hashed.len(), 64);
        assert_eq!(hashed, hash_state("abc"));
        assert_ne!(hashed, hash_state("abd"));
    }
}
