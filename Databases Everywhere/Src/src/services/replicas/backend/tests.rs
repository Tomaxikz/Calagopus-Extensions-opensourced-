use super::*;
use axum::{
    Json, Router,
    routing::{get, post},
};
use serde_json::json;

fn proxy() -> ProxyRecord {
    let proxy_id = uuid::Uuid::new_v4();
    ProxyRecord {
        uuid: proxy_id,
        remote_id: Some(proxy_id.to_string()),
        server_uuid: uuid::Uuid::new_v4(),
        dbev_node_uuid: uuid::Uuid::new_v4(),
        name: "test".into(),
        protocol: DatabaseProtocol::Postgres,
        username: format!("px_{}", &proxy_id.simple().to_string()[..20]),
        password: Vec::new(),
        public_host: String::new(),
        public_port: 5432,
        backend: "dbev".into(),
        state: "ready".into(),
        created: chrono::Utc::now(),
    }
}

#[test]
fn live_enrollment_needs_a_local_dedicated_member() {
    let node = uuid::Uuid::new_v4();
    assert!(live_member_requirement(node, node, DeploymentMode::Dedicated).is_none());
    assert!(live_member_requirement(node, node, DeploymentMode::Shared).is_some());
    assert!(
        live_member_requirement(node, uuid::Uuid::new_v4(), DeploymentMode::Dedicated).is_some()
    );
}

#[tokio::test]
async fn proxy_creation_requires_the_requested_identity_and_a_usable_endpoint() {
    let proxy = proxy();
    let proxy_id = proxy.uuid;
    let server_id = proxy.server_uuid;
    for (id, host, port, valid) in [
        (proxy_id, "db.example.test", 5432, true),
        (uuid::Uuid::new_v4(), "db.example.test", 5432, false),
        (proxy_id, "  ", 5432, false),
        (proxy_id, "db.example.test", 0, false),
        (proxy_id, "db.example.test", 65536, false),
    ] {
        let router = Router::new().route(
            "/api/proxies",
            post(move |Json(body): Json<serde_json::Value>| async move {
                assert_eq!(body["server_id"], server_id.to_string());
                assert_eq!(body["proxy_id"], proxy_id.to_string());
                assert_eq!(body["protocol"], "postgres");
                (
                    StatusCode::CREATED,
                    Json(json!({"proxy_id":id, "public_host":host, "public_port":port})),
                )
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let task = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let result = DbevClient::for_test(&url)
            .create_proxy(&proxy, "fixture-password")
            .await;
        assert_eq!(result.is_ok(), valid);
        task.abort();
    }
}

#[tokio::test]
async fn detects_members_through_the_daemon_client() {
    let proxy = proxy();
    let proxy_id = proxy.uuid;
    let instance = uuid::Uuid::new_v4();
    for (status, body, expected) in [
        (
            StatusCode::OK,
            json!({"members":[{"instance_id":instance,"state":"ready"}]}),
            "ready",
        ),
        (
            StatusCode::OK,
            json!({"members":[{"instance_id":instance,"state":"syncing","message":"catching up"}]}),
            "syncing",
        ),
        (
            StatusCode::OK,
            json!({"members":[{"instance_id":instance,"state":"failed"}]}),
            "failed",
        ),
        (StatusCode::OK, json!({"members":[]}), "not_member"),
        (
            StatusCode::OK,
            json!({"members":[{"instance_id":instance,"state":"not_running"}]}),
            "not_running",
        ),
        (StatusCode::FORBIDDEN, json!({"error":"denied"}), "unknown"),
        (
            StatusCode::NOT_FOUND,
            json!({"error":"proxy not found"}),
            "unknown",
        ),
        (
            StatusCode::OK,
            json!({"members":[{"instance_id":uuid::Uuid::new_v4(),"state":"ready"}]}),
            "not_member",
        ),
        (
            StatusCode::OK,
            json!({"members":[{"instance_id":instance,"state":"future"}]}),
            "unknown",
        ),
        (
            StatusCode::OK,
            json!({"members":[{"state":"ready"}]}),
            "unknown",
        ),
        (
            StatusCode::SERVICE_UNAVAILABLE,
            json!({"error":"offline"}),
            "unknown",
        ),
    ] {
        let router = Router::new().route(
            &format!("/api/proxies/{proxy_id}/members"),
            get(move || async move { (status, Json(body)) }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let task = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let backend = DbevClient::for_test(&url);
        let result = backend
            .member_states(&proxy)
            .await
            .map_err(|err| err.to_string());
        let (state, message) = observed_member_state(&result, instance);
        assert_eq!(state, expected);
        if state == "syncing" {
            assert_eq!(message.as_deref(), Some("catching up"));
        }
        task.abort();
    }
}
