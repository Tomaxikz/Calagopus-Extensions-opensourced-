use crate::models::settings::{self, Settings};
use serde::{Deserialize, Serialize};
use shared::{
    GetState,
    models::user::GetPermissionManager,
    response::{ApiResponse, ApiResponseResult},
};
use utoipa::ToSchema;
use utoipa_axum::{router::OpenApiRouter, routes};

#[derive(Serialize, ToSchema)]
struct SettingsResponse {
    settings: Settings,
}

#[derive(Deserialize, ToSchema)]
struct SettingsRequest {
    settings: Settings,
}

#[utoipa::path(get, path = "/settings", responses((status = OK, body = SettingsResponse)))]
async fn get_settings(state: GetState, permissions: GetPermissionManager) -> ApiResponseResult {
    permissions.has_admin_permission("extensions.manage")?;
    ApiResponse::new_serialized(SettingsResponse {
        settings: settings::load(&state).await?,
    })
    .with_header("cache-control", "no-store")
    .ok()
}

#[utoipa::path(put, path = "/settings", request_body = SettingsRequest, responses((status = OK, body = SettingsResponse)))]
async fn put_settings(
    state: GetState,
    permissions: GetPermissionManager,
    shared::Payload(request): shared::Payload<SettingsRequest>,
) -> ApiResponseResult {
    permissions.has_admin_permission("extensions.manage")?;
    let settings = request.settings.clamp();
    settings::save(&state, &settings).await?;
    ApiResponse::new_serialized(SettingsResponse { settings }).ok()
}

#[derive(Serialize, ToSchema, sqlx::FromRow)]
struct Totals {
    jobs: i64,
    completed: i64,
    partial: i64,
    failed: i64,
    bytes_total: i64,
    bytes_30d: i64,
    bytes_today: i64,
}

#[derive(Serialize, ToSchema)]
struct Day {
    day: String,
    bytes: i64,
    imports: i64,
}

#[derive(Serialize, ToSchema, sqlx::FromRow)]
struct HostRow {
    host: String,
    imports: i64,
    completed: i64,
    bytes: i64,
    last: Option<chrono::NaiveDateTime>,
}

#[derive(Serialize, ToSchema, sqlx::FromRow)]
struct RecentRow {
    uuid: uuid::Uuid,
    server_uuid: uuid::Uuid,
    server_name: Option<String>,
    status: String,
    host: String,
    bytes: i64,
    completed: Option<chrono::NaiveDateTime>,
}

#[derive(Serialize, ToSchema)]
struct OverviewResponse {
    totals: Totals,
    daily: Vec<Day>,
    hosts: Vec<HostRow>,
    recent: Vec<RecentRow>,
}

async fn totals(state: &shared::State) -> anyhow::Result<Totals> {
    let now = chrono::Utc::now();
    Ok(sqlx::query_as(
        "SELECT COUNT(*) AS jobs,
                COUNT(*) FILTER (WHERE status = 'completed') AS completed,
                COUNT(*) FILTER (WHERE status = 'partial') AS partial,
                COUNT(*) FILTER (WHERE status = 'failed') AS failed,
                COALESCE(SUM(processed_bytes) FILTER (
                    WHERE status IN ('completed','partial')), 0)::BIGINT AS bytes_total,
                COALESCE(SUM(processed_bytes) FILTER (
                    WHERE status IN ('completed','partial') AND completed >= $1), 0)::BIGINT AS bytes_30d,
                COALESCE(SUM(processed_bytes) FILTER (
                    WHERE status IN ('completed','partial') AND completed >= $2), 0)::BIGINT AS bytes_today
         FROM server_importer_jobs",
    )
    .bind(now.naive_utc() - chrono::Duration::days(30))
    .bind(now.date_naive())
    .fetch_one(state.database.read())
    .await?)
}

async fn daily(state: &shared::State) -> anyhow::Result<Vec<Day>> {
    let today = chrono::Utc::now().date_naive();
    let rows = sqlx::query_as::<_, (chrono::NaiveDate, i64, i64)>(
        "SELECT completed::date, COALESCE(SUM(processed_bytes), 0)::BIGINT, COUNT(*)
         FROM server_importer_jobs
         WHERE status IN ('completed','partial') AND completed >= $1
         GROUP BY completed::date",
    )
    .bind(today - chrono::Duration::days(29))
    .fetch_all(state.database.read())
    .await?;
    let found: std::collections::HashMap<_, _> = rows
        .into_iter()
        .map(|(day, bytes, imports)| (day, (bytes, imports)))
        .collect();
    Ok((0..30)
        .map(|offset| {
            let day = today - chrono::Duration::days(29 - offset);
            let (bytes, imports) = found.get(&day).copied().unwrap_or((0, 0));
            Day {
                day: day.format("%Y-%m-%d").to_string(),
                bytes,
                imports,
            }
        })
        .collect())
}

async fn hosts(state: &shared::State) -> anyhow::Result<Vec<HostRow>> {
    Ok(sqlx::query_as(
        "SELECT host, COUNT(*) AS imports,
                COUNT(*) FILTER (WHERE status = 'completed') AS completed,
                COALESCE(SUM(processed_bytes) FILTER (WHERE status IN ('completed','partial')), 0)::BIGINT AS bytes,
                MAX(created) AS last
         FROM server_importer_jobs
         GROUP BY host ORDER BY imports DESC, last DESC LIMIT 8",
    )
    .fetch_all(state.database.read())
    .await?)
}

async fn recent(state: &shared::State) -> anyhow::Result<Vec<RecentRow>> {
    Ok(sqlx::query_as(
        "SELECT j.uuid, j.server_uuid, s.name AS server_name, j.status, j.host,
                j.processed_bytes AS bytes, j.completed
         FROM server_importer_jobs j LEFT JOIN servers s ON s.uuid = j.server_uuid
         ORDER BY j.created DESC LIMIT 10",
    )
    .fetch_all(state.database.read())
    .await?)
}

#[utoipa::path(get, path = "/overview", responses((status = OK, body = OverviewResponse)))]
async fn overview(state: GetState, permissions: GetPermissionManager) -> ApiResponseResult {
    permissions.has_admin_permission("extensions.manage")?;
    ApiResponse::new_serialized(OverviewResponse {
        totals: totals(&state).await?,
        daily: daily(&state).await?,
        hosts: hosts(&state).await?,
        recent: recent(&state).await?,
    })
    .with_header("cache-control", "no-store")
    .ok()
}

pub fn router(state: &shared::State) -> OpenApiRouter<shared::State> {
    OpenApiRouter::new()
        .routes(routes!(get_settings, put_settings))
        .routes(routes!(overview))
        .with_state(state.clone())
}
