use crate::services::tether::{
    self, AuthorityView, ForwardInput, NodeBundle, NodeIdentityInput, TetherOverview,
};
use axum::extract::Path;
use serde::{Deserialize, Serialize};
use shared::{
    ApiError, GetState, State,
    models::{admin_activity::GetAdminActivityLogger, user::GetPermissionManager},
    response::{ApiResponse, ApiResponseResult},
};
use utoipa::ToSchema;
use utoipa_axum::{router::OpenApiRouter, routes};

#[derive(Serialize, ToSchema)]
struct EmptyResponse {}

#[utoipa::path(get, path = "/", responses(
    (status = OK, body = TetherOverview),
    (status = FORBIDDEN, body = ApiError),
))]
async fn get(state: GetState, permissions: GetPermissionManager) -> ApiResponseResult {
    permissions.has_admin_permission("databases-everywhere-nodes.read")?;
    ApiResponse::new_serialized(tether::overview(&state).await?).ok()
}

#[utoipa::path(post, path = "/authority", responses(
    (status = OK, body = AuthorityView),
    (status = CONFLICT, body = ApiError),
))]
async fn create_authority(
    state: GetState,
    permissions: GetPermissionManager,
    activity_logger: GetAdminActivityLogger,
) -> ApiResponseResult {
    permissions.has_admin_permission("databases-everywhere-nodes.update")?;
    let authority = tether::create_authority(&state).await?;
    activity_logger
        .log(
            "databases-everywhere:tether-authority-create",
            serde_json::json!({ "created": authority.created }),
        )
        .await;
    ApiResponse::new_serialized(authority).ok()
}

#[utoipa::path(patch, path = "/nodes/{node}", params(
    ("node" = uuid::Uuid, Path, description = "DBEV node UUID"),
), request_body = NodeIdentityInput, responses(
    (status = OK, body = inline(EmptyResponse)),
    (status = BAD_REQUEST, body = ApiError),
    (status = CONFLICT, body = ApiError),
))]
async fn update_node(
    state: GetState,
    permissions: GetPermissionManager,
    activity_logger: GetAdminActivityLogger,
    Path(node): Path<uuid::Uuid>,
    shared::Payload(input): shared::Payload<NodeIdentityInput>,
) -> ApiResponseResult {
    permissions.has_admin_permission("databases-everywhere-nodes.update")?;
    let log = serde_json::json!({
        "dbev_node_uuid": node,
        "node_id": input.node_id.trim(),
        "address": input.address.trim(),
        "bind": input.bind.trim(),
    });
    tether::update_node(&state, node, input).await?;
    activity_logger
        .log("databases-everywhere:tether-node-update", log)
        .await;
    ApiResponse::new_serialized(EmptyResponse {}).ok()
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
struct LinkInput {
    from: uuid::Uuid,
    to: uuid::Uuid,
}

#[utoipa::path(post, path = "/links", request_body = inline(LinkInput), responses(
    (status = OK, body = inline(EmptyResponse)),
    (status = BAD_REQUEST, body = ApiError),
    (status = CONFLICT, body = ApiError),
))]
async fn create_link(
    state: GetState,
    permissions: GetPermissionManager,
    activity_logger: GetAdminActivityLogger,
    shared::Payload(input): shared::Payload<LinkInput>,
) -> ApiResponseResult {
    permissions.has_admin_permission("databases-everywhere-nodes.update")?;
    tether::add_link(&state, input.from, input.to).await?;
    activity_logger
        .log(
            "databases-everywhere:tether-link-create",
            serde_json::json!({ "from": input.from, "to": input.to }),
        )
        .await;
    ApiResponse::new_serialized(EmptyResponse {}).ok()
}

#[utoipa::path(delete, path = "/links/{from}/{to}", params(
    ("from" = uuid::Uuid, Path, description = "Node that can reach the other"),
    ("to" = uuid::Uuid, Path, description = "Node that is reached"),
), responses(
    (status = OK, body = inline(EmptyResponse)),
    (status = NOT_FOUND, body = ApiError),
))]
async fn delete_link(
    state: GetState,
    permissions: GetPermissionManager,
    activity_logger: GetAdminActivityLogger,
    Path((from, to)): Path<(uuid::Uuid, uuid::Uuid)>,
) -> ApiResponseResult {
    permissions.has_admin_permission("databases-everywhere-nodes.update")?;
    tether::remove_link(&state, from, to).await?;
    activity_logger
        .log(
            "databases-everywhere:tether-link-delete",
            serde_json::json!({ "from": from, "to": to }),
        )
        .await;
    ApiResponse::new_serialized(EmptyResponse {}).ok()
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
struct ForwardsInput {
    forwards: Vec<ForwardInput>,
}

#[utoipa::path(put, path = "/links/{from}/{to}/forwards", params(
    ("from" = uuid::Uuid, Path, description = "Node that serves the forwards"),
    ("to" = uuid::Uuid, Path, description = "Node that holds the databases"),
), request_body = inline(ForwardsInput), responses(
    (status = OK, body = inline(EmptyResponse)),
    (status = BAD_REQUEST, body = ApiError),
    (status = CONFLICT, body = ApiError),
))]
async fn set_forwards(
    state: GetState,
    permissions: GetPermissionManager,
    activity_logger: GetAdminActivityLogger,
    Path((from, to)): Path<(uuid::Uuid, uuid::Uuid)>,
    shared::Payload(input): shared::Payload<ForwardsInput>,
) -> ApiResponseResult {
    permissions.has_admin_permission("databases-everywhere-nodes.update")?;
    let log = serde_json::json!({
        "from": from,
        "to": to,
        "forwards": input.forwards.iter().map(|forward| serde_json::json!({
            "protocol": forward.protocol,
            "bind_ip": forward.bind_ip,
            "port": forward.port,
            "public": forward.public,
        })).collect::<Vec<_>>(),
    });
    tether::set_forwards(&state, from, to, input.forwards).await?;
    activity_logger
        .log("databases-everywhere:tether-forwards-update", log)
        .await;
    ApiResponse::new_serialized(EmptyResponse {}).ok()
}

#[derive(Serialize, ToSchema)]
struct YamlResponse {
    yaml: String,
}

#[utoipa::path(get, path = "/nodes/{node}/yaml", params(
    ("node" = uuid::Uuid, Path, description = "DBEV node UUID"),
), responses(
    (status = OK, body = inline(YamlResponse)),
    (status = BAD_REQUEST, body = ApiError),
))]
async fn node_yaml(
    state: GetState,
    permissions: GetPermissionManager,
    Path(node): Path<uuid::Uuid>,
) -> ApiResponseResult {
    permissions.has_admin_permission("databases-everywhere-nodes.read")?;
    ApiResponse::new_serialized(YamlResponse {
        yaml: tether::node_yaml(&state, node).await?,
    })
    .ok()
}

#[utoipa::path(post, path = "/nodes/{node}/bundle", params(
    ("node" = uuid::Uuid, Path, description = "DBEV node UUID"),
), responses(
    (status = OK, body = NodeBundle),
    (status = BAD_REQUEST, body = ApiError),
    (status = CONFLICT, body = ApiError),
))]
async fn issue_bundle(
    state: GetState,
    permissions: GetPermissionManager,
    activity_logger: GetAdminActivityLogger,
    Path(node): Path<uuid::Uuid>,
) -> ApiResponseResult {
    permissions.has_admin_permission("databases-everywhere-nodes.update")?;
    let bundle = tether::issue_bundle(&state, node).await?;
    activity_logger
        .log(
            "databases-everywhere:tether-certificate-issue",
            serde_json::json!({ "dbev_node_uuid": node, "node_id": bundle.node_id }),
        )
        .await;
    ApiResponse::new_serialized(bundle)
        .with_header("cache-control", "no-store")
        .ok()
}

#[utoipa::path(post, path = "/nodes/{node}/applied", params(
    ("node" = uuid::Uuid, Path, description = "DBEV node UUID"),
), responses(
    (status = OK, body = inline(EmptyResponse)),
    (status = NOT_FOUND, body = ApiError),
))]
async fn mark_applied(
    state: GetState,
    permissions: GetPermissionManager,
    activity_logger: GetAdminActivityLogger,
    Path(node): Path<uuid::Uuid>,
) -> ApiResponseResult {
    permissions.has_admin_permission("databases-everywhere-nodes.update")?;
    tether::mark_applied(&state, node).await?;
    activity_logger
        .log(
            "databases-everywhere:tether-node-applied",
            serde_json::json!({ "dbev_node_uuid": node }),
        )
        .await;
    ApiResponse::new_serialized(EmptyResponse {}).ok()
}

pub fn router(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(get))
        .routes(routes!(create_authority))
        .routes(routes!(update_node))
        .routes(routes!(create_link))
        .routes(routes!(delete_link))
        .routes(routes!(set_forwards))
        .routes(routes!(node_yaml))
        .routes(routes!(issue_bundle))
        .routes(routes!(mark_applied))
        .with_state(state.clone())
}
