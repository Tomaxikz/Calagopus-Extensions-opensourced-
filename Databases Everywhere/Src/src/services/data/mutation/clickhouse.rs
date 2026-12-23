use super::{mutation_output, required_object};
use crate::services::data::clickhouse::{quote_identifier, quote_string, run_query};
use crate::{
    persistence::DatabaseRecord,
    services::data::{DataMutationInput, DataMutationOperation, QueryOutput, validate_object_name},
};
use shared::{State, response::DisplayError};
use std::time::Instant;

const PART_ALIAS: &str = "__dbev_part";
const OFFSET_ALIAS: &str = "__dbev_offset";
const MAX_IDENTITY_CANDIDATES: usize = 100;

pub async fn mutate(
    state: &State,
    database: &DatabaseRecord,
    input: &DataMutationInput,
) -> Result<QueryOutput, anyhow::Error> {
    let started = Instant::now();
    validate_object_name(&input.object)?;
    let namespace = input
        .namespace
        .as_deref()
        .unwrap_or(&database.database_name);
    validate_object_name(namespace)?;
    let table = format!(
        "{}.{}",
        quote_identifier(namespace),
        quote_identifier(&input.object),
    );

    let query = match input.operation {
        DataMutationOperation::Insert => {
            let row = required_object("inserted row", input.value.as_ref())?;
            format!(
                "INSERT INTO {table} FORMAT JSONEachRow\n{}",
                serde_json::to_string(row)?,
            )
        }
        DataMutationOperation::Update => {
            let value = required_object("updated row", input.value.as_ref())?;
            let original = required_object("original row", input.original.as_ref())?;
            let primary_keys =
                clickhouse_primary_keys(state, database, namespace, &input.object).await?;
            let assignments = value
                .iter()
                .filter(|(column, value)| original.get(*column) != Some(*value))
                .map(|(column, value)| {
                    validate_object_name(column)?;
                    if primary_keys.contains(column) {
                        return Err(DisplayError::new(
                            "ClickHouse visual updates cannot change primary-key fields",
                        )
                        .into());
                    }
                    Ok(format!(
                        "{} = {}",
                        quote_identifier(column),
                        clickhouse_literal(value)?
                    ))
                })
                .collect::<Result<Vec<_>, anyhow::Error>>()?;
            let identity =
                clickhouse_row_identity(state, database, &table, &primary_keys, original).await?;
            if assignments.is_empty() {
                return Ok(mutation_output(started, Some(0)));
            }
            format!(
                "ALTER TABLE {table} UPDATE {} WHERE {identity} SETTINGS mutations_sync = 1",
                assignments.join(", "),
            )
        }
        DataMutationOperation::Delete => {
            let original = required_object("original row", input.original.as_ref())?;
            let primary_keys =
                clickhouse_primary_keys(state, database, namespace, &input.object).await?;
            let identity =
                clickhouse_row_identity(state, database, &table, &primary_keys, original).await?;
            format!("ALTER TABLE {table} DELETE WHERE {identity} SETTINGS mutations_sync = 1",)
        }
    };
    run_query(state, database, &query).await?;
    Ok(mutation_output(started, None))
}

async fn clickhouse_primary_keys(
    state: &State,
    database: &DatabaseRecord,
    namespace: &str,
    table: &str,
) -> Result<Vec<String>, anyhow::Error> {
    let query = format!(
        "SELECT name FROM system.columns WHERE database = {} AND table = {} AND (is_in_primary_key = 1 OR name IN ('_part', '_part_offset', '{PART_ALIAS}', '{OFFSET_ALIAS}')) ORDER BY position FORMAT JSON",
        quote_string(namespace),
        quote_string(table),
    );
    let response = run_query(state, database, &query).await?;
    let keys = response
        .get("data")
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|row| row.get("name")?.as_str().map(str::to_owned))
        .collect::<Vec<_>>();
    if keys.is_empty() {
        return Err(DisplayError::new(
            "ClickHouse visual updates and deletes require a primary-key column; use the console for this table",
        )
        .into());
    }
    if keys.iter().any(|key| {
        matches!(
            key.as_str(),
            "_part" | "_part_offset" | PART_ALIAS | OFFSET_ALIAS
        )
    }) {
        return Err(DisplayError::new(
            "ClickHouse visual updates and deletes require unshadowed part metadata; use the console for this table",
        )
        .into());
    }
    Ok(keys)
}

async fn clickhouse_row_identity(
    state: &State,
    database: &DatabaseRecord,
    table: &str,
    keys: &[String],
    original: &serde_json::Map<String, serde_json::Value>,
) -> Result<String, anyhow::Error> {
    let predicate = clickhouse_primary_predicate(keys, original)?;
    let limit = MAX_IDENTITY_CANDIDATES + 1;
    let query = format!(
        "SELECT *, _part AS {PART_ALIAS}, toString(_part_offset) AS {OFFSET_ALIAS} FROM {table} WHERE {predicate} LIMIT {limit} FORMAT JSON",
    );
    let mut response = run_query(state, database, &query).await?;
    let candidates = response
        .get_mut("data")
        .and_then(serde_json::Value::as_array_mut)
        .ok_or_else(ambiguous_row)?;
    let (part, offset) = find_clickhouse_row(candidates, original)?;
    // Part names change when ClickHouse rewrites or merges a part. A stale coordinate matches no row.
    Ok(format!(
        "_part = {} AND _part_offset = {offset}",
        quote_string(&part)
    ))
}

fn find_clickhouse_row(
    candidates: &mut [serde_json::Value],
    original: &serde_json::Map<String, serde_json::Value>,
) -> Result<(String, u64), anyhow::Error> {
    if candidates.len() > MAX_IDENTITY_CANDIDATES {
        return Err(ambiguous_row());
    }

    let mut matches = candidates.iter_mut().filter_map(|candidate| {
        let candidate = candidate.as_object_mut()?;
        let part = candidate.remove(PART_ALIAS)?;
        let offset = candidate.remove(OFFSET_ALIAS)?;
        if candidate != original {
            return None;
        }
        Some((part.as_str()?.to_owned(), offset.as_str()?.parse().ok()?))
    });
    let target = matches.next().ok_or_else(ambiguous_row)?;
    if matches.next().is_some() {
        return Err(ambiguous_row());
    }
    Ok(target)
}

fn ambiguous_row() -> anyhow::Error {
    DisplayError::new(
        "the original ClickHouse row could not be matched uniquely; refresh or use the console",
    )
    .with_status(axum::http::StatusCode::CONFLICT)
    .into()
}

fn clickhouse_primary_predicate(
    keys: &[String],
    original: &serde_json::Map<String, serde_json::Value>,
) -> Result<String, anyhow::Error> {
    keys.iter()
        .map(|column| {
            let value = original.get(column).ok_or_else(|| {
                DisplayError::new(format!(
                    "the original ClickHouse row is missing primary-key column {column}"
                ))
            })?;
            let quoted = quote_identifier(column);
            if value.is_null() {
                Ok(format!("{quoted} IS NULL"))
            } else {
                Ok(format!("{quoted} = {}", clickhouse_literal(value)?))
            }
        })
        .collect::<Result<Vec<_>, anyhow::Error>>()
        .map(|predicates| predicates.join(" AND "))
}

fn clickhouse_literal(value: &serde_json::Value) -> Result<String, anyhow::Error> {
    match value {
        serde_json::Value::Null => Ok("NULL".to_owned()),
        serde_json::Value::Bool(value) => Ok(if *value { "1" } else { "0" }.to_owned()),
        serde_json::Value::Number(value) => Ok(value.to_string()),
        serde_json::Value::String(value) => Ok(quote_string(value)),
        _ => Err(DisplayError::new(
            "ClickHouse visual updates support scalar fields; use the console for arrays, maps, and nested values",
        )
        .into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn resolves_only_a_complete_and_distinct_original_row() {
        let original = json!({"id": 1, "value": "selected"});
        let mut candidates = [
            json!({"id": 1, "value": "other", (PART_ALIAS): "all_1_1_0", (OFFSET_ALIAS): "0"}),
            json!({"id": 1, "value": "selected", (PART_ALIAS): "all_1_1_0", (OFFSET_ALIAS): "1"}),
        ];
        let original = original.as_object().unwrap();
        let (part, offset) = find_clickhouse_row(&mut candidates.clone(), original).unwrap();
        assert_eq!((part.as_str(), offset), ("all_1_1_0", 1));

        let partial = json!({"id": 1});
        assert!(find_clickhouse_row(&mut candidates, partial.as_object().unwrap()).is_err());

        let mut duplicates = [
            json!({"id": 1, "value": "selected", (PART_ALIAS): "all_1_1_0", (OFFSET_ALIAS): "0"}),
            json!({"id": 1, "value": "selected", (PART_ALIAS): "all_1_1_0", (OFFSET_ALIAS): "1"}),
        ];
        assert!(find_clickhouse_row(&mut duplicates, original).is_err());
    }
}
