// Shared bootstrap route, bundled in the caller so it also works before Core is installed.
use serde::{Deserialize, Serialize};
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
    fn archive(&self) -> Result<(&Asset, [u8; 32]), &'static str> {
        let tag = &self.tag_name;
        if self.draft
            || self.prerelease
            || !tag.starts_with('v')
            || !tag.as_bytes().get(1).is_some_and(u8::is_ascii_digit)
            || !tag
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b".-+".contains(&byte))
        {
            return Err("Invalid stable Core release tag.");
        }

        let asset = self
            .assets
            .iter()
            .find(|asset| asset.name == ARCHIVE)
            .ok_or("The latest Core release has no extension archive.")?;
        if !(1..=MAX_ARCHIVE_BYTES).contains(&asset.size) {
            return Err("Unexpected Core archive size.");
        }

        let checksum = asset
            .digest
            .as_deref()
            .and_then(|digest| digest.strip_prefix("sha256:"))
            .ok_or("Missing Core release checksum.")?;
        let mut expected = [0; 32];
        hex::decode_to_slice(checksum, &mut expected)
            .map_err(|_| "Invalid Core release checksum.")?;

        Ok((asset, expected))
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

    let (asset, expected) = release.archive().map_err(ApiResponse::error)?;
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

// Older bundled clients poll this endpoint before showing the manual installer.
#[derive(Serialize)]
struct BootstrapStatus {
    step: &'static str,
    message: &'static str,
    heavy: bool,
}

#[utoipa::path(get, path = "/", responses((status = OK, description = "Core bootstrap status")))]
async fn progress(state: GetState, permissions: GetPermissionManager) -> ApiResponseResult {
    permissions.has_admin_permission("extensions.read")?;
    ApiResponse::new_serialized(BootstrapStatus {
        step: "idle",
        message: "",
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_bounded_stable_archive_with_a_sha256_digest_can_be_downloaded() {
        let mut release = Release {
            tag_name: "v1.0.0".into(),
            draft: false,
            prerelease: false,
            assets: vec![Asset {
                name: ARCHIVE.into(),
                size: MAX_ARCHIVE_BYTES,
                digest: Some(format!("sha256:{}", "ab".repeat(32))),
            }],
        };
        assert_eq!(release.archive().unwrap().1, [0xab; 32]);

        release.prerelease = true;
        assert!(release.archive().is_err());
        release.prerelease = false;

        for size in [0, MAX_ARCHIVE_BYTES + 1] {
            release.assets[0].size = size;
            assert!(release.archive().is_err());
        }
        release.assets[0].size = 1;

        for digest in [
            None,
            Some("sha256:abcd".into()),
            Some("sha256:".to_owned() + &"gg".repeat(32)),
        ] {
            release.assets[0].digest = digest;
            assert!(release.archive().is_err());
        }
    }
}
