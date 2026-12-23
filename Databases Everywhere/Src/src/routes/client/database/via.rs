use crate::{
    persistence::DatabaseRecord,
    services::tether::{ViaRoute, public_routes},
};
use axum::Extension;
use serde::Serialize;
use shared::{
    GetState, State,
    response::{ApiResponse, ApiResponseResult},
};
use utoipa::ToSchema;
use utoipa_axum::{router::OpenApiRouter, routes};

#[derive(Serialize, ToSchema)]
struct Response {
    routes: Vec<ViaRoute>,
}

/// Extra addresses that reach this database through another node's public Tether forward.
#[utoipa::path(get, path = "/", responses((status = OK, body = inline(Response))))]
async fn route(
    state: GetState,
    Extension(database): Extension<DatabaseRecord>,
) -> ApiResponseResult {
    let routes = public_routes(&state, database.dbev_node_uuid, database.protocol).await?;
    ApiResponse::new_serialized(Response { routes }).ok()
}

pub fn router(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(route))
        .with_state(state.clone())
}
