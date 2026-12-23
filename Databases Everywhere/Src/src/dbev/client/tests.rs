use super::*;

#[test]
fn system_identity_requires_the_exact_root_node_and_stable_pool_namespace() {
    let valid = serde_json::json!({"uuid": "node-a", "token_id": "panel-a"});
    assert!(DbevClient::validate_identity(&valid, "node-a", "panel-a").is_ok());
    assert!(DbevClient::validate_identity(&valid, "node-b", "panel-a").is_err());
    assert!(DbevClient::validate_identity(&valid, "node-a", "panel-b").is_err());
    assert!(
        DbevClient::validate_identity(&serde_json::json!({"data": valid}), "node-a", "panel-a")
            .is_err()
    );
    assert!(DbevClient::validate_identity(&serde_json::json!({}), "node-a", "panel-a").is_err());
}
use futures_util::Stream;
use std::{
    pin::Pin,
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    task::{Context, Poll},
};

struct PendingUploadStream {
    polled: Arc<AtomicUsize>,
    dropped: Arc<AtomicBool>,
}

impl Stream for PendingUploadStream {
    type Item = Result<Vec<u8>, std::io::Error>;

    fn poll_next(self: Pin<&mut Self>, _context: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        self.polled.fetch_add(1, Ordering::SeqCst);
        Poll::Pending
    }
}

impl Drop for PendingUploadStream {
    fn drop(&mut self) {
        self.dropped.store(true, Ordering::SeqCst);
    }
}

fn client(base_url: &str) -> DbevClient {
    DbevClient::for_test(base_url)
}

#[tokio::test]
async fn system_fetch_authenticates_and_replaces_stale_snapshots_without_retrying_failures() {
    use axum::{
        http::{HeaderMap, StatusCode},
        response::IntoResponse,
    };
    let calls = Arc::new(AtomicUsize::new(0));
    let received = Arc::clone(&calls);
    let app = axum::Router::new().route(
        "/api/system",
        axum::routing::get(move |headers: HeaderMap| {
            let received = Arc::clone(&received);
            async move {
                assert_eq!(headers.get("authorization").unwrap(), "Bearer test");
                assert_eq!(headers.get("cache-control").unwrap(), "no-cache");
                let call = received.fetch_add(1, Ordering::SeqCst);
                if call >= 3 {
                    return StatusCode::UNAUTHORIZED.into_response();
                }
                let mut capability = serde_json::json!({
                    "protocol": "postgres", "enabled": true, "modes": ["dedicated", "shared"]
                });
                if call == 1 {
                    capability["shared_pool_scope"] = serde_json::json!("server");
                    capability["server_private_pools"] = serde_json::json!(true);
                }
                axum::Json(serde_json::json!({
                    "api_version": if call == 0 { "0.16.0" } else { "0.17.0" },
                    "version": "0.8.0", "future_field": 0,
                    "deployment_capabilities": [capability]
                }))
                .into_response()
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let client = client(&format!("http://{}", listener.local_addr().unwrap()));
    let server = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    for supported in [false, true, false] {
        let snapshot = client.system().await.unwrap();
        assert_eq!(snapshot["future_field"], 0);
        assert_eq!(
            crate::dbev::DbevCapabilities::from_system(&snapshot)
                .supports_private_shared(crate::domain::DatabaseProtocol::Postgres),
            supported
        );
    }
    assert!(client.system().await.is_err());
    assert_eq!(calls.load(Ordering::SeqCst), 4);
    server.abort();
}

#[test]
fn builds_browser_websocket_urls_from_the_trusted_node_origin() {
    assert_eq!(
        client("http://127.0.0.1:8090")
            .websocket_url("/ws/monitoring")
            .unwrap(),
        "ws://127.0.0.1:8090/ws/monitoring"
    );
    assert_eq!(
        client("https://db.example.test:9443/api?ignored=true")
            .websocket_url("/ws/instances/example/logs")
            .unwrap(),
        "wss://db.example.test:9443/ws/instances/example/logs"
    );
}

#[test]
fn missing_progress_is_not_evidence_of_pending_creation() {
    for status in [
        serde_json::json!({}),
        serde_json::json!({"instance_id": "db-1"}),
        serde_json::json!({"instance_id": "another-db", "status": "creating"}),
        serde_json::json!({"instance_id": "db-1", "status": "failed"}),
    ] {
        assert!(!pending_socket_creation(&status, "db-1"));
    }
    assert!(pending_socket_creation(
        &serde_json::json!({"instance_id": "db-1", "status": "creating"}),
        "db-1"
    ));
}

#[tokio::test]
async fn websocket_grants_distinguish_missing_instances_pending_creation_and_missing_routes() {
    use axum::{http::HeaderMap, response::IntoResponse};
    for (token_status, present, pending, expected, message) in [
        (
            StatusCode::NOT_FOUND,
            false,
            false,
            StatusCode::NOT_FOUND,
            "cannot find database instance db-1",
        ),
        (
            StatusCode::NOT_FOUND,
            false,
            true,
            StatusCode::SERVICE_UNAVAILABLE,
            "creation is still pending",
        ),
        (
            StatusCode::NOT_FOUND,
            true,
            false,
            StatusCode::NOT_FOUND,
            "POST /api/ws-token was not found",
        ),
        (
            StatusCode::FORBIDDEN,
            false,
            false,
            StatusCode::FORBIDDEN,
            "token request failed",
        ),
    ] {
        let reads = Arc::new(AtomicUsize::new(0));
        let read_count = Arc::clone(&reads);
        let app = axum::Router::new()
            .route("/api/ws-token", axum::routing::post(move |headers: HeaderMap, axum::Json(body): axum::Json<serde_json::Value>| async move {
                assert_eq!(headers.get("authorization").unwrap(), "Bearer test");
                assert_eq!(body["instances"], serde_json::json!(["db-1"]));
                assert_eq!(body["scopes"], serde_json::json!(["monitor:read"]));
                assert!(body.get("all_instances").is_none());
                assert!(body.get("pools").is_none());
                (token_status, axum::Json(serde_json::json!({"error": "not found", "code": "not_found"})))
            }))
            .route("/api/instances/db-1", axum::routing::get(move || {
                let count = Arc::clone(&read_count);
                async move {
                    count.fetch_add(1, Ordering::SeqCst);
                    if present { axum::Json(serde_json::json!({"instance_id": "db-1", "status": "running"})).into_response() }
                    else { StatusCode::NOT_FOUND.into_response() }
                }
            }))
            .route("/api/instances/db-1/status", axum::routing::get(|| async {
                axum::Json(serde_json::json!({"instance_id": "db-1", "status": "creating"}))
            }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let client = client(&format!("http://{}", listener.local_addr().unwrap()));
        let server = tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });
        let error = client.instance_websocket_token::<serde_json::Value, _>(
            &serde_json::json!({"subject": "panel-user", "instances": ["db-1"], "scopes": ["monitor:read"], "ttl_seconds": 900}),
            &["db-1".to_owned()], pending.then_some(("db-1", "/api/instances/db-1/status")),
        ).await.unwrap_err();
        let (actual_message, actual_status) = readable_error(&error).unwrap();
        assert_eq!(actual_status, expected);
        assert!(actual_message.contains(message), "{actual_message}");
        assert_eq!(
            reads.load(Ordering::SeqCst),
            usize::from(token_status == StatusCode::NOT_FOUND)
        );
        server.abort();
    }
}

#[tokio::test]
async fn websocket_tokens_are_read_from_the_root_and_never_reused() {
    let calls = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&calls);
    let app = axum::Router::new().route("/api/ws-token", axum::routing::post(move || {
        let counter = Arc::clone(&counter);
        async move { axum::Json(serde_json::json!({"token": format!("fresh-{}", counter.fetch_add(1, Ordering::SeqCst)), "expires_at_unix": 2000})) }
    }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let client = client(&format!("http://{}", listener.local_addr().unwrap()));
    let server = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    for index in 0..2 {
        let token = client
            .instance_websocket_token::<serde_json::Value, _>(
                &serde_json::json!({}),
                &["db-1".to_owned()],
                None,
            )
            .await
            .unwrap();
        assert_eq!(token["token"], format!("fresh-{index}"));
        assert!(token.get("data").is_none());
    }
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    server.abort();
}

#[test]
fn rejects_non_websocket_paths() {
    assert!(
        client("https://db.example.test")
            .websocket_url("//evil.test/ws")
            .is_err()
    );
    assert!(
        client("https://db.example.test")
            .websocket_url("/api/system")
            .is_err()
    );
}

#[test]
fn safe_get_retry_backoff_is_bounded() {
    assert_eq!(get_retry_delay(0), Duration::from_millis(250));
    assert_eq!(get_retry_delay(1), Duration::from_millis(500));
    assert_eq!(get_retry_delay(20), Duration::from_millis(2_000));
}

#[test]
fn non_idempotent_mutations_are_never_replayed() {
    for method in [Method::POST, Method::PATCH, Method::DELETE] {
        assert!(!should_retry_request(
            method,
            reqwest::StatusCode::SERVICE_UNAVAILABLE,
            0,
            3,
        ));
    }
    assert!(should_retry_request(
        Method::GET,
        reqwest::StatusCode::SERVICE_UNAVAILABLE,
        0,
        3,
    ));
    assert!(!should_retry_request(
        Method::GET,
        reqwest::StatusCode::CONFLICT,
        0,
        3,
    ));
}

#[test]
fn preserves_sanitized_error_messages_and_codes_from_supported_envelopes() {
    let ordinary: DbevErrorBody = serde_json::from_value(serde_json::json!({
        "error": "shared placement is unavailable",
        "code": "placement_capability_unavailable",
        "error_id": "error-1"
    }))
    .unwrap();
    assert_eq!(
        format_error_body(&ordinary),
        "shared placement is unavailable [placement_capability_unavailable] (error id: error-1)"
    );

    let alternate: DbevErrorBody = serde_json::from_value(serde_json::json!({
        "message": "gateway recovery is not ready",
        "code": "gateway_not_ready"
    }))
    .unwrap();
    assert_eq!(
        format_error_body(&alternate),
        "gateway recovery is not ready [gateway_not_ready]"
    );

    let structured: DbevErrorBody = serde_json::from_value(serde_json::json!({
        "error": {
            "message": "disk shrink rejected because current data does not fit",
            "code": "disk_shrink_conflict",
            "error_id": "error-2"
        }
    }))
    .unwrap();
    assert_eq!(
        format_error_body(&structured),
        "disk shrink rejected because current data does not fit [disk_shrink_conflict] (error id: error-2)"
    );
}

#[test]
fn raw_upload_request_forwards_only_the_contract_headers_and_server_credentials() {
    let request = client("https://db.example.test:9443")
        .import_upload_request(
            "/api/instances/instance-1/import",
            4_294_967_296,
            "tenant%20dump.sql",
            Some(&"a".repeat(64)),
            reqwest::Body::from("streamed"),
        )
        .unwrap()
        .build()
        .unwrap();
    assert_eq!(
        request.url().as_str(),
        "https://db.example.test:9443/api/instances/instance-1/import"
    );
    assert_eq!(
        request.headers()[reqwest::header::CONTENT_LENGTH],
        "4294967296"
    );
    assert_eq!(
        request.headers()[reqwest::header::CONTENT_TYPE],
        "application/octet-stream"
    );
    assert_eq!(request.headers()["X-DBEV-Filename"], "tenant%20dump.sql");
    assert_eq!(
        request.headers()["X-DBEV-SHA256"].to_str().unwrap(),
        "a".repeat(64).as_str()
    );
    assert_eq!(
        request.headers()[reqwest::header::AUTHORIZATION],
        "Bearer test"
    );
    assert!(
        request
            .headers()
            .get(reqwest::header::CONTENT_ENCODING)
            .is_none()
    );
}

#[test]
fn multi_gibibyte_uploads_are_not_eagerly_buffered_and_drop_the_upstream_stream() {
    let polled = Arc::new(AtomicUsize::new(0));
    let dropped = Arc::new(AtomicBool::new(false));
    let body = reqwest::Body::wrap_stream(PendingUploadStream {
        polled: Arc::clone(&polled),
        dropped: Arc::clone(&dropped),
    });
    let request = client("https://db.example.test")
        .import_upload_request(
            "/api/instances/instance-1/import",
            8 * 1024 * 1024 * 1024,
            "large.sql",
            None,
            body,
        )
        .unwrap()
        .build()
        .unwrap();

    assert_eq!(polled.load(Ordering::SeqCst), 0);
    drop(request);
    assert!(dropped.load(Ordering::SeqCst));
}
