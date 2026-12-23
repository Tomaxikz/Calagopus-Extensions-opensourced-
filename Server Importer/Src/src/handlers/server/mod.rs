use crate::{
    models::jobs::{self, Job, JobRow},
    services::{connection::bad, validation},
};
use axum::{
    extract::{FromRequestParts, Path},
    http::{StatusCode, request::Parts},
};
use shared::{
    State,
    models::{server::Server, user::GetPermissionManager},
    response::ApiResponse,
};
use utoipa_axum::{router::OpenApiRouter, routes};
use uuid::Uuid;

mod guard;
mod imports;
mod overview;
mod profiles;
mod remote;

const IMPORT_PERMISSIONS: [&str; 6] = [
    "importer.import",
    "settings.install",
    "files.create",
    "files.delete",
    "control.start",
    "control.stop",
];

fn require(permissions: &GetPermissionManager, keys: &[&str]) -> Result<(), ApiResponse> {
    for key in keys {
        permissions.has_server_permission(key)?;
    }
    Ok(())
}

fn usable(server: &Server) -> Result<(), ApiResponse> {
    if server.suspended {
        return Err(
            ApiResponse::error("The server is suspended").with_status(StatusCode::FORBIDDEN)
        );
    }
    Ok(())
}

struct ItemId(Uuid);

impl<S: Send + Sync> FromRequestParts<S> for ItemId {
    type Rejection = ApiResponse;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let Path(values) = Path::<Vec<String>>::from_request_parts(parts, state)
            .await
            .map_err(|_| bad("invalid identifier"))?;
        values
            .get(1)
            .and_then(|value| value.parse().ok())
            .map(Self)
            .ok_or_else(|| bad("invalid identifier"))
    }
}

fn paths(source: &str, destination: &str) -> Result<(String, String), ApiResponse> {
    Ok((
        validation::normalize_path(source).map_err(bad)?,
        validation::normalize_path(destination).map_err(bad)?,
    ))
}

async fn job_details(state: &State, job: &JobRow) -> Result<Job, ApiResponse> {
    let latest = jobs::is_latest(state, job).await?;
    Ok(job.view(latest, true))
}

pub fn router(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(overview::overview))
        .routes(routes!(profiles::list_profiles, profiles::create_profile))
        .routes(routes!(profiles::update_profile, profiles::delete_profile))
        .routes(routes!(remote::test))
        .routes(routes!(remote::browse))
        .routes(routes!(imports::start_import))
        .routes(routes!(imports::list_jobs))
        .routes(routes!(imports::get_job))
        .routes(routes!(imports::retry_job))
        .routes(routes!(imports::cancel_job))
        .routes(routes!(imports::recover))
        .route_layer(axum::middleware::from_fn_with_state(
            state.clone(),
            guard::server_auth,
        ))
        .with_state(state.clone())
}
