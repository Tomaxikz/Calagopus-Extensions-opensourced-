// Shared bootstrap route, bundled in the caller so it also works before Core is installed.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use shared::{
    GetState, State,
    extensions::ExtensionRouteBuilder,
    models::user::GetPermissionManager,
    response::{ApiResponse, ApiResponseResult},
};
use std::{path::PathBuf, time::Duration};
use utoipa_axum::{router::OpenApiRouter, routes};

const RELEASE: &str = "https://api.github.com/repos/Tomaxikz/Exensions-Core/releases/latest";
const DOWNLOAD: &str = "https://github.com/Tomaxikz/Exensions-Core/releases/download";
const ARCHIVE: &str = "dev_tomaxikz_extensioncore.c7s.zip";
const CORE: &str = "dev.tomaxikz.extensioncore";
const CORE_DIR: &str = "backend-extensions/dev_tomaxikz_extensioncore";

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

fn record(step: &str, message: &str) {
    let _ = std::fs::write(progress_file(), format!("{step}\n{message}"));
}

async fn install_heavy(bytes: Vec<u8>) -> Result<(), String> {
    let staged = shared::heavy::stage_extension(&mut &bytes[..])
        .await
        .map_err(|err| err.to_string())?;
    staged
        .distr
        .metadata_toml
        .check_panel_version(Some(&shared::heavy::build_target_version().await))
        .map_err(|err| format!("Extension Core {err}"))?;
    staged.install().await.map_err(|err| err.to_string())?;
    match shared::heavy::ask(&shared::heavy::Request::RequestRebuild { force: false }).await {
        Ok(shared::heavy::Response::RebuildAccepted { .. })
        | Ok(shared::heavy::Response::RebuildAlreadyRunning { .. }) => Ok(()),
        Ok(shared::heavy::Response::Error { message }) => Err(format!(
            "Core was added but the rebuild was refused: {message}"
        )),
        Ok(_) => Err("Core was added but the rebuild was not confirmed.".into()),
        Err(err) => Err(format!(
            "Core was added but the rebuild could not be requested: {err}"
        )),
    }
}

async fn install_source(bytes: Vec<u8>) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let file = std::env::temp_dir().join(format!("{}-{ARCHIVE}", std::process::id()));
        std::fs::write(&file, bytes).map_err(|err| err.to_string())?;
        let output = std::env::current_exe()
            .and_then(|exe| {
                std::process::Command::new(exe)
                    .args(["extensions", "add"])
                    .arg(&file)
                    .arg("--accept-license")
                    .stdin(std::process::Stdio::null())
                    .output()
            })
            .map_err(|err| err.to_string());
        let _ = std::fs::remove_file(&file);
        let output = output?;
        if output.status.success() {
            return Ok(());
        }
        let stderr = String::from_utf8_lossy(&output.stderr);
        let reason = stderr.lines().last().unwrap_or("").trim();
        Err(if reason.is_empty() {
            "panel-rs extensions add failed.".to_string()
        } else {
            reason.to_string()
        })
    })
    .await
    .map_err(|err| err.to_string())?
}

async fn bootstrap(state: State) {
    tokio::time::sleep(Duration::from_secs(20)).await;
    if state.env.app_disable_extension_management {
        return;
    }
    if state
        .extensions
        .extensions()
        .await
        .iter()
        .any(|ext| ext.package_name == CORE)
    {
        return;
    }
    let heavy = state.container_type.is_heavy();
    if heavy {
        match shared::heavy::list_extensions().await {
            Ok(list) if list.iter().any(|ext| ext.metadata_toml.package_name == CORE) => return,
            Ok(_) => {}
            Err(_) => return,
        }
    } else if std::fs::metadata(CORE_DIR).is_ok()
        || !std::fs::metadata(".sqlx").is_ok_and(|meta| meta.is_dir())
        || std::fs::metadata("frontend/package.json").is_err()
    {
        return;
    }
    if std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(progress_file())
        .is_err()
    {
        return;
    }
    record("downloading", "");
    let result = match fetch(&state).await {
        Ok((_, bytes)) if heavy => install_heavy(bytes).await,
        Ok((_, bytes)) => install_source(bytes).await,
        Err(err) => Err(err),
    };
    match result {
        Ok(()) => {
            tracing::info!("Extension Core was downloaded and added automatically");
            record("added", "");
        }
        Err(err) => {
            tracing::warn!("automatic Extension Core install failed: {err}");
            record("failed", &err);
        }
    }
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
    tokio::spawn(bootstrap(state.clone()));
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
