// Shared bootstrap route, bundled in the caller so it also works before Core is installed.
use serde::Deserialize;
use sha2::{Digest, Sha256};
use shared::{
    GetState, State,
    extensions::ExtensionRouteBuilder,
    models::user::GetPermissionManager,
    response::{ApiResponse, ApiResponseResult},
};
use utoipa_axum::{router::OpenApiRouter, routes};

const RELEASE: &str = "https://api.github.com/repos/Tomaxikz/Exensions-Core/releases/latest";
const DOWNLOAD: &str = "https://github.com/Tomaxikz/Exensions-Core/releases/download";
const ARCHIVE: &str = "dev_tomaxikz_extensioncore.c7s.zip";
const MAX_ARCHIVE_BYTES: usize = 64 * 1024 * 1024;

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

impl Release {
    fn archive(&self) -> Result<&Asset, &'static str> {
        let tag = &self.tag_name;
        let safe_tag = tag.starts_with('v')
            && tag
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b".-+".contains(&byte));

        if self.draft || self.prerelease || !safe_tag {
            return Err("Invalid stable Core release tag.");
        }

        self.assets
            .iter()
            .find(|asset| asset.name == ARCHIVE)
            .ok_or("The latest Core release has no extension archive.")
    }
}

impl Asset {
    fn checksum(&self) -> Result<[u8; 32], &'static str> {
        let digest = self
            .digest
            .as_deref()
            .and_then(|value| value.strip_prefix("sha256:"))
            .ok_or("Missing Core release checksum.")?;

        let mut checksum = [0; 32];
        hex::decode_to_slice(digest, &mut checksum)
            .map_err(|_| "Invalid Core release checksum.")?;

        Ok(checksum)
    }
}

#[utoipa::path(get, path = "/", responses((status = OK, description = "Verified latest Core archive", content_type = "application/zip")))]
async fn download(state: GetState, permissions: GetPermissionManager) -> ApiResponseResult {
    permissions.has_admin_permission("extensions.manage")?;
    state.ensure_extension_management()?;

    let release: Release = state
        .client
        .get(RELEASE)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;

    let asset = release.archive().map_err(ApiResponse::error)?;
    let expected = asset.checksum().map_err(ApiResponse::error)?;
    if !(1..=MAX_ARCHIVE_BYTES).contains(&asset.size) {
        return Err(ApiResponse::error("Unexpected Core archive size."));
    }

    let tag = &release.tag_name;
    let mut response = state
        .client
        .get(format!("{DOWNLOAD}/{tag}/{ARCHIVE}"))
        .send()
        .await?
        .error_for_status()?;

    let mut bytes = Vec::with_capacity(asset.size);
    while let Some(chunk) = response.chunk().await? {
        if chunk.len() > asset.size - bytes.len() {
            return Err(ApiResponse::error(
                "Core archive exceeds the published size.",
            ));
        }
        bytes.extend_from_slice(&chunk);
    }

    if bytes.len() != asset.size {
        return Err(ApiResponse::error(
            "Core archive is shorter than the published size.",
        ));
    }
    if Sha256::digest(&bytes)[..] != expected {
        return Err(ApiResponse::error(
            "Core archive failed release checksum verification.",
        ));
    }

    ApiResponse::new(axum::body::Body::from(bytes))
        .with_header("content-type", "application/zip")
        .with_header("cache-control", "no-store")
        .with_header("x-core-version", &tag[1..])
        .ok()
}

pub fn mount(builder: ExtensionRouteBuilder, state: &State) -> ExtensionRouteBuilder {
    let package = env!("CARGO_PKG_NAME").replace('_', ".");
    builder.add_admin_api_router(|router| {
        router.nest(
            &format!("/extensions/{package}/core-archive"),
            OpenApiRouter::new()
                .routes(routes!(download))
                .with_state(state.clone()),
        )
    })
}
