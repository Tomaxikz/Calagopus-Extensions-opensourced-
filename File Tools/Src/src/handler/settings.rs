use crate::model::settings::FileToolsSettings;
use serde::Serialize;
use shared::{
    GetState,
    response::{ApiResponse, ApiResponseResult},
};
use utoipa::ToSchema;

#[derive(Serialize, ToSchema)]
struct Response {
    settings: FileToolsSettings,
}

async fn read_settings(state: GetState) -> ApiResponseResult {
    let settings = state.settings.get().await?;
    let file_tools = settings.find_extension_settings::<FileToolsSettings>()?;
    ApiResponse::new_serialized(Response {
        settings: file_tools.clone(),
    })
    .with_header("cache-control", "no-store")
    .ok()
}

pub mod public_get {
    use super::*;

    #[utoipa::path(get, path = "/", responses((status = OK, body = inline(Response))))]
    pub async fn route(state: GetState) -> ApiResponseResult {
        read_settings(state).await
    }
}

pub mod admin_get {
    use super::*;
    use shared::models::user::GetPermissionManager;

    #[utoipa::path(get, path = "/", responses((status = OK, body = inline(Response))))]
    pub async fn route(state: GetState, permissions: GetPermissionManager) -> ApiResponseResult {
        permissions.has_admin_permission("settings.read")?;
        read_settings(state).await
    }
}

pub mod admin_put {
    use super::*;
    use axum::http::StatusCode;
    use shared::{
        ApiError,
        models::{admin_activity::GetAdminActivityLogger, user::GetPermissionManager},
    };

    #[utoipa::path(put, path = "/", request_body = FileToolsSettings, responses(
        (status = OK, body = inline(Response)),
        (status = BAD_REQUEST, body = ApiError),
        (status = FORBIDDEN, body = ApiError),
    ))]
    pub async fn route(
        state: GetState,
        permissions: GetPermissionManager,
        activity_logger: GetAdminActivityLogger,
        shared::Payload(data): shared::Payload<FileToolsSettings>,
    ) -> ApiResponseResult {
        permissions.has_admin_permission("settings.update")?;

        if let Err(errors) = shared::utils::validate_data(&data) {
            return ApiResponse::new_serialized(ApiError::new_strings_value(errors))
                .with_status(StatusCode::BAD_REQUEST)
                .ok();
        }

        let mut settings = state.settings.get_mut().await?;
        *settings.find_mut_extension_settings::<FileToolsSettings>()? = data.clone();
        settings.save().await?;

        activity_logger
            .log(
                "dev.tomaxikz.filetools:settings.update",
                serde_json::to_value(&data)?,
            )
            .await;

        ApiResponse::new_serialized(Response { settings: data }).ok()
    }
}
