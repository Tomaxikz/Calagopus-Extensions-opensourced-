use shared::State;
use utoipa_axum::{router::OpenApiRouter, routes};

mod post {
    use axum::http::StatusCode;
    use serde::{Deserialize, Serialize};
    use serde_json::Value;
    use shared::{
        ApiError, GetState,
        models::user::GetPermissionManager,
        response::{ApiResponse, ApiResponseResult},
    };
    use std::collections::HashMap;
    use utoipa::ToSchema;

    #[derive(ToSchema, Deserialize)]
    pub struct Payload {
        file: compact_str::CompactString,
        content: String,
        #[serde(default)]
        #[schema(value_type = serde_json::Value)]
        values: HashMap<String, Value>,
    }

    #[derive(ToSchema, Serialize)]
    struct Response {
        content: String,
        #[schema(inline)]
        config: crate::parsers::ParsedConfig,
    }

    /// Parses unsaved editor text and applies field values to it. Nothing is read from or written to the server.
    #[utoipa::path(post, path = "/", responses(
        (status = OK, body = inline(Response)),
        (status = BAD_REQUEST, body = ApiError),
        (status = UNAUTHORIZED, body = ApiError),
        (status = PAYLOAD_TOO_LARGE, body = ApiError),
    ), params(
        (
            "server" = uuid::Uuid,
            description = "The server ID",
            example = "123e4567-e89b-12d3-a456-426614174000",
        ),
    ), request_body = inline(Payload))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        shared::Payload(data): shared::Payload<Payload>,
    ) -> ApiResponseResult {
        permissions.has_server_permission("files.read-content")?;

        let limit = state
            .settings
            .get_as(|s| s.server.max_file_manager_view_size)
            .await?;
        match tokio::task::spawn_blocking(move || transform(data, limit)).await? {
            Ok(response) => ApiResponse::new_serialized(response).ok(),
            Err((status, message)) => ApiResponse::error(message).with_status(status).ok(),
        }
    }

    fn transform(data: Payload, limit: u64) -> Result<Response, (StatusCode, String)> {
        let limit = limit.min(1024 * 1024);
        let check_size = |text: &str| {
            if text.len() as u64 > limit {
                Err((
                    StatusCode::PAYLOAD_TOO_LARGE,
                    format!(
                        "This file exceeds the form limit of {limit} bytes. Open it in the text editor."
                    ),
                ))
            } else {
                Ok(())
            }
        };
        check_size(&data.content)?;
        let bad_request = |err: anyhow::Error| (StatusCode::BAD_REQUEST, err.to_string());
        let content = if data.values.is_empty() {
            data.content
        } else {
            crate::parsers::apply_config_values(&data.file, &data.content, &data.values)
                .map_err(bad_request)?
        };
        check_size(&content)?;
        let config = crate::parsers::parse_config(&data.file, &content).map_err(bad_request)?;
        if config.fields.len() > 2000 {
            return Err((
                StatusCode::PAYLOAD_TOO_LARGE,
                "Too many fields for form editing. Open the file in the text editor.".into(),
            ));
        }
        Ok(Response { content, config })
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use serde_json::json;

        fn payload(file: &str, content: &str) -> Payload {
            Payload {
                file: file.into(),
                content: content.into(),
                values: HashMap::new(),
            }
        }

        #[test]
        fn parse_preserves_the_posted_buffer() {
            let text = "# unsaved\r\nMixedKey=7\r\n";
            let response =
                transform(payload("server.properties", text), text.len() as u64).unwrap();
            assert_eq!(response.content, text);
            assert_eq!(response.config.fields[0].value, json!(7));
        }

        #[test]
        fn apply_returns_the_updated_buffer_and_fields() {
            let mut data = payload("config.json", r#"{"MixedKey":3}"#);
            let parsed = transform(payload(&data.file, &data.content), 100).unwrap();
            data.values
                .insert(parsed.config.fields[0].id.clone(), json!(4));
            let result = transform(data, 100).unwrap();
            assert_eq!(
                serde_json::from_str::<Value>(&result.content).unwrap(),
                json!({"MixedKey":4})
            );
            assert_eq!(result.config.fields[0].value, json!(4));
        }

        #[test]
        fn rejects_unsupported_and_malformed_text() {
            for data in [payload("file.txt", "x"), payload("config.json", "{")] {
                assert_eq!(
                    transform(data, 100).err().unwrap().0,
                    StatusCode::BAD_REQUEST
                );
            }
        }

        #[test]
        fn rejects_too_many_form_controls() {
            let text = "key=value\n".repeat(2001);
            assert_eq!(
                transform(payload("x.properties", &text), u64::MAX)
                    .err()
                    .unwrap()
                    .0,
                StatusCode::PAYLOAD_TOO_LARGE
            );
        }

        #[test]
        fn enforces_byte_limit_before_and_after_apply() {
            assert_eq!(
                transform(payload("x.properties", "x=é"), 3)
                    .err()
                    .unwrap()
                    .0,
                StatusCode::PAYLOAD_TOO_LARGE
            );
            let mut data = payload("x.properties", "x=a");
            let parsed = transform(payload(&data.file, &data.content), 3).unwrap();
            data.values
                .insert(parsed.config.fields[0].id.clone(), json!("long"));
            assert_eq!(
                transform(data, 3).err().unwrap().0,
                StatusCode::PAYLOAD_TOO_LARGE
            );
        }
    }
}

pub fn router(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(post::route))
        .with_state(state.clone())
}
