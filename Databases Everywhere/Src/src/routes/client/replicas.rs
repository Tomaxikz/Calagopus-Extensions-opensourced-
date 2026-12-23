use crate::services::replicas::{
    self, AddMemberOutcome, CandidateView, CreateProxyInput, ProxyView, ReplicaOverview,
};
use axum::extract::Path;
use serde::{Deserialize, Serialize};
use shared::{
    ApiError, GetState, State,
    models::{
        server::{GetServer, GetServerActivityLogger},
        user::GetPermissionManager,
    },
    response::{ApiResponse, ApiResponseResult},
};
use utoipa::ToSchema;
use utoipa_axum::{router::OpenApiRouter, routes};

fn include_password(permissions: &GetPermissionManager) -> bool {
    permissions
        .has_server_permission("databases-everywhere.credentials")
        .is_ok()
}

#[utoipa::path(get, path = "/replicas", responses(
    (status = OK, body = ReplicaOverview),
    (status = FORBIDDEN, body = ApiError),
))]
async fn list(
    state: GetState,
    permissions: GetPermissionManager,
    server: GetServer,
) -> ApiResponseResult {
    permissions.has_server_permission("databases-everywhere.replicas-read")?;
    let overview = replicas::overview(&state, server.uuid, include_password(&permissions)).await?;
    ApiResponse::new_serialized(overview).ok()
}

#[utoipa::path(post, path = "/replicas", request_body = CreateProxyInput, responses(
    (status = CREATED, body = ProxyView),
    (status = BAD_REQUEST, body = ApiError),
    (status = FORBIDDEN, body = ApiError),
    (status = CONFLICT, body = ApiError),
))]
async fn create(
    state: GetState,
    permissions: GetPermissionManager,
    server: GetServer,
    activity_logger: GetServerActivityLogger,
    shared::Payload(input): shared::Payload<CreateProxyInput>,
) -> ApiResponseResult {
    permissions.has_server_permission("databases-everywhere.replicas-create")?;
    let proxy = replicas::create_proxy(&state, server.uuid, input).await?;
    activity_logger
        .log(
            "server:databases-everywhere.replica-proxy-create",
            serde_json::json!({
                "uuid": proxy.uuid,
                "name": proxy.name,
                "engine": proxy.protocol,
                "node_uuid": proxy.dbev_node_uuid,
                "backend": proxy.backend,
            }),
        )
        .await;
    let view = replicas::single_proxy_view(&state, proxy, include_password(&permissions)).await?;
    Ok(ApiResponse::new_serialized(view).with_status(axum::http::StatusCode::CREATED))
}

#[utoipa::path(delete, path = "/replicas/{proxy}", params(
    ("proxy" = uuid::Uuid, Path, description = "Proxy UUID"),
), responses(
    (status = OK, body = serde_json::Value),
    (status = NOT_FOUND, body = ApiError),
))]
async fn delete(
    state: GetState,
    permissions: GetPermissionManager,
    server: GetServer,
    activity_logger: GetServerActivityLogger,
    Path((_server, proxy)): Path<(String, uuid::Uuid)>,
) -> ApiResponseResult {
    permissions.has_server_permission("databases-everywhere.replicas-delete")?;
    let proxy = replicas::delete_proxy(&state, server.uuid, proxy).await?;
    activity_logger
        .log(
            "server:databases-everywhere.replica-proxy-delete",
            serde_json::json!({ "uuid": proxy.uuid, "name": proxy.name, "engine": proxy.protocol }),
        )
        .await;
    ApiResponse::new_serialized(serde_json::json!({})).ok()
}

#[utoipa::path(post, path = "/replicas/{proxy}/rotate-password", params(
    ("proxy" = uuid::Uuid, Path, description = "Proxy UUID"),
), responses(
    (status = OK, body = ProxyView),
    (status = NOT_FOUND, body = ApiError),
))]
async fn rotate_password(
    state: GetState,
    permissions: GetPermissionManager,
    server: GetServer,
    activity_logger: GetServerActivityLogger,
    Path((_server, proxy)): Path<(String, uuid::Uuid)>,
) -> ApiResponseResult {
    permissions.has_server_permission("databases-everywhere.replicas-update")?;
    let proxy = replicas::rotate_password(&state, server.uuid, proxy).await?;
    activity_logger
        .log(
            "server:databases-everywhere.replica-proxy-rotate-password",
            serde_json::json!({ "uuid": proxy.uuid, "name": proxy.name }),
        )
        .await;
    let view = replicas::single_proxy_view(&state, proxy, include_password(&permissions)).await?;
    ApiResponse::new_serialized(view).ok()
}

#[utoipa::path(post, path = "/replicas/{proxy}/activate", params(
    ("proxy" = uuid::Uuid, Path, description = "Proxy UUID"),
), responses(
    (status = OK, body = ProxyView),
    (status = CONFLICT, body = ApiError),
))]
async fn activate(
    state: GetState,
    permissions: GetPermissionManager,
    server: GetServer,
    activity_logger: GetServerActivityLogger,
    Path((_server, proxy)): Path<(String, uuid::Uuid)>,
) -> ApiResponseResult {
    permissions.has_server_permission("databases-everywhere.replicas-update")?;
    let proxy = replicas::activate(&state, server.uuid, proxy).await?;
    activity_logger
        .log(
            "server:databases-everywhere.replica-proxy-activate",
            serde_json::json!({ "uuid": proxy.uuid, "name": proxy.name, "node_uuid": proxy.dbev_node_uuid }),
        )
        .await;
    let view = replicas::single_proxy_view(&state, proxy, include_password(&permissions)).await?;
    ApiResponse::new_serialized(view).ok()
}

#[derive(Serialize, ToSchema)]
struct CandidatesResponse {
    candidates: Vec<CandidateView>,
}

#[utoipa::path(get, path = "/replicas/{proxy}/candidates", params(
    ("proxy" = uuid::Uuid, Path, description = "Proxy UUID"),
), responses(
    (status = OK, body = inline(CandidatesResponse)),
    (status = NOT_FOUND, body = ApiError),
))]
async fn candidates(
    state: GetState,
    permissions: GetPermissionManager,
    server: GetServer,
    Path((_server, proxy)): Path<(String, uuid::Uuid)>,
) -> ApiResponseResult {
    permissions.has_server_permission("databases-everywhere.replicas-update")?;
    let candidates = replicas::candidates(&state, server.uuid, proxy).await?;
    ApiResponse::new_serialized(CandidatesResponse { candidates }).ok()
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
struct AddMemberInput {
    database: uuid::Uuid,
    #[serde(default)]
    wipe: bool,
}

#[utoipa::path(post, path = "/replicas/{proxy}/members", params(
    ("proxy" = uuid::Uuid, Path, description = "Proxy UUID"),
), request_body = inline(AddMemberInput), responses(
    (status = OK, body = AddMemberOutcome),
    (status = FORBIDDEN, body = ApiError),
    (status = NOT_FOUND, body = ApiError),
    (status = CONFLICT, body = ApiError),
))]
async fn add_member(
    state: GetState,
    permissions: GetPermissionManager,
    server: GetServer,
    activity_logger: GetServerActivityLogger,
    Path((_server, proxy)): Path<(String, uuid::Uuid)>,
    shared::Payload(input): shared::Payload<AddMemberInput>,
) -> ApiResponseResult {
    permissions.has_server_permission("databases-everywhere.replicas-update")?;
    let outcome =
        replicas::add_member(&state, server.uuid, proxy, input.database, input.wipe).await?;
    activity_logger
        .log(
            "server:databases-everywhere.replica-member-add",
            serde_json::json!({
                "proxy": proxy,
                "database": input.database,
                "role": outcome.role,
                "wiped": outcome.wiped,
            }),
        )
        .await;
    ApiResponse::new_serialized(outcome).ok()
}

#[utoipa::path(delete, path = "/replicas/{proxy}/members/{database}", params(
    ("proxy" = uuid::Uuid, Path, description = "Proxy UUID"),
    ("database" = uuid::Uuid, Path, description = "Member database UUID"),
), responses(
    (status = OK, body = serde_json::Value),
    (status = NOT_FOUND, body = ApiError),
    (status = CONFLICT, body = ApiError),
))]
async fn remove_member(
    state: GetState,
    permissions: GetPermissionManager,
    server: GetServer,
    activity_logger: GetServerActivityLogger,
    Path((_server, proxy, database)): Path<(String, uuid::Uuid, uuid::Uuid)>,
) -> ApiResponseResult {
    permissions.has_server_permission("databases-everywhere.replicas-update")?;
    replicas::remove_member(&state, server.uuid, proxy, database).await?;
    activity_logger
        .log(
            "server:databases-everywhere.replica-member-remove",
            serde_json::json!({ "proxy": proxy, "database": database }),
        )
        .await;
    ApiResponse::new_serialized(serde_json::json!({})).ok()
}

#[utoipa::path(post, path = "/replicas/{proxy}/members/{database}/primary", params(
    ("proxy" = uuid::Uuid, Path, description = "Proxy UUID"),
    ("database" = uuid::Uuid, Path, description = "Member database UUID"),
), responses(
    (status = OK, body = serde_json::Value),
    (status = NOT_FOUND, body = ApiError),
))]
async fn set_primary(
    state: GetState,
    permissions: GetPermissionManager,
    server: GetServer,
    activity_logger: GetServerActivityLogger,
    Path((_server, proxy, database)): Path<(String, uuid::Uuid, uuid::Uuid)>,
) -> ApiResponseResult {
    permissions.has_server_permission("databases-everywhere.replicas-update")?;
    replicas::set_primary(&state, server.uuid, proxy, database).await?;
    activity_logger
        .log(
            "server:databases-everywhere.replica-member-set-primary",
            serde_json::json!({ "proxy": proxy, "database": database }),
        )
        .await;
    ApiResponse::new_serialized(serde_json::json!({})).ok()
}

pub fn router(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(list))
        .routes(routes!(create))
        .routes(routes!(delete))
        .routes(routes!(rotate_password))
        .routes(routes!(activate))
        .routes(routes!(candidates))
        .routes(routes!(add_member))
        .routes(routes!(remove_member))
        .routes(routes!(set_primary))
        .with_state(state.clone())
}

#[derive(Serialize, ToSchema)]
struct AvailabilityResponse {
    enabled: bool,
}

/// Lets the frontend decide whether to show the Replicas page before a server is open.
#[utoipa::path(get, path = "/replicas/availability", responses(
    (status = OK, body = inline(AvailabilityResponse)),
))]
async fn availability(state: GetState) -> ApiResponseResult {
    let settings = crate::settings::ExtensionSettingsData::load(&state).await?;
    ApiResponse::new_serialized(AvailabilityResponse {
        enabled: settings.replicas_enabled,
    })
    .ok()
}

pub fn user_router(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(availability))
        .with_state(state.clone())
}
