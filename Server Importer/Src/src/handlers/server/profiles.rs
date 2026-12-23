use super::{ItemId, paths, require};
use crate::{
    models::{
        profiles::{self, Profile, ProfileWrite},
        types::ProfileRequest,
    },
    services::{
        connection::{self, bad, not_found},
        validation,
    },
};
use serde::Serialize;
use serde_json::json;
use shared::{
    GetState,
    models::{
        server::{GetServer, GetServerActivityLogger},
        user::{GetPermissionManager, GetUser},
    },
    response::{ApiResponse, ApiResponseResult},
};
use utoipa::ToSchema;
use uuid::Uuid;

fn profile_name(value: &str) -> Result<String, ApiResponse> {
    let value = value.trim();
    if value.is_empty() || value.chars().count() > 255 || validation::has_control(value) {
        return Err(bad("Profile name must be 1-255 characters"));
    }
    Ok(value.to_string())
}

#[derive(Serialize, ToSchema)]
pub(super) struct ProfilesResponse {
    profiles: Vec<Profile>,
}

#[utoipa::path(get, path = "/profiles", responses((status = OK, body = ProfilesResponse)))]
pub(super) async fn list_profiles(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    server: GetServer,
) -> ApiResponseResult {
    require(&permissions, &["importer.read"])?;
    let rows = profiles::list(&state, server.uuid, user.uuid).await?;
    ApiResponse::new_serialized(ProfilesResponse {
        profiles: rows.into_iter().map(Profile::from).collect(),
    })
    .with_header("cache-control", "no-store")
    .ok()
}

#[derive(Serialize, ToSchema)]
pub(super) struct ProfileResponse {
    profile: Profile,
}

#[utoipa::path(post, path = "/profiles", request_body = ProfileRequest, responses((status = OK, body = ProfileResponse)))]
pub(super) async fn create_profile(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    server: GetServer,
    logger: GetServerActivityLogger,
    shared::Payload(request): shared::Payload<ProfileRequest>,
) -> ApiResponseResult {
    require(&permissions, &["importer.manage"])?;
    save_profile(state, user, server, logger, request, None).await
}

#[utoipa::path(patch, path = "/profiles/{uuid}", params(("uuid" = uuid::Uuid, description = "The identifier")), request_body = ProfileRequest, responses((status = OK, body = ProfileResponse)))]
pub(super) async fn update_profile(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    server: GetServer,
    logger: GetServerActivityLogger,
    ItemId(id): ItemId,
    shared::Payload(request): shared::Payload<ProfileRequest>,
) -> ApiResponseResult {
    require(&permissions, &["importer.manage"])?;
    save_profile(state, user, server, logger, request, Some(id)).await
}

async fn save_profile(
    state: GetState,
    user: GetUser,
    server: GetServer,
    logger: GetServerActivityLogger,
    request: ProfileRequest,
    id: Option<Uuid>,
) -> ApiResponseResult {
    let name = profile_name(&request.name)?;
    let (source_path, destination_path) = paths(&request.source_path, &request.destination_path)?;
    if id.is_none()
        && profiles::count(&state, server.uuid, user.uuid).await? >= profiles::MAX_PROFILES
    {
        return Err(bad("The profile limit has been reached"));
    }

    let connection =
        connection::resolve(&state, server.uuid, user.uuid, request.connection, id).await?;
    let profile = ProfileWrite {
        name,
        connection,
        source_path,
        destination_path,
    };
    let row = profiles::save(&state, server.uuid, user.uuid, id, &profile)
        .await?
        .ok_or_else(|| not_found("profile not found"))?;

    let event = if id.is_some() {
        "server:importer.profile-update"
    } else {
        "server:importer.profile-create"
    };
    logger
        .log(
            event,
            json!({"profile": row.uuid, "name": profile.name, "host": profile.connection.host}),
        )
        .await;
    ApiResponse::new_serialized(ProfileResponse {
        profile: row.into(),
    })
    .ok()
}

#[utoipa::path(delete, path = "/profiles/{uuid}", params(("uuid" = uuid::Uuid, description = "The identifier")), responses((status = OK)))]
pub(super) async fn delete_profile(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    server: GetServer,
    logger: GetServerActivityLogger,
    ItemId(id): ItemId,
) -> ApiResponseResult {
    require(&permissions, &["importer.manage"])?;
    if !profiles::delete(&state, id, server.uuid, user.uuid).await? {
        return Err(not_found("profile not found"));
    }
    logger
        .log("server:importer.profile-delete", json!({"profile": id}))
        .await;
    ApiResponse::new_serialized(json!({})).ok()
}
