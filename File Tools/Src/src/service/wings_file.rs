use axum::http::StatusCode;
use compact_str::ToCompactString;
use futures_util::StreamExt;
use serde::Serialize;
use shared::{
    ApiError, State,
    jwt::BasePayload,
    models::server::{Server, ServerActivityLogger},
    response::ApiResponse,
};
use std::path::PathBuf;

#[derive(Serialize)]
struct FileDownloadJwt<'a> {
    #[serde(flatten)]
    base: BasePayload,

    file_path: PathBuf,
    ignored_files: &'a [compact_str::CompactString],
    server_uuid: uuid::Uuid,
    unique_id: uuid::Uuid,
}

pub async fn download(
    state: &State,
    user_uuid: uuid::Uuid,
    server: &mut Server,
    file: &str,
    range: Option<&axum::http::HeaderValue>,
) -> Result<reqwest::Response, anyhow::Error> {
    let node = server.node.fetch_cached(&state.database).await?;
    let now = chrono::Utc::now().timestamp();

    let token = node
        .create_jwt(
            &state.database,
            &state.jwt,
            &FileDownloadJwt {
                base: BasePayload {
                    scope: "file-download".into(),
                    issuer: "panel".into(),
                    subject: None,
                    audience: Vec::new(),
                    expiration_time: Some(now + 60),
                    not_before: None,
                    issued_at: Some(now),
                    jwt_id: user_uuid.to_compact_string(),
                },
                file_path: PathBuf::from(file),
                ignored_files: server.subuser_ignored_files.as_deref().unwrap_or(&[]),
                server_uuid: server.uuid,
                unique_id: uuid::Uuid::new_v4(),
            },
        )
        .await?;

    let mut url = node.url("/download/file");
    url.set_query(Some(&format!("token={}", urlencoding::encode(&token))));

    let mut request = state.client.get(url);
    if let Some(range) = range {
        request = request.header(axum::http::header::RANGE, range.clone());
    }

    Ok(request.send().await?)
}

pub async fn write(
    state: &State,
    user_uuid: uuid::Uuid,
    server: &mut Server,
    activity_logger: &ServerActivityLogger,
    file: &str,
    bytes: Vec<u8>,
) -> Result<u64, ApiResponse> {
    let size = bytes.len() as u64;
    let result = server
        .node
        .fetch_cached(&state.database)
        .await?
        .api_client(&state.database)
        .await?
        .post_servers_server_files_write(
            server.uuid,
            wings_api::client::AsyncRequestReader::new(std::io::Cursor::new(bytes)),
            &wings_api::servers_server_files_write::post::Query {
                file: Some(file.into()),
                user: Some(user_uuid),
                ignored: server.subuser_ignored_files.clone(),
                ..Default::default()
            },
        )
        .await;

    let revision_id = match result {
        Ok(data) => data.revision_id,
        Err(wings_api::client::ApiHttpError::Http(
            status @ (StatusCode::NOT_FOUND | StatusCode::EXPECTATION_FAILED),
            err,
        )) => {
            return Err(
                ApiResponse::new_serialized(ApiError::new_wings_value(err)).with_status(status)
            );
        }
        Err(err) => return Err(anyhow::Error::from(err).into()),
    };

    activity_logger
        .log(
            "server:file.write",
            serde_json::json!({ "file": file, "revision_id": revision_id }),
        )
        .await;
    Ok(size)
}

pub const MAX_SOURCE_SIZE: u64 = 96 * 1024 * 1024;

pub async fn read_source(
    response: reqwest::Response,
    limit: u64,
    size_error: &'static str,
) -> Result<Vec<u8>, ApiResponse> {
    let status = response.status();
    if !status.is_success() {
        let message = if status == StatusCode::NOT_FOUND {
            "file not found"
        } else {
            "failed to read file"
        };
        return Err(ApiResponse::error(message).with_status(status));
    }
    let too_large = || ApiResponse::error(size_error).with_status(StatusCode::PAYLOAD_TOO_LARGE);
    if response
        .content_length()
        .is_some_and(|length| length > limit)
    {
        return Err(too_large());
    }
    let mut bytes = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(anyhow::Error::from)?;
        if bytes.len() as u64 + chunk.len() as u64 > limit {
            return Err(too_large());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::Response;

    #[tokio::test]
    async fn buffered_sources_check_status_and_size_before_returning_bytes() {
        let response = |status: u16, body: &'static str| {
            Response::builder()
                .status(status)
                .body(body)
                .unwrap()
                .into()
        };
        assert_eq!(
            read_source(response(200, "abc"), 3, "too large")
                .await
                .unwrap(),
            b"abc"
        );
        for (status, expected) in [(200, 413), (404, 404), (503, 503)] {
            let error = read_source(response(status, "abcd"), 3, "too large")
                .await
                .unwrap_err();
            assert_eq!(error.status.as_u16(), expected);
        }

        let chunks = futures_util::stream::iter([Ok::<_, std::io::Error>("ab"), Ok("cd")]);
        let body = reqwest::Body::wrap_stream(chunks);
        let response = Response::new(body).into();
        assert_eq!(
            read_source(response, 3, "too large")
                .await
                .unwrap_err()
                .status,
            StatusCode::PAYLOAD_TOO_LARGE
        );
    }
}
