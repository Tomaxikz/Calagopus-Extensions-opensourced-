use axum::http::StatusCode;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use shared::{
    ApiError, State,
    response::{ApiResponse, ApiResponseResult},
};
use tokio::io::AsyncReadExt;
use utoipa::ToSchema;
use utoipa_axum::{router::OpenApiRouter, routes};

#[derive(ToSchema, Deserialize)]
struct Params {
    file: compact_str::CompactString,
}

fn content_hash(content: &str) -> String {
    hex::encode(Sha256::digest(content.as_bytes()))
}

enum FileReadError {
    Unsupported,
    Ignored,
    Wings(StatusCode, wings_api::ApiError),
    TooLarge,
    Other(anyhow::Error),
}

impl FileReadError {
    fn into_route_result(self) -> ApiResponseResult {
        match self {
            Self::Unsupported => ApiResponse::error("Unsupported config file type.")
                .with_status(StatusCode::BAD_REQUEST)
                .ok(),
            Self::Ignored => ApiResponse::error("File not found.")
                .with_status(StatusCode::NOT_FOUND)
                .ok(),
            Self::Wings(status, err) => ApiResponse::new_serialized(ApiError::new_wings_value(err))
                .with_status(status)
                .ok(),
            Self::TooLarge => ApiResponse::error("file size exceeds limit")
                .with_status(StatusCode::PAYLOAD_TOO_LARGE)
                .ok(),
            Self::Other(err) => Err(err.into()),
        }
    }
}

impl From<anyhow::Error> for FileReadError {
    fn from(value: anyhow::Error) -> Self {
        Self::Other(value)
    }
}

async fn read_file(
    state: &shared::State,
    server: &mut shared::models::server::Server,
    file: &str,
) -> Result<String, FileReadError> {
    if crate::parsers::supported_format(file).is_none() {
        return Err(FileReadError::Unsupported);
    }
    if server.is_ignored(file, false) {
        return Err(FileReadError::Ignored);
    }

    let max_file_manager_view_size = state
        .settings
        .get_as(|s| s.server.max_file_manager_view_size)
        .await?;

    let mut contents = match server
        .node
        .fetch_cached(&state.database)
        .await?
        .api_client(&state.database)
        .await?
        .get_servers_server_files_contents(
            server.uuid,
            &wings_api::servers_server_files_contents::get::Query {
                file: Some(file.into()),
                download: Some(false),
                max_size: Some(max_file_manager_view_size),
                ignored: server.subuser_ignored_files.clone(),
                ..Default::default()
            },
        )
        .await
    {
        Ok(data) => data,
        Err(wings_api::client::ApiHttpError::Http(
            status @ (StatusCode::NOT_FOUND | StatusCode::EXPECTATION_FAILED),
            err,
        )) => return Err(FileReadError::Wings(status, err)),
        Err(wings_api::client::ApiHttpError::Http(StatusCode::PAYLOAD_TOO_LARGE, _)) => {
            return Err(FileReadError::TooLarge);
        }
        Err(err) => return Err(FileReadError::Other(err.into())),
    };

    let mut bytes = Vec::new();
    contents
        .read_to_end(&mut bytes)
        .await
        .map_err(anyhow::Error::from)?;

    String::from_utf8(bytes).map_err(|err| FileReadError::Other(anyhow::anyhow!(err)))
}

mod get {
    use super::{Params, content_hash, read_file};
    use axum::{extract::Query, http::StatusCode};
    use serde::Serialize;
    use shared::{
        ApiError, GetState,
        models::{
            server::{GetServer, GetServerActivityLogger},
            user::GetPermissionManager,
        },
        response::{ApiResponse, ApiResponseResult},
    };
    use utoipa::ToSchema;

    #[derive(ToSchema, Serialize)]
    struct Response {
        file: compact_str::CompactString,
        content_hash: String,
        #[schema(inline)]
        config: crate::parsers::ParsedConfig,
    }

    #[utoipa::path(get, path = "/", responses(
        (status = OK, body = inline(Response)),
        (status = BAD_REQUEST, body = ApiError),
        (status = UNAUTHORIZED, body = ApiError),
        (status = NOT_FOUND, body = ApiError),
        (status = EXPECTATION_FAILED, body = ApiError),
        (status = PAYLOAD_TOO_LARGE, body = ApiError),
    ), params(
        (
            "server" = uuid::Uuid,
            description = "The server ID",
            example = "123e4567-e89b-12d3-a456-426614174000",
        ),
        (
            "file" = String, Query,
            description = "The config file to parse",
            example = "/server.properties",
        ),
    ))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        mut server: GetServer,
        activity_logger: GetServerActivityLogger,
        Query(params): Query<Params>,
    ) -> ApiResponseResult {
        permissions.has_server_permission("files.read-content")?;

        let content = match read_file(&state, &mut server, &params.file).await {
            Ok(content) => content,
            Err(err) => return err.into_route_result(),
        };

        let config = match crate::parsers::parse_config(&params.file, &content) {
            Ok(config) => config,
            Err(err) => {
                return ApiResponse::error(err.to_string())
                    .with_status(StatusCode::BAD_REQUEST)
                    .ok();
            }
        };

        activity_logger
            .log(
                "server:file.config-editor-read",
                serde_json::json!({
                    "file": params.file,
                    "fields": config.fields.len(),
                }),
            )
            .await;

        ApiResponse::new_serialized(Response {
            file: params.file,
            content_hash: content_hash(&content),
            config,
        })
        .ok()
    }
}

mod post {
    use super::{Params, content_hash, read_file};
    use axum::{extract::Query, http::StatusCode};
    use serde::{Deserialize, Serialize};
    use serde_json::Value;
    use shared::{
        ApiError, GetState,
        models::{
            server::{GetServer, GetServerActivityLogger},
            user::{GetPermissionManager, GetUser},
        },
        response::{ApiResponse, ApiResponseResult},
    };
    use std::collections::HashMap;
    use utoipa::ToSchema;

    #[derive(ToSchema, Deserialize)]
    pub struct Payload {
        expected_hash: Option<String>,
        #[schema(value_type = serde_json::Value)]
        values: HashMap<String, Value>,
    }

    #[derive(ToSchema, Serialize)]
    struct Response {
        file: compact_str::CompactString,
        content_hash: String,
        revision_id: Option<i64>,
        #[schema(inline)]
        config: crate::parsers::ParsedConfig,
    }

    #[utoipa::path(post, path = "/", responses(
        (status = CONFLICT, body = ApiError),
        (status = OK, body = inline(Response)),
        (status = BAD_REQUEST, body = ApiError),
        (status = UNAUTHORIZED, body = ApiError),
        (status = NOT_FOUND, body = ApiError),
        (status = EXPECTATION_FAILED, body = ApiError),
        (status = PAYLOAD_TOO_LARGE, body = ApiError),
    ), params(
        (
            "server" = uuid::Uuid,
            description = "The server ID",
            example = "123e4567-e89b-12d3-a456-426614174000",
        ),
        (
            "file" = String, Query,
            description = "The config file to update",
            example = "/server.properties",
        ),
    ), request_body = inline(Payload))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        user: GetUser,
        mut server: GetServer,
        activity_logger: GetServerActivityLogger,
        Query(params): Query<Params>,
        shared::Payload(data): shared::Payload<Payload>,
    ) -> ApiResponseResult {
        permissions.has_server_permission("files.read-content")?;
        permissions.has_server_permission("files.update")?;

        let content = match read_file(&state, &mut server, &params.file).await {
            Ok(content) => content,
            Err(err) => return err.into_route_result(),
        };

        let (updated, config) = match prepare_update(&params.file, &content, &data) {
            Ok(result) => result,
            Err((status, message)) => return ApiResponse::error(message).with_status(status).ok(),
        };
        let updated_hash = content_hash(&updated);
        let revision_id = match server
            .node
            .fetch_cached(&state.database)
            .await?
            .api_client(&state.database)
            .await?
            .post_servers_server_files_write(
                server.uuid,
                wings_api::client::AsyncRequestReader::new(std::io::Cursor::new(
                    updated.into_bytes(),
                )),
                &wings_api::servers_server_files_write::post::Query {
                    file: Some(params.file.clone()),
                    user: Some(user.uuid),
                    ignored: server.0.subuser_ignored_files,
                    ..Default::default()
                },
            )
            .await
        {
            Ok(data) => data.revision_id,
            Err(wings_api::client::ApiHttpError::Http(
                status @ (StatusCode::NOT_FOUND | StatusCode::EXPECTATION_FAILED),
                err,
            )) => {
                return ApiResponse::new_serialized(ApiError::new_wings_value(err))
                    .with_status(status)
                    .ok();
            }
            Err(err) => return Err(err.into()),
        };

        activity_logger
            .log(
                "server:file.config-editor-update",
                serde_json::json!({
                    "file": params.file,
                    "revision_id": revision_id,
                    "fields": data.values.keys().collect::<Vec<_>>(),
                }),
            )
            .await;

        ApiResponse::new_serialized(Response {
            file: params.file,
            content_hash: updated_hash,
            revision_id,
            config,
        })
        .ok()
    }

    fn prepare_update(
        file: &str,
        content: &str,
        data: &Payload,
    ) -> Result<(String, crate::parsers::ParsedConfig), (StatusCode, String)> {
        if let Some(expected) = &data.expected_hash
            && *expected != content_hash(content)
        {
            return Err((
                StatusCode::CONFLICT,
                "The file changed on the server. Copy your edits, then reload the file before saving.".into(),
            ));
        }

        let bad_request = |err: anyhow::Error| (StatusCode::BAD_REQUEST, err.to_string());
        let updated = crate::parsers::apply_config_values(file, content, &data.values)
            .map_err(bad_request)?;
        let config = crate::parsers::parse_config(file, &updated).map_err(bad_request)?;
        Ok((updated, config))
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use serde_json::json;

        #[test]
        fn reject_stale_line_numbers_before_editing_a_file() {
            let original = "name=first\nname=second\n";
            let data = Payload {
                expected_hash: Some(content_hash(original)),
                values: HashMap::from([("name@2".into(), json!("updated"))]),
            };
            let shifted = format!("# added\n{original}");
            let err = prepare_update("server.properties", &shifted, &data).unwrap_err();
            assert_eq!(err.0, StatusCode::CONFLICT);

            let (text, parsed) = prepare_update("server.properties", original, &data).unwrap();
            assert_eq!(text, "name=first\nname=updated\n");
            assert_eq!(parsed.fields[1].value, "updated");
        }

        #[test]
        fn requests_without_a_hash_still_validate_before_writing() {
            let data: Payload = serde_json::from_value(json!({"values": {"/port": 42}})).unwrap();
            let (_, parsed) = prepare_update("settings.json", r#"{"port": 7}"#, &data).unwrap();
            assert_eq!(parsed.fields[0].value, 42);
            let err = prepare_update("settings.json", "{", &data).unwrap_err();
            assert_eq!(err.0, StatusCode::BAD_REQUEST);
        }
    }
}

pub fn router(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(get::route))
        .routes(routes!(post::route))
        .with_state(state.clone())
}
