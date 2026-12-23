use super::{mutation_output, required_object};
use crate::services::data::key_value::{MAX_VISUAL_ITEMS, client, read_key, validate_key};
use crate::{
    persistence::DatabaseRecord,
    services::data::{DataMutationInput, DataMutationOperation, QueryOutput},
};
use rustis::{
    ErrorKind,
    commands::TransactionCommands,
    resp::{BulkString, CommandBuilder, Value},
};
use shared::{State, response::DisplayError};
use std::time::Instant;

pub async fn mutate(
    state: &State,
    database: &DatabaseRecord,
    input: &DataMutationInput,
) -> Result<QueryOutput, anyhow::Error> {
    validate_key(&input.object)?;
    let started = Instant::now();
    let client = client(state, database).await?;

    if matches!(input.operation, DataMutationOperation::Delete) {
        let affected: i64 = client
            .send(CommandBuilder::new(b"DEL").arg(&input.object), Some(false))
            .await?;
        if affected != 1 {
            return Err(stale_key());
        }
        return Ok(mutation_output(started, Some(1)));
    }

    let value = required_object("Redis visual value", input.value.as_ref())?;
    let kind = value
        .get("type")
        .and_then(serde_json::Value::as_str)
        .ok_or_else(|| DisplayError::new("Redis visual value requires a type"))?;
    let payload = value
        .get("value")
        .ok_or_else(|| DisplayError::new("Redis visual value requires a value"))?;
    let temporary = format!("__c7s_editor:{}:{}", database.uuid, uuid::Uuid::new_v4());
    let command = build_command(kind, &temporary, payload)?;
    let requested_ttl = value
        .get("ttl_ms")
        .filter(|value| !value.is_null())
        .map(|value| {
            value
                .as_i64()
                .ok_or_else(|| DisplayError::new("Redis ttl_ms must be an integer"))
        })
        .transpose()?;

    // Stage, serialize and remove the temporary key in one transaction.
    let mut staging = client.create_transaction();
    staging.retry_on_error(false);
    staging.queue_command(command);
    staging.queue_command(CommandBuilder::new(b"DUMP").arg(&temporary));
    staging.queue_command(CommandBuilder::new(b"DEL").arg(&temporary));
    let (result, payload, removed): (Value, Option<BulkString>, i64) = staging.execute().await?;
    if let Value::Error(error) = result {
        return Err(rustis::Error::from(ErrorKind::Redis(error)).into());
    }
    let payload = payload
        .filter(|_| removed == 1)
        .ok_or_else(|| DisplayError::new("could not stage the replacement Redis value"))?;

    let updating = matches!(input.operation, DataMutationOperation::Update);
    let mut ttl = requested_ttl.unwrap_or_default().max(0);
    let mut absolute_expiry = false;
    if updating {
        let original = required_object("original Redis value", input.original.as_ref())?;
        client.watch(&input.object).await?;
        let current = read_key(&client, &input.object)
            .await?
            .ok_or_else(stale_key)?;
        if let Some(reason) = current["read_only_reason"].as_str() {
            return Err(DisplayError::new(reason.to_owned()).into());
        }
        if !matches_original(&current, original) {
            return Err(stale_key());
        }
        if requested_ttl.is_none() {
            let expiry: i64 = client
                .send(
                    CommandBuilder::new(b"PEXPIRETIME").arg(&input.object),
                    Some(false),
                )
                .await?;
            if expiry == -2 {
                return Err(stale_key());
            }
            ttl = expiry.max(0);
            absolute_expiry = expiry > 0;
        }
    }

    let mut restore = CommandBuilder::new(b"RESTORE")
        .arg(&input.object)
        .arg(ttl)
        .arg(payload);
    if updating {
        restore = restore.arg("REPLACE");
        if absolute_expiry {
            restore = restore.arg("ABSTTL");
        }
        let mut transaction = client.create_transaction();
        transaction.retry_on_error(false);
        transaction.queue_command(restore);
        if let Err(error) = transaction.execute::<String>().await {
            return Err(match error.kind() {
                ErrorKind::Aborted => stale_key(),
                _ => error.into(),
            });
        }
    } else {
        let result = client.send::<String>(restore, Some(false)).await;
        if let Err(error) = result {
            return Err(match error.kind() {
                ErrorKind::Redis(error) if error.description_bytes().starts_with(b"BUSYKEY ") => {
                    DisplayError::new("a Redis key with that name already exists")
                        .with_status(axum::http::StatusCode::CONFLICT)
                        .into()
                }
                _ => error.into(),
            });
        }
    }
    Ok(mutation_output(started, Some(1)))
}

fn matches_original(
    current: &serde_json::Value,
    original: &serde_json::Map<String, serde_json::Value>,
) -> bool {
    if original.get("type") != current.get("type") {
        return false;
    }
    let original = original.get("value");
    let current_value = current.get("value");
    if current["type"] != "zset" {
        return current_value == original;
    }

    let Some(current) = current_value.and_then(serde_json::Value::as_object) else {
        return false;
    };
    let Some(original) = original.and_then(serde_json::Value::as_object) else {
        return false;
    };
    original.len() == current.len()
        && current.iter().all(|(member, score)| {
            original.get(member).and_then(serde_json::Value::as_f64) == score.as_f64()
        })
}

fn stale_key() -> anyhow::Error {
    DisplayError::new("the Redis key changed before the mutation completed; refresh the visual editor and try again")
        .with_status(axum::http::StatusCode::CONFLICT)
        .into()
}

fn build_command(
    kind: &str,
    key: &str,
    value: &serde_json::Value,
) -> Result<CommandBuilder, anyhow::Error> {
    match kind {
        "string" => Ok(CommandBuilder::new(b"SET").arg(key).arg(scalar(value)?)),
        "hash" => {
            let values = value
                .as_object()
                .ok_or_else(|| DisplayError::new("Redis hash values must be a JSON object"))?;
            if values.is_empty() || values.len() > MAX_VISUAL_ITEMS {
                return Err(DisplayError::new(format!("Redis hashes must contain between 1 and {MAX_VISUAL_ITEMS} fields")).into());
            }
            let mut command = CommandBuilder::new(b"HSET").arg(key);
            for (field, value) in values {
                validate_part("hash field", field)?;
                command = command.arg(field).arg(scalar(value)?);
            }
            Ok(command)
        }
        "list" | "set" => {
            let values = value
                .as_array()
                .ok_or_else(|| DisplayError::new(format!("Redis {kind} values must be a JSON array")))?;
            if values.is_empty() || values.len() > MAX_VISUAL_ITEMS {
                return Err(DisplayError::new(format!(
                    "Redis {kind} values must contain between 1 and {MAX_VISUAL_ITEMS} items"
                ))
                .into());
            }
            let mut command = CommandBuilder::new(if kind == "list" { b"RPUSH" } else { b"SADD" }).arg(key);
            for value in values {
                command = command.arg(scalar(value)?);
            }
            Ok(command)
        }
        "zset" => {
            let values = value
                .as_object()
                .ok_or_else(|| DisplayError::new("Redis sorted-set values must map members to scores"))?;
            if values.is_empty() || values.len() > MAX_VISUAL_ITEMS {
                return Err(DisplayError::new(format!(
                    "Redis sorted sets must contain between 1 and {MAX_VISUAL_ITEMS} members",
                ))
                .into());
            }
            let mut command = CommandBuilder::new(b"ZADD").arg(key);
            for (member, score) in values {
                validate_part("sorted-set member", member)?;
                let score = score
                    .as_f64()
                    .filter(|score| score.is_finite())
                    .ok_or_else(|| DisplayError::new("Redis sorted-set scores must be finite numbers"))?;
                command = command.arg(score).arg(member);
            }
            Ok(command)
        }
        _ => Err(DisplayError::new(
            "the visual editor supports Redis strings, hashes, lists, sets, and sorted sets; use the console for this key type",
        )
        .into()),
    }
}

fn scalar(value: &serde_json::Value) -> Result<String, anyhow::Error> {
    let value = match value {
        serde_json::Value::String(value) => value.clone(),
        serde_json::Value::Number(_) | serde_json::Value::Bool(_) => value.to_string(),
        serde_json::Value::Null => String::new(),
        _ => {
            return Err(DisplayError::new(
                "Redis values must be strings, numbers, booleans, or null",
            )
            .into());
        }
    };
    if value.len() > 1_048_576 {
        return Err(DisplayError::new("Redis visual values cannot exceed 1 MiB each").into());
    }
    Ok(value)
}

fn validate_part(label: &str, value: &str) -> Result<(), anyhow::Error> {
    if value.is_empty() || value.len() > 4096 || value.chars().any(char::is_control) {
        return Err(DisplayError::new(format!("invalid Redis {label}")).into());
    }
    Ok(())
}
