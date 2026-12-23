use crate::models::types::{ACTIVE, PAGE_SIZE};
use serde::Serialize;
use serde_json::Value;
use shared::State;
use utoipa::ToSchema;
use uuid::Uuid;

pub const RETRY_WINDOW_DAYS: i64 = 7;

#[derive(sqlx::FromRow, Clone)]
pub struct JobRow {
    pub uuid: Uuid,
    pub server_uuid: Uuid,
    pub status: String,
    pub protocol: String,
    pub auth_method: String,
    pub host: String,
    pub host_address: String,
    pub port: i32,
    pub username: String,
    pub password: Option<String>,
    pub ssh_key: Option<String>,
    pub ssh_key_passphrase: Option<String>,
    pub host_key_fingerprint: Option<String>,
    pub source_path: String,
    pub destination_path: String,
    pub selected_items: Option<Value>,
    pub retry_paths: Option<Value>,
    pub wipe: bool,
    pub start_after: bool,
    pub progress_mode: String,
    pub symlink_mode: String,
    pub verification: String,
    pub total_files: i64,
    pub processed_files: i64,
    pub total_bytes: i64,
    pub processed_bytes: i64,
    pub current_file: Option<String>,
    pub error: Option<String>,
    pub report: Option<Value>,
    pub token_hash: Option<String>,
    pub token_expires: Option<chrono::NaiveDateTime>,
    pub fetched: Option<chrono::NaiveDateTime>,
    pub heartbeat: Option<chrono::NaiveDateTime>,
    pub completed: Option<chrono::NaiveDateTime>,
    pub panel_verifying: bool,
    pub created: chrono::NaiveDateTime,
}

#[derive(Serialize, ToSchema)]
pub struct Job {
    pub uuid: Uuid,
    pub status: String,
    pub phase: String,
    pub protocol: String,
    pub host: String,
    pub port: i32,
    pub username: String,
    pub source_path: String,
    pub destination_path: String,
    pub selected_count: usize,
    pub wipe: bool,
    pub start_after: bool,
    pub progress_mode: String,
    pub symlink_mode: String,
    pub verification: String,
    pub total_files: i64,
    pub processed_files: i64,
    pub total_bytes: i64,
    pub processed_bytes: i64,
    pub percentage: f64,
    pub current_file: Option<String>,
    pub error: Option<String>,
    #[schema(value_type = Option<Object>)]
    pub report: Option<Value>,
    pub can_retry: bool,
    pub created: chrono::NaiveDateTime,
    pub fetched: Option<chrono::NaiveDateTime>,
    pub completed: Option<chrono::NaiveDateTime>,
}

pub fn is_active_status(status: &str) -> bool {
    matches!(
        status,
        "pending" | "installing" | "scanning" | "transferring" | "verifying"
    )
}

impl JobRow {
    pub fn is_active(&self) -> bool {
        is_active_status(&self.status)
    }

    fn percentage(&self) -> f64 {
        let ratio = if self.total_bytes > 0 {
            self.processed_bytes as f64 / self.total_bytes as f64
        } else if self.total_files > 0 {
            self.processed_files as f64 / self.total_files as f64
        } else if self.status == "completed" {
            1.0
        } else {
            0.0
        };
        (ratio * 100.0).clamp(0.0, 100.0)
    }

    pub fn retry_paths(&self, latest: bool) -> Option<&Value> {
        if !latest || !matches!(self.status.as_str(), "failed" | "partial") {
            return None;
        }
        let age = chrono::Utc::now().naive_utc() - self.completed?;
        if age >= chrono::Duration::days(RETRY_WINDOW_DAYS) {
            return None;
        }
        if self.auth_method == "ssh_key" {
            self.ssh_key.as_ref()?;
        } else if self.protocol != "ftp" {
            self.password.as_ref()?;
        }

        let report = self.report.as_ref()?;
        if report.get("truncated").and_then(Value::as_bool) == Some(true) {
            return None;
        }
        let paths = report.get("retry_paths")?;
        let items = paths.as_array()?;
        (!items.is_empty() && items.iter().all(Value::is_string)).then_some(paths)
    }

    pub fn view(&self, latest: bool, with_retry_paths: bool) -> Job {
        let mut report = self.report.clone();
        if !with_retry_paths && let Some(Value::Object(map)) = &mut report {
            map.remove("retry_paths");
        }
        Job {
            uuid: self.uuid,
            status: self.status.clone(),
            phase: self.status.clone(),
            protocol: self.protocol.clone(),
            host: self.host.clone(),
            port: self.port,
            username: self.username.clone(),
            source_path: self.source_path.clone(),
            destination_path: self.destination_path.clone(),
            selected_count: self
                .selected_items
                .as_ref()
                .and_then(Value::as_array)
                .map_or(0, Vec::len),
            wipe: self.wipe,
            start_after: self.start_after,
            progress_mode: self.progress_mode.clone(),
            symlink_mode: self.symlink_mode.clone(),
            verification: self.verification.clone(),
            total_files: self.total_files,
            processed_files: self.processed_files,
            total_bytes: self.total_bytes,
            processed_bytes: self.processed_bytes,
            percentage: self.percentage(),
            current_file: self.current_file.clone(),
            error: self.error.clone(),
            report,
            can_retry: self.retry_paths(latest).is_some(),
            created: self.created,
            fetched: self.fetched,
            completed: self.completed,
        }
    }
}

pub struct NewJob {
    pub server_uuid: Uuid,
    pub user_uuid: Uuid,
    pub protocol: String,
    pub auth_method: String,
    pub host: String,
    pub host_address: String,
    pub port: i32,
    pub username: String,
    pub password: Option<String>,
    pub ssh_key: Option<String>,
    pub ssh_key_passphrase: Option<String>,
    pub host_key_fingerprint: Option<String>,
    pub source_path: String,
    pub destination_path: String,
    pub selected_items: Option<Value>,
    pub retry_paths: Option<Value>,
    pub wipe: bool,
    pub start_after: bool,
    pub progress_mode: String,
    pub symlink_mode: String,
    pub verification: String,
}

pub async fn insert(
    state: &State,
    job: &NewJob,
    token_hash: &str,
    token_expires: chrono::NaiveDateTime,
) -> anyhow::Result<JobRow> {
    Ok(sqlx::query_as(
        "INSERT INTO server_importer_jobs (
             uuid, server_uuid, user_uuid, status, protocol, auth_method, host, host_address, port,
             username, password, ssh_key, ssh_key_passphrase, host_key_fingerprint, source_path,
             destination_path, selected_items, retry_paths, wipe, start_after, progress_mode,
             symlink_mode, verification, token_hash, token_expires, created
         ) VALUES (
             $1, $2, $3, 'pending', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
             $16, $17, $18, $19, $20, $21, $22, $23, $24, $25
         ) RETURNING *",
    )
    .bind(Uuid::new_v4())
    .bind(job.server_uuid)
    .bind(job.user_uuid)
    .bind(&job.protocol)
    .bind(&job.auth_method)
    .bind(&job.host)
    .bind(&job.host_address)
    .bind(job.port)
    .bind(&job.username)
    .bind(&job.password)
    .bind(&job.ssh_key)
    .bind(&job.ssh_key_passphrase)
    .bind(&job.host_key_fingerprint)
    .bind(&job.source_path)
    .bind(&job.destination_path)
    .bind(&job.selected_items)
    .bind(&job.retry_paths)
    .bind(job.wipe)
    .bind(job.start_after)
    .bind(&job.progress_mode)
    .bind(&job.symlink_mode)
    .bind(&job.verification)
    .bind(token_hash)
    .bind(token_expires)
    .bind(chrono::Utc::now().naive_utc())
    .fetch_one(state.database.write())
    .await?)
}

pub async fn by_uuid_fresh(state: &State, id: Uuid) -> anyhow::Result<Option<JobRow>> {
    Ok(
        sqlx::query_as("SELECT * FROM server_importer_jobs WHERE uuid = $1")
            .bind(id)
            .fetch_optional(state.database.write())
            .await?,
    )
}

pub async fn by_server_uuid(
    state: &State,
    server: Uuid,
    id: Uuid,
) -> anyhow::Result<Option<JobRow>> {
    Ok(
        sqlx::query_as("SELECT * FROM server_importer_jobs WHERE uuid = $1 AND server_uuid = $2")
            .bind(id)
            .bind(server)
            .fetch_optional(state.database.write())
            .await?,
    )
}

pub async fn latest(state: &State, server: Uuid) -> anyhow::Result<Option<JobRow>> {
    Ok(sqlx::query_as(
        "SELECT * FROM server_importer_jobs WHERE server_uuid = $1 ORDER BY created DESC LIMIT 1",
    )
    .bind(server)
    .fetch_optional(state.database.write())
    .await?)
}

pub async fn active(state: &State, server: Uuid) -> anyhow::Result<Option<JobRow>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT * FROM server_importer_jobs WHERE server_uuid = $1 AND status IN {ACTIVE} ORDER BY created DESC LIMIT 1"
    )))
    .bind(server)
    .fetch_optional(state.database.write())
    .await?)
}

pub async fn all_active(state: &State) -> anyhow::Result<Vec<JobRow>> {
    Ok(sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "SELECT * FROM server_importer_jobs WHERE status IN {ACTIVE} ORDER BY created LIMIT 500"
    )))
    .fetch_all(state.database.read())
    .await?)
}

pub async fn list(state: &State, server: Uuid, page: i64) -> anyhow::Result<(Vec<JobRow>, i64)> {
    let rows = sqlx::query_as("SELECT * FROM server_importer_jobs WHERE server_uuid = $1 ORDER BY created DESC LIMIT $2 OFFSET $3")
        .bind(server)
        .bind(PAGE_SIZE)
        .bind((page.max(1) - 1).saturating_mul(PAGE_SIZE))
        .fetch_all(state.database.read())
        .await?;
    let total =
        sqlx::query_scalar("SELECT COUNT(*) FROM server_importer_jobs WHERE server_uuid = $1")
            .bind(server)
            .fetch_one(state.database.read())
            .await?;
    Ok((rows, total))
}

pub async fn is_latest(state: &State, job: &JobRow) -> anyhow::Result<bool> {
    Ok(latest(state, job.server_uuid)
        .await?
        .is_some_and(|latest| latest.uuid == job.uuid))
}

async fn terminate(
    state: &State,
    id: Uuid,
    status: &str,
    error: &str,
    snapshot: Option<&JobRow>,
) -> anyhow::Result<bool> {
    // Reconciliation can race a new heartbeat while checking the server.
    let sql = format!(
        "UPDATE server_importer_jobs
         SET status = $2, error = $3, completed = $4, heartbeat = $4, panel_verifying = FALSE,
             token_hash = NULL, token_expires = NULL, current_file = NULL,
             password = NULL, ssh_key = NULL, ssh_key_passphrase = NULL
         WHERE uuid = $1 AND status IN {ACTIVE}
           AND ($5 OR heartbeat IS NOT DISTINCT FROM $6)"
    );
    let updated = sqlx::query(sqlx::AssertSqlSafe(sql))
        .bind(id)
        .bind(status)
        .bind(error)
        .bind(chrono::Utc::now().naive_utc())
        .bind(snapshot.is_none())
        .bind(snapshot.and_then(|job| job.heartbeat))
        .execute(state.database.write())
        .await?;
    Ok(updated.rows_affected() > 0)
}

pub async fn fail(state: &State, id: Uuid, error: &str) -> anyhow::Result<bool> {
    terminate(state, id, "failed", error, None).await
}

pub async fn fail_if_unchanged(state: &State, job: &JobRow, error: &str) -> anyhow::Result<bool> {
    terminate(state, job.uuid, "failed", error, Some(job)).await
}

pub async fn expire(state: &State, job: &JobRow) -> anyhow::Result<bool> {
    terminate(
        state,
        job.uuid,
        "expired",
        "The installer did not start before its token expired",
        Some(job),
    )
    .await
}

#[derive(sqlx::FromRow)]
pub struct Statistics {
    pub successful: i64,
    pub failed: i64,
    pub partial: i64,
    pub total: i64,
    pub bytes: i64,
}

pub async fn statistics(state: &State, server: Uuid) -> anyhow::Result<Statistics> {
    Ok(sqlx::query_as(
        "SELECT COUNT(*) FILTER (WHERE status = 'completed') AS successful,
                COUNT(*) FILTER (WHERE status = 'failed') AS failed,
                COUNT(*) FILTER (WHERE status = 'partial') AS partial,
                COUNT(*) AS total,
                COALESCE(SUM(processed_bytes) FILTER (WHERE status IN ('completed','partial')), 0)::BIGINT AS bytes
         FROM server_importer_jobs WHERE server_uuid = $1",
    )
    .bind(server)
    .fetch_one(state.database.read())
    .await?)
}

pub async fn clear_stale_credentials(state: &State) -> anyhow::Result<()> {
    sqlx::query(
        "UPDATE server_importer_jobs j
         SET password = NULL, ssh_key = NULL, ssh_key_passphrase = NULL
         WHERE (j.password IS NOT NULL OR j.ssh_key IS NOT NULL OR j.ssh_key_passphrase IS NOT NULL)
           AND j.status IN ('completed','partial','failed','expired')
           AND (j.completed < $1 OR EXISTS (
               SELECT 1 FROM server_importer_jobs n
               WHERE n.server_uuid = j.server_uuid AND n.created > j.created
           ))",
    )
    .bind(chrono::Utc::now().naive_utc() - chrono::Duration::days(RETRY_WINDOW_DAYS))
    .execute(state.database.write())
    .await?;
    Ok(())
}
