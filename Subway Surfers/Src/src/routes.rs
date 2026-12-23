use crate::settings::OverlaySettings;
use shared::{
    GetState, State,
    models::user::GetPermissionManager,
    response::{ApiResponse, ApiResponseResult},
};

use utoipa_axum::{router::OpenApiRouter, routes};

#[utoipa::path(get, path = "/settings", operation_id = "get_route", responses(
    (status = OK, body = inline(OverlaySettings)),
))]
async fn get_settings(state: GetState) -> ApiResponseResult {
    let settings = state.settings.get().await?;
    let overlay = settings.find_extension_settings::<OverlaySettings>()?;
    ApiResponse::new_serialized(overlay).ok()
}

#[utoipa::path(put, path = "/settings", operation_id = "put_route", responses(
    (status = OK, body = inline(OverlaySettings)),
), request_body = inline(OverlaySettings))]
async fn update_settings(
    state: GetState,
    permissions: GetPermissionManager,
    shared::Payload(update): shared::Payload<OverlaySettings>,
) -> ApiResponseResult {
    permissions.has_admin_permission("extensions.manage")?;

    let mut settings = state.settings.get_mut().await?;
    let overlay = settings.find_mut_extension_settings::<OverlaySettings>()?;
    overlay.enabled = update.enabled;
    settings.save().await?;

    ApiResponse::new_serialized(update).ok()
}

pub fn client_router(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(get_settings))
        .with_state(state.clone())
}

pub fn admin_router(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(get_settings, update_settings))
        .with_state(state.clone())
}
