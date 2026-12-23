use crate::{
    models::{
        jobs::JobRow,
        types::{Checksum, Issue, MAX_ISSUES, MAX_RETRY_PATHS, Report},
    },
    services::{lifecycle, runner},
};
use shared::{State, models::server::Server};
use std::collections::HashSet;
use wings_api::{Algorithm, client::ApiHttpError, client::WingsClient};

const BATCH: usize = 100;

async fn check_batch(
    client: &WingsClient,
    server: uuid::Uuid,
    batch: &[Checksum],
    failures: &mut Vec<(String, &'static str)>,
) -> Result<(), ApiHttpError> {
    let files = batch.iter().map(|file| file.path.as_str().into()).collect();
    let result = client
        .get_servers_server_files_fingerprints(
            server,
            &wings_api::servers_server_files_fingerprints::get::Query {
                algorithm: Some(Algorithm::Md5),
                files: Some(files),
                ..Default::default()
            },
        )
        .await;
    let found = match result {
        Ok(response) => response.fingerprints,
        Err(ApiHttpError::Http(status, _)) if batch.len() == 1 && status.as_u16() == 404 => {
            failures.push((batch[0].source.clone(), "missing on server"));
            return Ok(());
        }
        Err(error) => return Err(error),
    };
    for checksum in batch {
        match found
            .get(checksum.path.as_str())
            .or_else(|| found.get(checksum.path.trim_start_matches('/')))
        {
            Some(hash) if hash.eq_ignore_ascii_case(&checksum.md5) => {}
            Some(_) => failures.push((checksum.source.clone(), "checksum mismatch")),
            None => failures.push((checksum.source.clone(), "missing on server")),
        }
    }
    Ok(())
}

async fn still_verifying(state: &State, job: &JobRow) -> anyhow::Result<bool> {
    let updated = sqlx::query(
        "UPDATE server_importer_jobs SET heartbeat = $2
         WHERE uuid = $1 AND panel_verifying AND status = 'verifying'",
    )
    .bind(job.uuid)
    .bind(chrono::Utc::now().naive_utc())
    .execute(state.database.write())
    .await?;
    Ok(updated.rows_affected() > 0)
}

async fn compare_checksums(
    state: &State,
    job: &JobRow,
    checksums: &[Checksum],
    failures: &mut Vec<(String, &'static str)>,
) -> anyhow::Result<bool> {
    let server = Server::by_identifier(&state.database, &job.server_uuid.to_string())
        .await?
        .ok_or_else(|| anyhow::anyhow!("the server no longer exists"))?;
    let client = runner::client(state, &server).await?;
    for batch in checksums.chunks(BATCH) {
        if !still_verifying(state, job).await? {
            return Ok(false);
        }
        match check_batch(&client, server.uuid, batch, failures).await {
            Ok(()) => continue,
            // A missing file or a long query can fail the whole batch.
            Err(ApiHttpError::Http(status, _))
                if batch.len() > 1 && matches!(status.as_u16(), 404 | 414) => {}
            Err(error) => return Err(error.into()),
        }
        for file in batch {
            if !still_verifying(state, job).await? {
                return Ok(false);
            }
            check_batch(&client, server.uuid, std::slice::from_ref(file), failures).await?;
        }
    }
    Ok(true)
}

fn record_checksum_failures(report: &mut Report, failures: &[(String, &'static str)]) {
    let mut seen: HashSet<_> = report.retry_paths.iter().cloned().collect();
    for (source, reason) in failures {
        if report.issues.len() < MAX_ISSUES {
            report.issues.push(Issue {
                path: source.clone(),
                reason: (*reason).to_string(),
                retryable: true,
            });
        } else {
            report.truncated = true;
        }

        if !seen.insert(source.clone()) {
            continue;
        }

        if report.retry_paths.len() < MAX_RETRY_PATHS {
            report.retry_paths.push(source.clone());
        } else {
            report.truncated = true;
        }
    }
    let failed = i64::try_from(failures.len()).unwrap_or(i64::MAX);
    report.failed_count = report.failed_count.saturating_add(failed);
    report.verified_files = report.verified_files.saturating_sub(failed).max(0);
    report.verified = report.verified && failures.is_empty();
}

pub async fn begin(
    state: &State,
    mut job: JobRow,
    report: Report,
    runtime_error: Option<String>,
) -> anyhow::Result<bool> {
    let mut pending = serde_json::to_value(&report)?;
    pending["verified"] = serde_json::Value::Bool(false);

    let updated = sqlx::query(
        "UPDATE server_importer_jobs
         SET status = 'verifying', panel_verifying = TRUE, report = $2, heartbeat = $3,
             current_file = NULL, token_hash = NULL, token_expires = NULL,
             total_files = $4, processed_files = $5
         WHERE uuid = $1 AND NOT panel_verifying
           AND status IN ('installing','scanning','transferring','verifying')",
    )
    .bind(job.uuid)
    .bind(pending)
    .bind(chrono::Utc::now().naive_utc())
    .bind(report.total_files)
    .bind(report.verified_files)
    .execute(state.database.write())
    .await?
    .rows_affected();
    if updated == 0 {
        return Ok(false);
    }

    job.panel_verifying = true;
    tokio::spawn(run(state.clone(), job, report, runtime_error));
    Ok(true)
}

async fn run(state: State, job: JobRow, mut report: Report, runtime_error: Option<String>) {
    let mut failures = Vec::new();
    let result = compare_checksums(&state, &job, &report.checksums, &mut failures).await;
    record_checksum_failures(&mut report, &failures);
    let error = match result {
        Ok(false) => return,
        Ok(true) => runtime_error,
        Err(cause) => {
            let message = format!("Wings checksum verification failed: {cause}");
            report.verified = false;
            if report.issues.len() < MAX_ISSUES {
                report.issues.push(Issue {
                    path: "/".into(),
                    reason: message.clone(),
                    retryable: false,
                });
            } else {
                report.truncated = true;
            }
            Some(message)
        }
    };
    if let Err(cause) = lifecycle::finalize(
        &state,
        &job,
        report.verified,
        error.as_deref(),
        Some(&report),
    )
    .await
    {
        tracing::warn!(job = %job.uuid, %cause, "Server Importer could not finalize checksum verification");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn wings_outage_does_not_mark_files_missing() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let app =
            axum::Router::new().fallback(|| async { axum::http::StatusCode::SERVICE_UNAVAILABLE });
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let client = WingsClient::new(format!("http://{address}"), String::new());
        let file = Checksum {
            path: "world.dat".into(),
            source: "/source/world.dat".into(),
            md5: "0".repeat(32),
        };
        let mut failures = Vec::new();
        let result = check_batch(&client, uuid::Uuid::nil(), &[file], &mut failures).await;
        server.abort();
        assert!(matches!(result, Err(ApiHttpError::Http(status, _)) if status.as_u16() == 503));
        assert!(failures.is_empty());
    }

    #[test]
    fn mismatches_become_retryable_issues() {
        let mut report = Report {
            verified: true,
            total_files: 3,
            verified_files: 3,
            retry_paths: vec!["/a".into()],
            ..Report::default()
        };
        record_checksum_failures(&mut report, &[("/a".to_string(), "checksum mismatch")]);
        assert!(!report.verified);
        assert_eq!(report.verified_files, 2);
        assert_eq!(report.failed_count, 1);
        assert_eq!(report.retry_paths, vec!["/a".to_string()]);
        assert!(report.issues[0].retryable);
    }
}
