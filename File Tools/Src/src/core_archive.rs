// Shared bootstrap route, bundled in the caller so it also works before Core is installed.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use shared::{
    GetState, State,
    extensions::ExtensionRouteBuilder,
    models::user::GetPermissionManager,
    response::{ApiResponse, ApiResponseResult},
};
use std::path::PathBuf;
use utoipa_axum::{router::OpenApiRouter, routes};

const RELEASE: &str = "https://api.github.com/repos/Tomaxikz/Exensions-Core/releases/latest";
const DOWNLOAD: &str = "https://github.com/Tomaxikz/Exensions-Core/releases/download";
const ARCHIVE: &str = "dev_tomaxikz_extensioncore.c7s.zip";

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    assets: Vec<Asset>,
    draft: bool,
    prerelease: bool,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    digest: Option<String>,
    size: usize,
}

fn text(err: impl std::fmt::Display) -> String {
    err.to_string()
}

async fn fetch(state: &State) -> Result<(String, Vec<u8>), String> {
    let release: Release = state
        .client
        .get(RELEASE)
        .send()
        .await
        .map_err(text)?
        .error_for_status()
        .map_err(text)?
        .json()
        .await
        .map_err(text)?;
    let tag = &release.tag_name;
    if release.draft
        || release.prerelease
        || !tag.starts_with('v')
        || !tag
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".-+".contains(&b))
    {
        return Err("Invalid stable Core release tag.".into());
    }
    let asset = release
        .assets
        .iter()
        .find(|a| a.name == ARCHIVE)
        .ok_or("The latest Core release has no extension archive.")?;
    let expected = asset
        .digest
        .as_deref()
        .and_then(|s| s.strip_prefix("sha256:"))
        .ok_or("Missing Core release checksum.")?;
    if asset.size == 0 || asset.size > 64 * 1024 * 1024 {
        return Err("Unexpected Core archive size.".into());
    }
    let mut response = state
        .client
        .get(format!("{DOWNLOAD}/{tag}/{ARCHIVE}"))
        .send()
        .await
        .map_err(text)?
        .error_for_status()
        .map_err(text)?;
    let mut bytes = Vec::with_capacity(asset.size);
    while let Some(chunk) = response.chunk().await.map_err(text)? {
        if chunk.len() > asset.size - bytes.len() {
            return Err("Core archive exceeds the published size.".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    if bytes.len() != asset.size || hex::encode(Sha256::digest(&bytes)) != expected {
        return Err("Core archive failed release checksum verification.".into());
    }
    Ok((tag[1..].to_string(), bytes))
}

#[utoipa::path(get, path = "/", responses((status = OK, description = "Verified latest Core archive", content_type = "application/zip")))]
async fn download(state: GetState, permissions: GetPermissionManager) -> ApiResponseResult {
    permissions.has_admin_permission("extensions.manage")?;
    state.ensure_extension_management()?;

    let (version, bytes) = fetch(&state).await.map_err(ApiResponse::error)?;
    ApiResponse::new(axum::body::Body::from(bytes))
        .with_header("content-type", "application/zip")
        .with_header("cache-control", "no-store")
        .with_header("x-core-version", &version)
        .ok()
}

fn progress_file() -> PathBuf {
    let started = std::fs::metadata("/proc/self")
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |since| since.as_secs());
    std::env::temp_dir().join(format!(
        "tomaxikz-core-bootstrap-{}-{started}.state",
        std::process::id()
    ))
}

#[derive(Serialize)]
struct Progress {
    step: String,
    message: String,
    heavy: bool,
}

#[utoipa::path(get, path = "/", responses((status = OK, description = "Automatic Core install progress")))]
async fn progress(state: GetState, permissions: GetPermissionManager) -> ApiResponseResult {
    permissions.has_admin_permission("extensions.read")?;

    let saved = tokio::fs::read_to_string(progress_file())
        .await
        .unwrap_or_default();
    let (step, message) = saved.split_once('\n').unwrap_or((saved.as_str(), ""));
    ApiResponse::new_serialized(Progress {
        step: if step.is_empty() { "idle" } else { step }.to_string(),
        message: message.to_string(),
        heavy: state.container_type.is_heavy(),
    })
    .ok()
}

pub fn mount(builder: ExtensionRouteBuilder, state: &State) -> ExtensionRouteBuilder {
    let package = env!("CARGO_PKG_NAME").replace('_', ".");
    builder.add_admin_api_router(|router| {
        router.nest(
            &format!("/extensions/{package}/core-archive"),
            OpenApiRouter::new()
                .routes(routes!(download))
                .nest("/bootstrap", OpenApiRouter::new().routes(routes!(progress)))
                .with_state(state.clone()),
        )
    })
}
