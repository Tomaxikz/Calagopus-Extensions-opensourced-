use super::require;
use crate::{
    models::{
        jobs::{self, Job, JobRow},
        profiles, settings,
        types::MAX_SELECTED,
    },
    services::reconcile::{self, Mode},
};
use serde::Serialize;
use shared::{
    GetState,
    models::{
        server::GetServer,
        user::{GetPermissionManager, GetUser},
    },
    response::{ApiResponse, ApiResponseResult},
};
use utoipa::ToSchema;

#[derive(Serialize, ToSchema)]
pub(super) struct OverviewSettings {
    max_selected: usize,
    allow_private_hosts: bool,
}

#[derive(Serialize, ToSchema)]
pub(super) struct OverviewStatistics {
    profiles: i64,
    successful: i64,
    failed: i64,
    partial: i64,
    total: i64,
    bytes: i64,
}

#[derive(Serialize, ToSchema)]
pub(super) struct Overview {
    settings: OverviewSettings,
    statistics: OverviewStatistics,
    job: Option<Job>,
    active: bool,
}

#[utoipa::path(get, path = "/", responses((status = OK, body = Overview)))]
pub(super) async fn overview(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    server: GetServer,
) -> ApiResponseResult {
    require(&permissions, &["importer.read"])?;
    let settings = settings::load(&state).await?;
    reconcile::reconcile_server(&state, server.uuid, Mode::Periodic).await?;
    let latest = jobs::latest(&state, server.uuid).await?;
    let stats = jobs::statistics(&state, server.uuid).await?;
    let job = latest.as_ref().map(|job| job.view(true, true));
    ApiResponse::new_serialized(Overview {
        settings: OverviewSettings {
            max_selected: MAX_SELECTED,
            allow_private_hosts: settings.allow_private_hosts,
        },
        statistics: OverviewStatistics {
            profiles: profiles::count(&state, server.uuid, user.uuid).await?,
            successful: stats.successful,
            failed: stats.failed,
            partial: stats.partial,
            total: stats.total,
            bytes: stats.bytes,
        },
        active: latest.as_ref().is_some_and(JobRow::is_active),
        job,
    })
    .with_header("cache-control", "no-store")
    .ok()
}
