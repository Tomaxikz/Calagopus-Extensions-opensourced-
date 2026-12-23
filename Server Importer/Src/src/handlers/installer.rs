use crate::{
    models::{
        jobs::{self, JobRow},
        profiles, settings,
        types::{MAX_CHECKSUMS, MAX_ISSUES, MAX_RETRY_PATHS, Report},
    },
    services::{lifecycle, runner, validation, verify},
};
use axum::{
    extract::{DefaultBodyLimit, FromRequestParts, Path},
    http::{HeaderMap, StatusCode, header::AUTHORIZATION, request::Parts},
};
use serde::Deserialize;
use serde_json::json;
use shared::{
    GetState, State,
    models::server::Server,
    response::{ApiResponse, ApiResponseResult},
};
use utoipa::ToSchema;
use utoipa_axum::{
    router::{OpenApiRouter, UtoipaMethodRouterExt},
    routes,
};
use uuid::Uuid;

fn status(message: &str, code: StatusCode) -> ApiResponse {
    ApiResponse::error(message).with_status(code)
}

fn bearer(headers: &HeaderMap) -> Option<&str> {
    let token = headers
        .get(AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")?
        .trim();
    (token.len() == 64 && token.bytes().all(|byte| byte.is_ascii_alphanumeric())).then_some(token)
}

struct InstallerJob(JobRow);

impl FromRequestParts<State> for InstallerJob {
    type Rejection = ApiResponse;

    async fn from_request_parts(parts: &mut Parts, state: &State) -> Result<Self, Self::Rejection> {
        let token = bearer(&parts.headers)
            .ok_or_else(|| status("missing token", StatusCode::UNAUTHORIZED))?;
        let supplied = lifecycle::hash_token(token);
        let invalid = || status("invalid token", StatusCode::FORBIDDEN);
        let Path(id) = Path::<Uuid>::from_request_parts(parts, state)
            .await
            .map_err(|_| invalid())?;
        state
            .cache
            .ratelimit(
                "dev.tomaxikz.serverimporter:installer",
                600,
                60,
                id.to_string(),
            )
            .await?;

        let job = jobs::by_uuid_fresh(state, id).await?.ok_or_else(invalid)?;
        let stored = job.token_hash.as_deref().ok_or_else(invalid)?;
        if !constant_time_eq::constant_time_eq(stored.as_bytes(), supplied.as_bytes()) {
            return Err(invalid());
        }
        Ok(Self(job))
    }
}

#[utoipa::path(get, path = "/jobs/{job}", responses((status = OK)))]
async fn fetch(state: GetState, InstallerJob(job): InstallerJob) -> ApiResponseResult {
    let now = chrono::Utc::now().naive_utc();
    if job.fetched.is_some() || job.status != "pending" {
        return Err(status("job already fetched", StatusCode::CONFLICT));
    }
    if job.token_expires.is_some_and(|expires| expires < now) {
        jobs::expire(&state, &job).await?;
        return Err(status("token expired", StatusCode::FORBIDDEN));
    }
    let settings = settings::load(&state).await?;
    let disk_limit =
        match Server::by_identifier(&state.database, &job.server_uuid.to_string()).await? {
            Some(server) if server.disk > 0 => server.disk.saturating_mul(1_048_576),
            _ => 0,
        };
    let password = profiles::open(&state, job.password.as_deref()).await?;
    let ssh_key = profiles::open(&state, job.ssh_key.as_deref()).await?;
    let passphrase = profiles::open(&state, job.ssh_key_passphrase.as_deref()).await?;

    let claimed = sqlx::query(
        "UPDATE server_importer_jobs
         SET fetched = $2, status = 'installing', heartbeat = $2
         WHERE uuid = $1 AND fetched IS NULL AND status = 'pending'",
    )
    .bind(job.uuid)
    .bind(now)
    .execute(state.database.write())
    .await?
    .rows_affected();
    if claimed == 0 {
        return Err(status("job already fetched", StatusCode::CONFLICT));
    }

    ApiResponse::new_serialized(json!({
        "job": job.uuid,
        "protocol": job.protocol,
        "auth_method": job.auth_method,
        "host": job.host_address,
        "host_name": job.host,
        "port": job.port,
        "username": job.username,
        "password": password,
        "ssh_key": ssh_key,
        "ssh_key_passphrase": passphrase,
        "host_key_fingerprint": job.host_key_fingerprint,
        "source_path": job.source_path,
        "destination_path": job.destination_path,
        "selected_items": job.selected_items,
        "retry_paths": job.retry_paths,
        "wipe": job.wipe,
        "progress_mode": job.progress_mode,
        "symlink_mode": job.symlink_mode,
        "verification": job.verification,
        "allow_private_hosts": settings.allow_private_hosts,
        "disk_limit_bytes": disk_limit,
        "transfer_settings": runner::transfer_settings(&settings),
    }))
    .with_header("cache-control", "no-store")
    .ok()
}

#[derive(Deserialize, ToSchema)]
struct ProgressRequest {
    status: Option<String>,
    current_file: Option<String>,
    processed_files: Option<i64>,
    total_files: Option<i64>,
    processed_bytes: Option<i64>,
    total_bytes: Option<i64>,
}

fn ignored_callback() -> ApiResponseResult {
    ApiResponse::new_serialized(json!({"ok": false, "ignored": true})).ok()
}

fn counter(value: Option<i64>, minimum: i64) -> Result<Option<i64>, ApiResponse> {
    match value {
        Some(value) if !(minimum..=1_000_000_000_000_000).contains(&value) => {
            Err(status("invalid counter", StatusCode::BAD_REQUEST))
        }
        other => Ok(other),
    }
}

#[utoipa::path(post, path = "/jobs/{job}/progress", request_body = ProgressRequest, responses((status = OK)))]
async fn progress(
    state: GetState,
    InstallerJob(job): InstallerJob,
    shared::Payload(body): shared::Payload<ProgressRequest>,
) -> ApiResponseResult {
    if job.fetched.is_none() || job.panel_verifying || !job.is_active() {
        return ignored_callback();
    }
    let phase = match body.status.as_deref() {
        Some(phase @ ("installing" | "scanning" | "transferring" | "verifying")) => Some(phase),
        Some(_) => return Err(status("invalid status", StatusCode::BAD_REQUEST)),
        None => None,
    };
    let current = body
        .current_file
        .as_deref()
        .map(|file| validation::clean_text(file, 2048));
    let updated = sqlx::query(
        "UPDATE server_importer_jobs
         SET status = COALESCE($2, status), current_file = NULLIF(COALESCE($3, current_file), ''),
             processed_files = COALESCE($4, processed_files), total_files = COALESCE($5, total_files),
             processed_bytes = COALESCE($6, processed_bytes), total_bytes = COALESCE($7, total_bytes),
             heartbeat = $8
         WHERE uuid = $1 AND NOT panel_verifying
           AND status IN ('installing','scanning','transferring','verifying')",
    )
    .bind(job.uuid)
    .bind(phase)
    .bind(current)
    .bind(counter(body.processed_files, 0)?)
    .bind(counter(body.total_files, -1)?)
    .bind(counter(body.processed_bytes, 0)?)
    .bind(counter(body.total_bytes, -1)?)
    .bind(chrono::Utc::now().naive_utc())
    .execute(state.database.write())
    .await?
    .rows_affected();
    if updated == 0 {
        return ignored_callback();
    }
    ApiResponse::new_serialized(json!({"ok": true})).ok()
}

#[derive(Deserialize, ToSchema)]
struct CompleteRequest {
    successful: bool,
    error: Option<String>,
    report: Option<Report>,
}

fn validate_report(report: &mut Report) -> Result<(), ApiResponse> {
    let invalid = |message: &str| status(message, StatusCode::BAD_REQUEST);
    if report.issues.len() > MAX_ISSUES {
        return Err(invalid("too many issues"));
    }
    if report.retry_paths.len() > MAX_RETRY_PATHS {
        return Err(invalid("too many retry paths"));
    }
    if report.checksums.len() > MAX_CHECKSUMS {
        return Err(invalid("too many checksums"));
    }
    for checksum in &mut report.checksums {
        if checksum.path.len() > 1024
            || checksum.path.is_empty()
            || validation::has_control(&checksum.path)
            || checksum.md5.len() != 32
            || !checksum.md5.bytes().all(|byte| byte.is_ascii_hexdigit())
        {
            return Err(invalid("invalid checksum entry"));
        }
        checksum.md5.make_ascii_lowercase();
        checksum.source = validation::clean_text(&checksum.source, 2048);
    }
    if report.total_files < 0
        || report.verified_files < 0
        || report.failed_count < 0
        || report.skipped_count < 0
        || report.verified_files > report.total_files
    {
        return Err(invalid("invalid report counters"));
    }
    report.verification = validation::clean_text(&report.verification, 32);
    for issue in &mut report.issues {
        issue.path = validation::clean_text(&issue.path, 2048);
        issue.reason = validation::clean_text(&issue.reason, 1024);
    }
    for path in &mut report.retry_paths {
        *path = validation::normalize_path(path).map_err(|_| invalid("invalid retry path"))?;
    }
    report.verified = report.verified
        && report.verified_files == report.total_files
        && report.failed_count == 0
        && report.skipped_count == 0
        && !report.source_changed
        && !report.truncated
        && report.issues.is_empty()
        && report.retry_paths.is_empty();
    Ok(())
}

#[utoipa::path(post, path = "/jobs/{job}/complete", request_body = CompleteRequest, responses((status = OK)))]
async fn complete(
    state: GetState,
    InstallerJob(job): InstallerJob,
    shared::Payload(mut body): shared::Payload<CompleteRequest>,
) -> ApiResponseResult {
    // The shell can report a package installation failure before Python fetches the job.
    if job.panel_verifying || !job.is_active() || (job.fetched.is_none() && body.successful) {
        return ignored_callback();
    }

    if let Some(report) = &mut body.report {
        validate_report(report)?;
        report.verified &= body.successful;
    }

    if job.verification == "checksum"
        && let Some(report) = body.report.take_if(|report| !report.checksums.is_empty())
    {
        if !verify::begin(&state, job, report, body.error).await? {
            return ignored_callback();
        }

        return ApiResponse::new_serialized(json!({"ok": true, "status": "verifying"})).ok();
    }

    match lifecycle::finalize(
        &state,
        &job,
        body.successful,
        body.error.as_deref(),
        body.report.as_ref(),
    )
    .await?
    {
        Some(status) => ApiResponse::new_serialized(json!({"ok": true, "status": status})).ok(),
        None => ignored_callback(),
    }
}

pub fn router(state: &State) -> OpenApiRouter<State> {
    OpenApiRouter::new()
        .routes(routes!(fetch))
        .routes(routes!(progress))
        // A report can contain 20,000 pairs of source and destination paths.
        .routes(routes!(complete).layer(DefaultBodyLimit::max(64 * 1024 * 1024)))
        .with_state(state.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn report(verified: bool, verified_files: i64) -> Report {
        Report {
            verified,
            total_files: 5,
            verified_files,
            ..Report::default()
        }
    }

    #[test]
    fn inconsistent_reports_cannot_start_the_server() {
        let mut partial = report(true, 4);
        assert!(validate_report(&mut partial).is_ok());
        assert!(!partial.verified);

        let mut changed = report(true, 5);
        changed.source_changed = true;
        assert!(validate_report(&mut changed).is_ok());
        assert!(!changed.verified);
    }

    #[test]
    fn bearer_requires_exact_token_shape() {
        let mut headers = HeaderMap::new();
        headers.insert(
            AUTHORIZATION,
            format!("Bearer {}", "a".repeat(64)).parse().unwrap(),
        );
        assert!(bearer(&headers).is_some());
        headers.insert(AUTHORIZATION, "Bearer short".parse().unwrap());
        assert!(bearer(&headers).is_none());
    }
}
