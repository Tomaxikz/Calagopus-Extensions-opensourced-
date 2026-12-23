pub mod get {
    use crate::service::{image_codec as codec, wings_file};
    use axum::{extract::Query, http::StatusCode};
    use serde::Deserialize;
    use shared::{
        ApiError, GetState,
        models::{
            server::GetServer,
            user::{GetPermissionManager, GetUser},
        },
        response::{ApiResponse, ApiResponseResult},
    };
    use utoipa::ToSchema;

    #[derive(ToSchema, Deserialize)]
    pub struct Params {
        file: compact_str::CompactString,
    }

    #[utoipa::path(get, path = "/decode", responses(
        (status = OK, body = Vec<u8>, content_type = "image/png"),
        (status = UNAUTHORIZED, body = ApiError),
        (status = NOT_FOUND, body = ApiError),
        (status = PAYLOAD_TOO_LARGE, body = ApiError),
        (status = UNPROCESSABLE_ENTITY, body = ApiError),
    ), params(
        (
            "server" = uuid::Uuid,
            description = "The server ID",
            example = "123e4567-e89b-12d3-a456-426614174000",
        ),
        (
            "file" = String, Query,
            description = "The image file to decode",
            example = "/images/photo.tiff",
        ),
    ))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        user: GetUser,
        mut server: GetServer,
        Query(params): Query<Params>,
    ) -> ApiResponseResult {
        permissions.has_server_permission("files.read-content")?;
        crate::service::features::require(&state, crate::service::features::Feature::Image).await?;

        if server.is_ignored(&params.file, false) {
            return ApiResponse::error("file not found")
                .with_status(StatusCode::NOT_FOUND)
                .ok();
        }

        let response =
            wings_file::download(&state, user.uuid, &mut server, &params.file, None).await?;
        let bytes = wings_file::read_source(
            response,
            wings_file::MAX_SOURCE_SIZE,
            "image is too large to decode",
        )
        .await?;

        let file = params.file.to_string();
        let decoded = tokio::task::spawn_blocking(move || codec::decode_to_png(&bytes, &file))
            .await
            .map_err(anyhow::Error::from)?;

        match decoded {
            Ok((png, width, height)) => ApiResponse::new(axum::body::Body::from(png))
                .with_header("Content-Type", "image/png")
                .with_header("Cache-Control", "private, no-store")
                .with_header("X-Content-Type-Options", "nosniff")
                .with_header("X-Image-Width", width.to_string())
                .with_header("X-Image-Height", height.to_string())
                .ok(),
            Err(err) => ApiResponse::error(err.message())
                .with_status(StatusCode::UNPROCESSABLE_ENTITY)
                .ok(),
        }
    }
}

pub mod post {
    use crate::service::{image_codec as codec, wings_file};
    use axum::{extract::Query, http::StatusCode};
    use serde::{Deserialize, Serialize};
    use shared::{
        ApiError, GetState,
        models::{
            server::{GetServer, GetServerActivityLogger},
            user::{GetPermissionManager, GetUser},
        },
        response::{ApiResponse, ApiResponseResult},
    };
    use utoipa::ToSchema;

    const MAX_BODY_SIZE: usize = 192 * 1024 * 1024;

    #[derive(ToSchema, Deserialize)]
    pub struct Params {
        file: compact_str::CompactString,
        format: compact_str::CompactString,
        quality: Option<u8>,
    }

    #[derive(ToSchema, Serialize)]
    struct Response {
        size: u64,
        width: u32,
        height: u32,
    }

    #[utoipa::path(post, path = "/encode", responses(
        (status = OK, body = inline(Response)),
        (status = BAD_REQUEST, body = ApiError),
        (status = UNAUTHORIZED, body = ApiError),
        (status = NOT_FOUND, body = ApiError),
        (status = PAYLOAD_TOO_LARGE, body = ApiError),
        (status = UNPROCESSABLE_ENTITY, body = ApiError),
        (status = EXPECTATION_FAILED, body = ApiError),
    ), params(
        (
            "server" = uuid::Uuid,
            description = "The server ID",
            example = "123e4567-e89b-12d3-a456-426614174000",
        ),
        (
            "file" = String, Query,
            description = "The file to write the encoded image to",
            example = "/images/photo.webp",
        ),
        (
            "format" = String, Query,
            description = "png, jpeg, webp, gif, bmp, ico, tiff, tga, qoi or pnm",
            example = "webp",
        ),
        (
            "quality" = Option<u8>, Query,
            description = "JPEG quality from 1 to 100",
            example = 90,
        ),
    ), request_body(content = Vec<u8>, content_type = "image/png"))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        user: GetUser,
        mut server: GetServer,
        activity_logger: GetServerActivityLogger,
        Query(params): Query<Params>,
        body: axum::body::Body,
    ) -> ApiResponseResult {
        permissions.has_server_permission("files.create")?;
        crate::service::features::require(&state, crate::service::features::Feature::Image).await?;

        if server.is_ignored(&params.file, false) {
            return ApiResponse::error("file not found")
                .with_status(StatusCode::NOT_FOUND)
                .ok();
        }

        let Ok(png) = axum::body::to_bytes(body, MAX_BODY_SIZE).await else {
            return ApiResponse::error("image is too large")
                .with_status(StatusCode::PAYLOAD_TOO_LARGE)
                .ok();
        };

        let format = params.format.to_string();
        let quality = params.quality;
        let encoded = tokio::task::spawn_blocking(move || codec::encode(&png, &format, quality))
            .await
            .map_err(anyhow::Error::from)?;

        let (bytes, width, height) = match encoded {
            Ok(encoded) => encoded,
            Err(codec::CodecError::BadRequest(message)) => {
                return ApiResponse::error(message).ok();
            }
            Err(codec::CodecError::Unprocessable(message)) => {
                return ApiResponse::error(message)
                    .with_status(StatusCode::UNPROCESSABLE_ENTITY)
                    .ok();
            }
        };

        tokio::spawn(async move {
            let size = wings_file::write(
                &state,
                user.uuid,
                &mut server,
                &activity_logger,
                &params.file,
                bytes,
            )
            .await?;

            ApiResponse::new_serialized(Response {
                size,
                width,
                height,
            })
            .ok()
        })
        .await?
    }
}
