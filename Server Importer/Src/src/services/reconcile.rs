use crate::models::{
    jobs::{self, JobRow},
    settings,
};
use shared::{
    State,
    models::server::{Server, ServerStatus},
};
use std::time::Duration;
use uuid::Uuid;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Periodic,
    Event,
    Force,
}

pub const STALL_ERROR: &str = "The installer stopped reporting progress";
const EXIT_ERROR: &str = "The install container exited before reporting a result";

pub async fn reconcile(state: &State, job: JobRow, mode: Mode) -> anyhow::Result<JobRow> {
    if !job.is_active() {
        return Ok(job);
    }
    let settings = settings::load(state).await?;
    let now = chrono::Utc::now().naive_utc();

    if job.status == "pending"
        && job.fetched.is_none()
        && job.token_expires.is_some_and(|expires| expires < now)
    {
        jobs::expire(state, &job).await?;
        return reload(state, job).await;
    }

    if let Some(fetched) = job.fetched {
        let last = job.heartbeat.unwrap_or(fetched);
        if now - last > chrono::Duration::minutes(settings.stall_timeout_minutes) {
            jobs::fail_if_unchanged(state, &job, STALL_ERROR).await?;
            return reload(state, job).await;
        }
    }

    if job.panel_verifying {
        return Ok(job);
    }

    let should_check_server = match mode {
        Mode::Force => true,
        Mode::Event => now - job.created > chrono::Duration::seconds(10),
        Mode::Periodic => {
            job.fetched
                .is_some_and(|fetched| now - fetched > chrono::Duration::seconds(30))
                || now - job.created > chrono::Duration::seconds(60)
        }
    };
    if !should_check_server {
        return Ok(job);
    }

    let installing = Server::by_identifier(&state.database, &job.server_uuid.to_string())
        .await?
        .is_some_and(|server| server.status == Some(ServerStatus::Installing));
    if installing {
        return Ok(job);
    }

    let error = if job.fetched.is_none() {
        never_fetched_error(state, &settings).await
    } else {
        EXIT_ERROR.to_string()
    };
    jobs::fail_if_unchanged(state, &job, &error).await?;
    reload(state, job).await
}

async fn never_fetched_error(state: &State, settings: &settings::Settings) -> String {
    let hint = "Check that the node's containers can connect to that address, or set a Panel URL override in the importer's admin settings";
    match settings::panel_url(state, settings).await {
        Ok(url) => {
            format!("The import container exited without contacting the panel at {url}. {hint}")
        }
        Err(_) => format!("The import container exited without contacting the panel. {hint}"),
    }
}

async fn reload(state: &State, job: JobRow) -> anyhow::Result<JobRow> {
    Ok(jobs::by_uuid_fresh(state, job.uuid).await?.unwrap_or(job))
}

pub async fn reconcile_server(
    state: &State,
    server: Uuid,
    mode: Mode,
) -> anyhow::Result<Option<JobRow>> {
    match jobs::active(state, server).await? {
        Some(job) => Ok(Some(reconcile(state, job, mode).await?)),
        None => Ok(None),
    }
}

pub fn on_install_completed(state: State, server: Uuid) {
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(5)).await;
        if let Err(error) = reconcile_server(&state, server, Mode::Event).await {
            tracing::warn!(%server, %error, "Server Importer reconcile after install failed");
        }
    });
}

pub async fn sweep(state: &State) -> anyhow::Result<()> {
    for job in jobs::all_active(state).await? {
        let id = job.uuid;
        if let Err(error) = reconcile(state, job, Mode::Periodic).await {
            tracing::warn!(job = %id, %error, "Server Importer reconcile failed");
        }
    }
    jobs::clear_stale_credentials(state).await
}
