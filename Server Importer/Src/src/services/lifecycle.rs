use crate::{
    models::{
        jobs::{self, JobRow, NewJob},
        settings::{self, Settings},
        types::Report,
    },
    services::{
        connection::bad,
        reconcile::{self, Mode},
        runner, validation,
    },
};
use axum::http::StatusCode;
use rand::distr::SampleString;
use sha2::{Digest, Sha256};
use shared::{
    State,
    models::{
        ByUuid,
        server::{Server, ServerInstallOptions, ServerStatus},
    },
    response::ApiResponse,
};

pub fn hash_token(token: &str) -> String {
    hex::encode(Sha256::digest(token.as_bytes()))
}

fn new_token() -> String {
    rand::distr::Alphanumeric.sample_string(&mut rand::rng(), 64)
}

fn conflict(message: &str) -> ApiResponse {
    ApiResponse::error(message).with_status(StatusCode::CONFLICT)
}

pub async fn launch(
    state: &State,
    server: &Server,
    settings: &Settings,
    job: NewJob,
) -> Result<JobRow, ApiResponse> {
    let panel_url = settings::panel_url(state, settings)
        .await
        .map_err(|error| bad(error.to_string()))?;
    let _guard = state
        .cache
        .lock(
            format!("dev.tomaxikz.serverimporter:start:{}", server.uuid),
            Some(120),
            Some(5000),
        )
        .await?;
    if let Some(active) = reconcile::reconcile_server(state, server.uuid, Mode::Periodic).await?
        && active.is_active()
    {
        return Err(conflict("An import is already running for this server"));
    }
    if server.fetch_status(&state.database).await?.is_some() {
        return Err(conflict("The server is busy and cannot start an import"));
    }
    runner::stop_server(state, server).await.map_err(|error| {
        tracing::warn!(server = %server.uuid, %error, "Server Importer could not stop the server");
        ApiResponse::error(format!(
            "The server could not be stopped before importing: {error}"
        ))
        .with_status(StatusCode::BAD_GATEWAY)
    })?;

    let token = new_token();
    let token_expires =
        chrono::Utc::now().naive_utc() + chrono::Duration::minutes(settings.token_ttl_minutes);
    let row = jobs::insert(state, &job, &hash_token(&token), token_expires).await?;

    let script = runner::install_script(settings, &panel_url, row.uuid, &token);
    if let Err(error) = server
        .install_with_options(
            state,
            ServerInstallOptions {
                truncate_directory: false,
                installation_script: Some(script),
                start_on_completion: false,
            },
        )
        .await
    {
        jobs::fail(state, row.uuid, "The installation could not be started").await?;
        return Err(error.into());
    }
    Ok(jobs::by_uuid_fresh(state, row.uuid).await?.unwrap_or(row))
}

async fn release_server(state: &State, server: &Server) -> anyhow::Result<()> {
    if Server::try_set_status_by_uuid(
        state.database.write(),
        server.uuid,
        Some(ServerStatus::Installing),
        None,
    )
    .await?
    {
        Server::invalidate_cached(&state.database, server.uuid).await;
    }
    Ok(())
}

pub async fn cancel(state: &State, server: &Server, job: &JobRow) -> Result<JobRow, ApiResponse> {
    if !job.is_active() {
        return Err(conflict("There is no running import to cancel"));
    }
    if !job.panel_verifying && !runner::abort_install(state, server).await? {
        release_server(state, server).await?;
    }
    if !jobs::fail(state, job.uuid, "Cancelled by user").await? {
        return Err(conflict("There is no running import to cancel"));
    }
    Ok(jobs::by_uuid_fresh(state, job.uuid)
        .await?
        .unwrap_or_else(|| job.clone()))
}

pub async fn recover(state: &State, server: &Server) -> Result<Option<JobRow>, ApiResponse> {
    reconcile::reconcile_server(state, server.uuid, Mode::Force).await?;
    let latest = jobs::latest(state, server.uuid).await?;
    if let Some(job) = &latest
        && job.status == "failed"
        && job.error.as_deref() == Some(reconcile::STALL_ERROR)
        && server.fetch_status(&state.database).await? == Some(ServerStatus::Installing)
        && !runner::abort_install(state, server).await?
    {
        release_server(state, server).await?;
    }
    Ok(latest)
}

fn outcome(successful: bool, report: Option<&Report>) -> &'static str {
    match report {
        Some(report) if successful && report.verified => "completed",
        Some(report) if report.verified_files > 0 => "partial",
        _ => "failed",
    }
}

pub async fn finalize(
    state: &State,
    job: &JobRow,
    successful: bool,
    error: Option<&str>,
    report: Option<&Report>,
) -> anyhow::Result<Option<&'static str>> {
    let result = outcome(successful, report);
    let error = match (error, result) {
        (_, "completed") => None,
        (Some(error), _) if !error.trim().is_empty() => Some(validation::clean_text(error, 2000)),
        (_, "partial") => Some("The import finished with issues".to_string()),
        _ => Some("The import failed".to_string()),
    };

    let keep_credentials = result != "completed"
        && report.is_some_and(|report| !report.truncated && !report.retry_paths.is_empty());
    let report_value = report.map(serde_json::to_value).transpose()?;

    let updated = sqlx::query(
        "UPDATE server_importer_jobs
         SET status = $2::varchar, error = $3, report = $4, completed = $5, heartbeat = $5,
             panel_verifying = FALSE, current_file = NULL, token_hash = NULL, token_expires = NULL,
             total_files = COALESCE($6, total_files), processed_files = COALESCE($7, processed_files),
             processed_bytes = CASE WHEN $2::varchar = 'completed' AND total_bytes >= 0
                                    THEN total_bytes ELSE processed_bytes END,
             password = CASE WHEN $8 THEN password END, ssh_key = CASE WHEN $8 THEN ssh_key END,
             ssh_key_passphrase = CASE WHEN $8 THEN ssh_key_passphrase END
         WHERE uuid = $1 AND panel_verifying = $9 AND fetched IS NOT DISTINCT FROM $10
           AND status IN ('pending','installing','scanning','transferring','verifying')",
    )
    .bind(job.uuid)
    .bind(result)
    .bind(error)
    .bind(report_value)
    .bind(chrono::Utc::now().naive_utc())
    .bind(report.map(|report| report.total_files))
    .bind(report.map(|report| report.verified_files))
    .bind(keep_credentials)
    .bind(job.panel_verifying)
    .bind(job.fetched)
    .execute(state.database.write())
    .await?
    .rows_affected();
    if updated == 0 {
        return Ok(None);
    }

    if result == "completed" && job.start_after {
        tokio::spawn(start_when_ready(state.clone(), job.server_uuid));
    }

    Ok(Some(result))
}

async fn start_when_ready(state: State, server: uuid::Uuid) {
    for _ in 0..180 {
        tokio::time::sleep(std::time::Duration::from_secs(5)).await;
        let Ok(Some(current)) = Server::by_identifier(&state.database, &server.to_string()).await
        else {
            return;
        };
        if current.status == Some(ServerStatus::Installing) {
            continue;
        }

        if current.status.is_none()
            && let Err(error) = runner::start_server(&state, &current).await
        {
            tracing::warn!(%server, %error, "Server Importer could not start the server");
        }
        return;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn outcome_requires_both_success_and_verification() {
        let mut report = Report {
            verified: true,
            total_files: 5,
            verified_files: 5,
            ..Report::default()
        };
        assert_eq!(outcome(true, Some(&report)), "completed");
        assert_eq!(outcome(false, Some(&report)), "partial");

        report.verified = false;
        report.verified_files = 3;
        assert_eq!(outcome(true, Some(&report)), "partial");
        assert_eq!(outcome(false, Some(&report)), "partial");

        report.verified_files = 0;
        assert_eq!(outcome(false, Some(&report)), "failed");
        assert_eq!(outcome(false, None), "failed");
    }
}
