pub mod get {
    use axum::{
        extract::Query,
        http::{HeaderMap, HeaderName, StatusCode, header},
    };
    use serde::Deserialize;
    use shared::{
        ApiError, GetState,
        models::{
            server::{GetServer, GetServerActivityLogger},
            user::{GetPermissionManager, GetUser},
        },
        response::{ApiResponse, ApiResponseResult},
    };
    use utoipa::ToSchema;

    #[derive(ToSchema, Deserialize)]
    pub struct Params {
        file: compact_str::CompactString,
    }

    const FORWARDED_HEADERS: [HeaderName; 4] = [
        header::CONTENT_LENGTH,
        header::CONTENT_RANGE,
        header::LAST_MODIFIED,
        header::ETAG,
    ];

    fn content_type(file: &str) -> &'static str {
        let extension = file
            .rsplit_once('.')
            .map(|(_, extension)| extension.to_ascii_lowercase())
            .unwrap_or_default();

        match extension.as_str() {
            "mp3" => "audio/mpeg",
            "wav" | "wave" => "audio/wav",
            "ogg" | "oga" | "opus" => "audio/ogg",
            "flac" => "audio/flac",
            "aac" => "audio/aac",
            "m4a" | "m4b" => "audio/mp4",
            "weba" => "audio/webm",
            "aif" | "aiff" => "audio/aiff",
            "mp4" | "m4v" => "video/mp4",
            "webm" => "video/webm",
            "mkv" => "video/x-matroska",
            "mov" => "video/quicktime",
            "ogv" => "video/ogg",
            "avi" => "video/x-msvideo",
            "wmv" => "video/x-ms-wmv",
            "flv" => "video/x-flv",
            "3gp" => "video/3gpp",
            "vtt" => "text/vtt",
            _ => "application/octet-stream",
        }
    }

    fn is_initial_request(range: Option<&str>) -> bool {
        match range {
            None => true,
            Some(range) => range.trim().strip_prefix("bytes=").is_some_and(|range| {
                (range.starts_with("0-") && range != "0-0") || range.starts_with('-')
            }),
        }
    }

    #[utoipa::path(get, path = "/", responses(
        (status = OK, body = String),
        (status = PARTIAL_CONTENT, body = String),
        (status = UNAUTHORIZED, body = ApiError),
        (status = NOT_FOUND, body = ApiError),
        (status = RANGE_NOT_SATISFIABLE, body = ApiError),
    ), params(
        (
            "server" = uuid::Uuid,
            description = "The server ID",
            example = "123e4567-e89b-12d3-a456-426614174000",
        ),
        (
            "file" = String, Query,
            description = "The file to stream",
            example = "/music/track.mp3",
        ),
    ))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        user: GetUser,
        mut server: GetServer,
        activity_logger: GetServerActivityLogger,
        headers: HeaderMap,
        Query(params): Query<Params>,
    ) -> ApiResponseResult {
        permissions.has_server_permission("files.read-content")?;
        crate::service::features::require_any(
            &state,
            crate::service::features::stream_readers(&params.file),
        )
        .await?;

        if server.is_ignored(&params.file, false) {
            return ApiResponse::error("file not found")
                .with_status(StatusCode::NOT_FOUND)
                .ok();
        }

        let range = headers.get(header::RANGE);
        let response = crate::service::wings_file::download(
            &state,
            user.uuid,
            &mut server,
            &params.file,
            range,
        )
        .await?;
        let status = response.status();

        if !status.is_success() {
            let message = if status == StatusCode::RANGE_NOT_SATISFIABLE {
                "range not satisfiable"
            } else if status == StatusCode::NOT_FOUND {
                "file not found"
            } else {
                "failed to stream file"
            };

            return ApiResponse::error(message).with_status(status).ok();
        }

        if is_initial_request(range.and_then(|range| range.to_str().ok())) {
            activity_logger
                .log(
                    "server:file.read-content",
                    serde_json::json!({
                        "file": params.file,
                    }),
                )
                .await;
        }

        let mut forwarded = HeaderMap::new();
        for name in FORWARDED_HEADERS {
            if let Some(value) = response.headers().get(&name) {
                forwarded.insert(name, value.clone());
            }
        }

        ApiResponse::new(axum::body::Body::from_stream(response.bytes_stream()))
            .with_status(status)
            .with_headers(&forwarded)
            .with_header("Content-Type", content_type(&params.file))
            .with_header("Accept-Ranges", "bytes")
            .with_header("Cache-Control", "private, no-store")
            .with_header("Content-Security-Policy", "sandbox")
            .with_header("X-Content-Type-Options", "nosniff")
            .ok()
    }
}
