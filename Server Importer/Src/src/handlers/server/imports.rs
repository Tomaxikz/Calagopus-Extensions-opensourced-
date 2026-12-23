use super::{IMPORT_PERMISSIONS, ItemId, job_details, paths, require, usable};
use crate::{
    models::{
        jobs::{self, Job, JobRow, NewJob},
        profiles, settings,
        types::{ImportRequest, MAX_SELECTED, PageQuery, Protocol},
    },
    services::{
        connection::{self, bad, not_found},
        lifecycle,
        reconcile::{self, Mode},
        validation,
    },
};
use axum::{extract::Query, http::StatusCode};
use serde::Serialize;
use serde_json::json;
use shared::{
    GetState, State,
    models::{
        server::{GetServer, GetServerActivityLogger, Server},
        user::{GetPermissionManager, GetUser},
    },
    response::{ApiResponse, ApiResponseResult},
};
use std::collections::BTreeSet;
use utoipa::ToSchema;
use uuid::Uuid;

fn selection(
    items: Option<Vec<String>>,
    source: &str,
) -> Result<Option<serde_json::Value>, ApiResponse> {
    let Some(items) = items.filter(|items| !items.is_empty()) else {
        return Ok(None);
    };
    if items.len() > MAX_SELECTED {
        return Err(bad(format!("At most {MAX_SELECTED} items can be selected")));
    }
    let mut selected = BTreeSet::new();
    for item in items {
        let item = validation::normalize_path(&item).map_err(bad)?;
        if item == "/" || !validation::inside(source, &item) {
            return Err(bad("Selected items must be inside the source path"));
        }
        selected.insert(item);
    }
    let roots: Vec<_> = selected
        .iter()
        .filter(|item| {
            !item
                .match_indices('/')
                .any(|(i, _)| selected.contains(&item[..i]))
        })
        .collect();
    Ok(Some(json!(roots)))
}

#[derive(Serialize, ToSchema)]
pub(super) struct JobResponse {
    job: Job,
}

#[utoipa::path(post, path = "/import", request_body = ImportRequest, responses((status = ACCEPTED, body = JobResponse)))]
pub(super) async fn start_import(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    server: GetServer,
    logger: GetServerActivityLogger,
    shared::Payload(request): shared::Payload<ImportRequest>,
) -> ApiResponseResult {
    require(&permissions, &IMPORT_PERMISSIONS)?;
    usable(&server)?;
    state
        .cache
        .ratelimit(
            "dev.tomaxikz.serverimporter:start",
            5,
            60,
            server.uuid.to_string(),
        )
        .await?;
    let settings = settings::load(&state).await?;
    let (source, destination) = paths(&request.source_path, &request.destination_path)?;
    let selected = selection(request.selected_items, &source)?;
    let conn =
        connection::resolve(&state, server.uuid, user.uuid, request.connection, None).await?;
    if conn.protocol == Protocol::Ftp
        && (request.wipe
            || request.symlink_mode != crate::models::types::SymlinkMode::Skip
            || request.verification != crate::models::types::Verification::Size)
    {
        return Err(bad(
            "FTP imports require skipped symlinks, size verification and no wipe",
        ));
    }
    if request.wipe && destination != "/" {
        return Err(bad("Wiping requires the destination to be the server root"));
    }
    let address = connection::address(&conn.host, conn.port, settings.allow_private_hosts).await?;
    let job = NewJob {
        server_uuid: server.uuid,
        user_uuid: user.uuid,
        protocol: conn.protocol.as_str().into(),
        auth_method: conn.auth.as_str().into(),
        host: conn.host,
        host_address: address.to_string(),
        port: i32::from(conn.port),
        username: conn.username,
        password: profiles::seal(&state, conn.password.as_deref()).await?,
        ssh_key: profiles::seal(&state, conn.ssh_key.as_deref()).await?,
        ssh_key_passphrase: profiles::seal(&state, conn.passphrase.as_deref()).await?,
        host_key_fingerprint: conn.fingerprint,
        source_path: source,
        destination_path: destination,
        selected_items: selected,
        retry_paths: None,
        wipe: request.wipe,
        start_after: request.start_after,
        progress_mode: request.progress_mode.as_str().into(),
        symlink_mode: request.symlink_mode.as_str().into(),
        verification: request.verification.as_str().into(),
    };
    let row = lifecycle::launch(&state, &server, &settings, job).await?;
    logger
        .log(
            "server:importer.import",
            json!({
                "job": row.uuid,
                "protocol": row.protocol,
                "host": row.host,
                "port": row.port,
                "source_path": row.source_path,
                "destination_path": row.destination_path,
                "wipe": row.wipe,
                "start_after": row.start_after,
            }),
        )
        .await;
    ApiResponse::new_serialized(JobResponse {
        job: job_details(&state, &row).await?,
    })
    .with_status(StatusCode::ACCEPTED)
    .ok()
}

#[derive(Serialize, ToSchema)]
pub(super) struct JobsResponse {
    jobs: Vec<Job>,
    total: i64,
}

#[utoipa::path(get, path = "/jobs", params(("page" = Option<i64>, Query)), responses((status = OK, body = JobsResponse)))]
pub(super) async fn list_jobs(
    state: GetState,
    permissions: GetPermissionManager,
    server: GetServer,
    Query(query): Query<PageQuery>,
) -> ApiResponseResult {
    require(&permissions, &["importer.read"])?;
    let (rows, total) = jobs::list(&state, server.uuid, query.page.unwrap_or(1)).await?;
    let latest = jobs::latest(&state, server.uuid).await?.map(|job| job.uuid);
    ApiResponse::new_serialized(JobsResponse {
        jobs: rows
            .iter()
            .map(|row| row.view(Some(row.uuid) == latest, false))
            .collect(),
        total,
    })
    .with_header("cache-control", "no-store")
    .ok()
}

pub(super) async fn find(state: &State, server: &Server, id: Uuid) -> Result<JobRow, ApiResponse> {
    jobs::by_server_uuid(state, server.uuid, id)
        .await?
        .ok_or_else(|| not_found("job not found"))
}

#[utoipa::path(get, path = "/jobs/{uuid}", params(("uuid" = uuid::Uuid, description = "The identifier")), responses((status = OK, body = JobResponse)))]
pub(super) async fn get_job(
    state: GetState,
    permissions: GetPermissionManager,
    server: GetServer,
    ItemId(id): ItemId,
) -> ApiResponseResult {
    require(&permissions, &["importer.read"])?;
    let job = find(&state, &server, id).await?;
    let job = reconcile::reconcile(&state, job, Mode::Periodic).await?;
    ApiResponse::new_serialized(JobResponse {
        job: job_details(&state, &job).await?,
    })
    .with_header("cache-control", "no-store")
    .ok()
}

#[utoipa::path(post, path = "/jobs/{uuid}/retry", params(("uuid" = uuid::Uuid, description = "The identifier")), responses((status = ACCEPTED, body = JobResponse)))]
pub(super) async fn retry_job(
    state: GetState,
    permissions: GetPermissionManager,
    user: GetUser,
    server: GetServer,
    logger: GetServerActivityLogger,
    ItemId(id): ItemId,
) -> ApiResponseResult {
    require(&permissions, &IMPORT_PERMISSIONS)?;
    usable(&server)?;
    let old = find(&state, &server, id).await?;
    let old = reconcile::reconcile(&state, old, Mode::Periodic).await?;
    let latest = jobs::is_latest(&state, &old).await?;
    let retry_paths = old
        .retry_paths(latest)
        .ok_or_else(|| bad("This import cannot be retried"))?
        .clone();
    let settings = settings::load(&state).await?;
    let address = connection::address(
        &old.host,
        u16::try_from(old.port).map_err(|_| bad("invalid port"))?,
        settings.allow_private_hosts,
    )
    .await?;
    let job = NewJob {
        server_uuid: server.uuid,
        user_uuid: user.uuid,
        protocol: old.protocol,
        auth_method: old.auth_method,
        host: old.host,
        host_address: address.to_string(),
        port: old.port,
        username: old.username,
        password: old.password,
        ssh_key: old.ssh_key,
        ssh_key_passphrase: old.ssh_key_passphrase,
        host_key_fingerprint: old.host_key_fingerprint,
        source_path: old.source_path,
        destination_path: old.destination_path,
        selected_items: old.selected_items,
        retry_paths: Some(retry_paths),
        wipe: false,
        start_after: old.start_after,
        progress_mode: old.progress_mode,
        symlink_mode: old.symlink_mode,
        verification: old.verification,
    };
    let row = lifecycle::launch(&state, &server, &settings, job).await?;
    logger
        .log(
            "server:importer.retry",
            json!({"job": row.uuid, "previous_job": old.uuid}),
        )
        .await;
    ApiResponse::new_serialized(JobResponse {
        job: job_details(&state, &row).await?,
    })
    .with_status(StatusCode::ACCEPTED)
    .ok()
}

#[utoipa::path(post, path = "/jobs/{uuid}/cancel", params(("uuid" = uuid::Uuid, description = "The identifier")), responses((status = OK, body = JobResponse)))]
pub(super) async fn cancel_job(
    state: GetState,
    permissions: GetPermissionManager,
    server: GetServer,
    logger: GetServerActivityLogger,
    ItemId(id): ItemId,
) -> ApiResponseResult {
    require(&permissions, &IMPORT_PERMISSIONS)?;
    let job = find(&state, &server, id).await?;
    let job = lifecycle::cancel(&state, &server, &job).await?;
    logger
        .log("server:importer.cancel", json!({"job": job.uuid}))
        .await;
    ApiResponse::new_serialized(JobResponse {
        job: job_details(&state, &job).await?,
    })
    .ok()
}

#[derive(Serialize, ToSchema)]
pub(super) struct RecoverResponse {
    job: Option<Job>,
}

#[utoipa::path(post, path = "/recover", responses((status = OK, body = RecoverResponse)))]
pub(super) async fn recover(
    state: GetState,
    permissions: GetPermissionManager,
    server: GetServer,
    logger: GetServerActivityLogger,
) -> ApiResponseResult {
    require(&permissions, &IMPORT_PERMISSIONS)?;
    let job = lifecycle::recover(&state, &server).await?;
    logger.log("server:importer.recover", json!({})).await;
    let job = match &job {
        Some(job) => Some(job_details(&state, job).await?),
        None => None,
    };
    ApiResponse::new_serialized(RecoverResponse { job }).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selections_keep_only_unique_roots_in_sorted_order() {
        let paths = ["/src/z/file", "/src/a/b", "/src/abc", "/src/a", "/src/./a"];
        let items = paths.map(str::to_owned).to_vec();
        let roots = selection(Some(items), "/src").ok().flatten();
        assert_eq!(roots, Some(json!(["/src/a", "/src/abc", "/src/z/file"])));
        assert!(selection(Some(vec!["/other".into()]), "/src").is_err());
    }
}
