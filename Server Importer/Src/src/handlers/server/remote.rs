use super::{require, usable};
use crate::{
    models::{
        settings,
        types::{
            BrowseItem, BrowseRequest, ConnectionInput, MAX_SELECTED, TestRequest, TestResponse,
        },
    },
    services::{
        connection::{self, Resolved, bad},
        probe, runner, validation,
    },
};
use serde::Serialize;
use serde_json::json;
use shared::{
    GetState, State,
    models::{
        server::{GetServer, GetServerActivityLogger},
        user::{GetPermissionManager, GetUser},
    },
    response::{ApiResponse, ApiResponseResult},
};
use std::net::IpAddr;
use utoipa::ToSchema;
use uuid::Uuid;

async fn prepare_probe(
    state: &State,
    server: Uuid,
    user: Uuid,
    input: ConnectionInput,
) -> Result<(settings::Settings, Resolved, IpAddr), ApiResponse> {
    state
        .cache
        .ratelimit(
            "dev.tomaxikz.serverimporter:remote",
            20,
            60,
            server.to_string(),
        )
        .await?;
    let settings = settings::load(state).await?;
    let conn = connection::resolve(state, server, user, input, None).await?;
    let address = connection::address(&conn.host, conn.port, settings.allow_private_hosts).await?;
    Ok((settings, conn, address))
}

#[utoipa::path(post, path = "/test", request_body = TestRequest, responses((status = OK, body = TestResponse)))]
pub(super) async fn test(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    server: GetServer,
    logger: GetServerActivityLogger,
    shared::Payload(request): shared::Payload<TestRequest>,
) -> ApiResponseResult {
    require(&permissions, &["importer.manage"])?;
    usable(&server)?;
    let (settings, conn, address) =
        prepare_probe(&state, server.uuid, user.uuid, request.connection).await?;
    let outcome = if settings.probe_location == "node" {
        let env =
            runner::connection_env("test", &conn, address, None, settings.allow_private_hosts);
        runner::test_outcome(&runner::run_operation(&state, &server, &settings, env).await?)
    } else {
        probe::test(&conn, address).await
    };
    logger
        .log(
            "server:importer.test",
            json!({
                "protocol": conn.protocol.as_str(),
                "host": conn.host,
                "port": conn.port,
                "ok": outcome.ok,
            }),
        )
        .await;
    ApiResponse::new_serialized(outcome)
        .with_header("cache-control", "no-store")
        .ok()
}

#[derive(Serialize, ToSchema)]
pub(super) struct BrowseResponse {
    path: String,
    items: Vec<BrowseItem>,
}

fn finish_items(mut items: Vec<BrowseItem>) -> Vec<BrowseItem> {
    items.sort_by_cached_key(|item| {
        (
            item.kind != "directory",
            item.name.to_lowercase(),
            item.name.clone(),
        )
    });
    items.truncate(MAX_SELECTED * 2);
    items
}

#[utoipa::path(post, path = "/browse", request_body = BrowseRequest, responses((status = OK, body = BrowseResponse)))]
pub(super) async fn browse(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    server: GetServer,
    shared::Payload(request): shared::Payload<BrowseRequest>,
) -> ApiResponseResult {
    require(&permissions, &["importer.manage"])?;
    usable(&server)?;
    let path = validation::normalize_path(&request.path).map_err(bad)?;
    let (settings, conn, address) =
        prepare_probe(&state, server.uuid, user.uuid, request.connection).await?;
    let (resolved, items) = if settings.probe_location == "node" {
        let env = runner::connection_env(
            "browse",
            &conn,
            address,
            Some(&path),
            settings.allow_private_hosts,
        );
        let result = runner::run_operation(&state, &server, &settings, env).await?;
        runner::browse_items(&result)?
    } else {
        (
            None,
            probe::browse(&conn, address, &path).await.map_err(bad)?,
        )
    };
    ApiResponse::new_serialized(BrowseResponse {
        path: resolved.unwrap_or(path),
        items: finish_items(items),
    })
    .with_header("cache-control", "no-store")
    .ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn node_listings_follow_the_same_order_as_panel_listings() {
        let output = json!({"ok": true, "path": "/", "items": [
            {"type": "file", "name": "a", "path": "/a"},
            {"type": "directory", "name": "World", "path": "/World"},
            {"type": "file", "name": "A", "path": "/A"},
            {"type": "file", "name": "outside", "path": "/../outside"}
        ]});
        let (_, items) = runner::browse_items(&output).ok().unwrap();
        let names: Vec<_> = finish_items(items)
            .into_iter()
            .map(|item| item.name)
            .collect();
        assert_eq!(names, ["World", "A", "a"]);
    }
}
