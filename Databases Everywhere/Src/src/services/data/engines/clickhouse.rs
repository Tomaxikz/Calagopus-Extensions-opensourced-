use super::super::{DataColumn, DataObject, QueryOutput, validate_object_name};
use crate::persistence::{DatabaseRecord, NodeRecord};
use shared::{State, response::DisplayError};
use std::time::{Duration, Instant};

pub async fn overview(
    state: &State,
    database: &DatabaseRecord,
) -> Result<Vec<DataObject>, anyhow::Error> {
    let response = run_query(
        state,
        database,
        "SELECT database, name, engine FROM system.tables WHERE database NOT IN ('system', 'INFORMATION_SCHEMA', 'information_schema') ORDER BY database, name FORMAT JSON",
    )
    .await?;
    Ok(response
        .get("data")
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|row| {
            Some(DataObject {
                name: row.get("name")?.as_str()?.to_owned(),
                namespace: row.get("database")?.as_str().map(str::to_owned),
                kind: row
                    .get("engine")
                    .and_then(serde_json::Value::as_str)
                    .unwrap_or("table")
                    .to_owned(),
                metadata: row.clone(),
            })
        })
        .collect())
}

pub async fn browse(
    state: &State,
    database: &DatabaseRecord,
    namespace: Option<&str>,
    object: &str,
    offset: u64,
    limit: u32,
) -> Result<QueryOutput, anyhow::Error> {
    validate_object_name(object)?;
    let started = Instant::now();
    let namespace = namespace.unwrap_or(&database.database_name);
    validate_object_name(namespace)?;
    let fetch_limit = limit.saturating_add(1);
    let query = format!(
        "SELECT * FROM {}.{} LIMIT {} OFFSET {} FORMAT JSON",
        quote_identifier(namespace),
        quote_identifier(object),
        fetch_limit,
        offset,
    );
    let response = run_query(state, database, &query).await?;
    Ok(query_output(response, started, limit))
}

pub async fn describe(
    state: &State,
    database: &DatabaseRecord,
    namespace: Option<&str>,
    object: &str,
) -> Result<Vec<DataColumn>, anyhow::Error> {
    validate_object_name(object)?;
    let namespace = namespace.unwrap_or(&database.database_name);
    validate_object_name(namespace)?;
    let query = format!(
        "SELECT name, type, default_kind, default_expression, is_in_primary_key FROM system.columns WHERE database = {} AND table = {} ORDER BY position FORMAT JSON",
        quote_string(namespace),
        quote_string(object),
    );
    let response = run_query(state, database, &query).await?;
    Ok(response
        .get("data")
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|row| {
            let data_type = row.get("type")?.as_str()?.to_owned();
            let default_kind = row
                .get("default_kind")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default();
            let default_expression = row
                .get("default_expression")
                .and_then(serde_json::Value::as_str)
                .filter(|value| !value.is_empty())
                .map(str::to_owned);
            Some(DataColumn {
                name: row.get("name")?.as_str()?.to_owned(),
                nullable: data_type.starts_with("Nullable("),
                data_type,
                primary_key: row
                    .get("is_in_primary_key")
                    .and_then(serde_json::Value::as_u64)
                    .unwrap_or_default()
                    > 0,
                default_value: default_expression,
                extra: (!default_kind.is_empty()).then(|| default_kind.to_owned()),
            })
        })
        .collect())
}

pub async fn execute(
    state: &State,
    database: &DatabaseRecord,
    command: &str,
    max_rows: u32,
) -> Result<QueryOutput, anyhow::Error> {
    let started = Instant::now();
    let command = command.trim().trim_end_matches(';').trim();
    if command.is_empty() || command.len() > 1_048_576 {
        return Err(
            DisplayError::new("ClickHouse query must contain between 1 byte and 1 MiB").into(),
        );
    }
    let response = run_query(state, database, command).await?;
    Ok(query_output(response, started, max_rows))
}

pub(in super::super) async fn run_query(
    state: &State,
    database: &DatabaseRecord,
    query: &str,
) -> Result<serde_json::Value, anyhow::Error> {
    let password = database.decrypted_password(state).await?;
    let node = NodeRecord::require(state, database.dbev_node_uuid).await?;
    let scheme = if database.tls { "https" } else { "http" };
    let host = database.uri_host();
    let url = format!(
        "{scheme}://{host}:{}/?database={}&default_format=JSON&wait_end_of_query=1",
        node.clickhouse_http_port(),
        urlencoding::encode(&database.database_name),
    );
    let response = state
        .client
        .post(url)
        .basic_auth(&database.username, Some(password))
        .header(reqwest::header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .timeout(Duration::from_secs(300))
        .body(query.to_owned())
        .send()
        .await?;
    let status = response.status();
    let text = response.text().await?;
    if !status.is_success() {
        return Err(
            DisplayError::new(format!("ClickHouse query failed: {}", text.trim()))
                .with_status(axum::http::StatusCode::BAD_GATEWAY)
                .into(),
        );
    }
    if text.trim().is_empty() {
        Ok(serde_json::json!({}))
    } else {
        serde_json::from_str(&text).map_err(|error| {
            DisplayError::new(format!(
                "ClickHouse returned an invalid JSON response: {error}"
            ))
            .with_status(axum::http::StatusCode::BAD_GATEWAY)
            .into()
        })
    }
}

fn query_output(mut response: serde_json::Value, started: Instant, max_rows: u32) -> QueryOutput {
    let columns = response
        .get("meta")
        .and_then(serde_json::Value::as_array)
        .map(|meta| {
            meta.iter()
                .filter_map(|column| column.get("name")?.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    let rows = response
        .get_mut("data")
        .and_then(serde_json::Value::as_array_mut)
        .map(std::mem::take)
        .unwrap_or_default();
    let truncated = rows.len() > max_rows as usize;
    QueryOutput {
        columns,
        rows: rows.into_iter().take(max_rows as usize).collect(),
        affected_rows: response.get("rows").and_then(serde_json::Value::as_u64),
        elapsed_ms: started.elapsed().as_millis(),
        truncated,
    }
}

pub(in super::super) fn quote_identifier(name: &str) -> String {
    format!("`{}`", name.replace('\\', "\\\\").replace('`', "``"))
}

pub(in super::super) fn quote_string(value: &str) -> String {
    format!("'{}'", value.replace('\\', "\\\\").replace('\'', "\\'"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quotes_clickhouse_identifiers_with_backslashes_and_backticks() {
        assert_eq!(quote_identifier("a\\b`c"), "`a\\\\b``c`");
    }

    #[test]
    fn caps_result_rows_and_preserves_metadata() {
        let output = query_output(
            serde_json::json!({"meta": [{"name": "id"}], "data": [{"id": 1}, {"id": 2}], "rows": 2}),
            Instant::now(),
            1,
        );
        assert_eq!(output.columns, ["id"]);
        assert_eq!(output.rows, [serde_json::json!({"id": 1})]);
        assert!(output.truncated);
    }
}
