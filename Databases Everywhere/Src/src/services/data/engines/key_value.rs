use super::super::{DataObject, QueryOutput};
use crate::persistence::DatabaseRecord;
use base64::Engine;
use rustis::{
    client::{Config, CustomReconnectionPolicy, ExclusiveClient, ReconnectionConfig},
    commands::{GenericCommands, ScanOptions},
    resp::{BulkString, CommandBuilder, Value},
};
use serde_json::{Map, Value as JsonValue, json};
use shared::{State, response::DisplayError};
use std::time::Instant;

pub(in super::super) const MAX_VISUAL_ITEMS: usize = 10_000;
const MAX_VISUAL_VALUE_BYTES: usize = 1_048_576;

pub async fn overview(
    state: &State,
    database: &DatabaseRecord,
) -> Result<Vec<DataObject>, anyhow::Error> {
    let client = client(state, database).await?;
    let mut cursor = 0_u64;
    let mut keys = Vec::new();
    loop {
        let (next, batch): (u64, Vec<BulkString>) = client
            .scan(cursor, ScanOptions::default().count(500))
            .await?;
        keys.extend(
            batch
                .into_iter()
                .filter_map(|key| String::from_utf8(key.into()).ok()),
        );
        cursor = next;
        if cursor == 0 || keys.len() >= 5000 {
            break;
        }
    }
    keys.sort();
    keys.dedup();
    keys.truncate(5000);
    Ok(keys
        .into_iter()
        .map(|name| DataObject {
            name,
            namespace: None,
            kind: "key".to_owned(),
            metadata: serde_json::json!({}),
        })
        .collect())
}

pub async fn browse(
    state: &State,
    database: &DatabaseRecord,
    key: &str,
) -> Result<QueryOutput, anyhow::Error> {
    validate_key(key)?;
    let started = Instant::now();
    let client = client(state, database).await?;
    let row = read_key(&client, key).await?.ok_or_else(|| {
        DisplayError::new("Redis key was not found").with_status(axum::http::StatusCode::NOT_FOUND)
    })?;
    Ok(QueryOutput {
        columns: vec!["type".to_owned(), "value".to_owned()],
        rows: vec![row],
        affected_rows: None,
        elapsed_ms: started.elapsed().as_millis(),
        truncated: false,
    })
}

pub(in super::super) async fn read_key(
    client: &ExclusiveClient,
    key: &str,
) -> Result<Option<JsonValue>, anyhow::Error> {
    let key_type: String = client
        .send(CommandBuilder::new(b"TYPE").arg(key), Some(false))
        .await?;
    if key_type == "none" {
        return Ok(None);
    }

    let length_command = match key_type.as_str() {
        "hash" => Some(b"HLEN".as_slice()),
        "set" => Some(b"SCARD".as_slice()),
        _ => None,
    };
    if let Some(length_command) = length_command {
        let length: usize = client
            .send(CommandBuilder::new(length_command).arg(key), Some(false))
            .await?;
        if length > MAX_VISUAL_ITEMS {
            return Ok(Some(json!({
                "type": key_type,
                "value": null,
                "read_only_reason": "This Redis key contains too many items for the visual editor. Use the console to edit it.",
            })));
        }
    }
    let command = match key_type.as_str() {
        "string" => CommandBuilder::new(b"GET").arg(key),
        "hash" => CommandBuilder::new(b"HGETALL").arg(key),
        "list" => CommandBuilder::new(b"LRANGE")
            .arg(key)
            .arg(0)
            .arg(MAX_VISUAL_ITEMS),
        "set" => CommandBuilder::new(b"SMEMBERS").arg(key),
        "zset" => CommandBuilder::new(b"ZRANGE")
            .arg(key)
            .arg(0)
            .arg(MAX_VISUAL_ITEMS)
            .arg("WITHSCORES"),
        "stream" => CommandBuilder::new(b"XRANGE")
            .arg(key)
            .arg("-")
            .arg("+")
            .arg("COUNT")
            .arg(500),
        _ => CommandBuilder::new(b"DUMP").arg(key),
    };
    let response: Value = client.send(command, Some(false)).await?;
    if response.is_null() {
        return Ok(None);
    }
    let row = match editable_value(&key_type, &response) {
        Some(value) => json!({ "type": key_type, "value": value }),
        None => json!({
            "type": key_type,
            "value": redis_value(response),
            "read_only_reason": "This Redis value is too large or uses a format the visual editor cannot preserve. Use the console to edit it.",
        }),
    };
    Ok(Some(row))
}

fn editable_value(key_type: &str, value: &Value) -> Option<JsonValue> {
    match (key_type, value) {
        ("string", value) => editable_string(value).map(|value| json!(value)),
        ("hash", Value::Map(entries)) if entries.len() <= MAX_VISUAL_ITEMS => entries
            .iter()
            .map(|(key, value)| {
                let key = editable_key_part(key)?;
                Some((key.to_owned(), json!(editable_string(value)?)))
            })
            .collect::<Option<Map<_, _>>>()
            .map(JsonValue::Object),
        ("list" | "set", Value::Array(values) | Value::Set(values))
            if values.len() <= MAX_VISUAL_ITEMS =>
        {
            let mut values = values
                .iter()
                .map(editable_string)
                .collect::<Option<Vec<_>>>()?;
            if key_type == "set" {
                values.sort_unstable();
            }
            Some(json!(values))
        }
        ("zset", Value::Array(entries)) if entries.len() <= MAX_VISUAL_ITEMS => entries
            .iter()
            .map(|entry| {
                let Value::Array(pair) = entry else {
                    return None;
                };
                let [member, score] = pair.as_slice() else {
                    return None;
                };
                let member = editable_key_part(member)?;
                let score = score.as_f64()?;
                let score = serde_json::Number::from_f64(score)?;
                Some((member.to_owned(), JsonValue::Number(score)))
            })
            .collect::<Option<Map<_, _>>>()
            .map(JsonValue::Object),
        _ => None,
    }
}

fn editable_string(value: &Value) -> Option<&str> {
    value
        .as_str()
        .filter(|value| value.len() <= MAX_VISUAL_VALUE_BYTES)
}

fn editable_key_part(value: &Value) -> Option<&str> {
    value.as_str().filter(|value| validate_key(value).is_ok())
}

pub(in super::super) fn validate_key(key: &str) -> Result<(), anyhow::Error> {
    if key.is_empty() || key.len() > 4096 || key.chars().any(char::is_control) {
        return Err(DisplayError::new("invalid Redis key").into());
    }
    Ok(())
}

pub async fn execute(
    state: &State,
    database: &DatabaseRecord,
    command: &str,
) -> Result<QueryOutput, anyhow::Error> {
    let arguments = tokenize(command)?;
    let Some((name, arguments)) = arguments.split_first() else {
        return Err(shared::response::DisplayError::new("Redis command cannot be empty").into());
    };
    let name = name.to_ascii_uppercase();
    assert_safe_command(&name)?;
    let started = Instant::now();
    let client = client(state, database).await?;
    let mut command = CommandBuilder::new(name.as_bytes());
    for argument in arguments {
        command = command.arg(argument);
    }
    let response: Value = client.send(command, Some(false)).await?;
    Ok(QueryOutput {
        columns: vec!["result".to_owned()],
        rows: vec![serde_json::json!({ "result": redis_value(response) })],
        affected_rows: None,
        elapsed_ms: started.elapsed().as_millis(),
        truncated: false,
    })
}

pub(in super::super) async fn client(
    state: &State,
    database: &DatabaseRecord,
) -> Result<ExclusiveClient, anyhow::Error> {
    let password = database.decrypted_password(state).await?;
    let mut config: Config = database.connection_uri(&password).parse()?;
    // Redis drops WATCH when the connection closes.
    config.reconnection = ReconnectionConfig::Custom(CustomReconnectionPolicy::new(|_| None));
    Ok(ExclusiveClient::connect(config).await?)
}

fn assert_safe_command(command: &str) -> Result<(), anyhow::Error> {
    const DENIED: &[&str] = &[
        "ACL",
        "AUTH",
        "BGREWRITEAOF",
        "BGSAVE",
        "CLIENT",
        "CLUSTER",
        "COMMAND",
        "CONFIG",
        "DEBUG",
        "EVAL",
        "EVALSHA",
        "FCALL",
        "FCALL_RO",
        "FUNCTION",
        "HELLO",
        "LATENCY",
        "MEMORY",
        "MIGRATE",
        "MODULE",
        "MONITOR",
        "PSYNC",
        "REPLICAOF",
        "RESTORE-ASKING",
        "SAVE",
        "SCRIPT",
        "SELECT",
        "SHUTDOWN",
        "SLAVEOF",
        "SYNC",
    ];
    if DENIED.contains(&command) {
        return Err(shared::response::DisplayError::new(
            "that Redis administrative command is not available in the database console",
        )
        .into());
    }
    Ok(())
}

fn tokenize(input: &str) -> Result<Vec<String>, anyhow::Error> {
    if input.len() > 1_048_576 {
        return Err(shared::response::DisplayError::new("Redis command is too large").into());
    }
    let mut arguments = Vec::new();
    let mut current = String::new();
    let mut quote = None;
    let mut escaped = false;
    let mut started = false;
    for character in input.chars() {
        if escaped {
            current.push(character);
            escaped = false;
            continue;
        }
        if character == '\\' {
            escaped = true;
            started = true;
            continue;
        }
        if let Some(delimiter) = quote {
            if character == delimiter {
                quote = None;
            } else {
                current.push(character);
            }
            continue;
        }
        if matches!(character, '\'' | '"') {
            quote = Some(character);
            started = true;
        } else if character.is_whitespace() {
            if started {
                arguments.push(std::mem::take(&mut current));
                started = false;
            }
        } else {
            current.push(character);
            started = true;
        }
    }
    if escaped || quote.is_some() {
        return Err(shared::response::DisplayError::new(
            "Redis command contains an unterminated quote or escape",
        )
        .into());
    }
    if started {
        arguments.push(current);
    }
    Ok(arguments)
}

fn redis_value(value: Value) -> serde_json::Value {
    match value {
        Value::SimpleString(value) => serde_json::Value::String(value),
        Value::Integer(value) => serde_json::Value::from(value),
        Value::Double(value) => serde_json::Value::from(value),
        Value::BulkString(value) => match String::from_utf8(value) {
            Ok(value) => serde_json::Value::String(value),
            Err(error) => serde_json::json!({
                "encoding": "base64",
                "data": base64::engine::general_purpose::STANDARD.encode(error.into_bytes()),
            }),
        },
        Value::Boolean(value) => serde_json::Value::Bool(value),
        Value::Array(values) | Value::Set(values) | Value::Push(values) => {
            serde_json::Value::Array(values.into_iter().map(redis_value).collect())
        }
        Value::Map(values) => serde_json::Value::Array(
            values
                .into_iter()
                .map(|(key, value)| serde_json::json!([redis_value(key), redis_value(value)]))
                .collect(),
        ),
        Value::Error(error) => serde_json::json!({ "error": error.to_string() }),
        Value::Null => serde_json::Value::Null,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_quoted_empty_arguments_and_escaped_whitespace_in_redis_console() {
        assert_eq!(tokenize(r#"SET "a key" ''"#).unwrap(), ["SET", "a key", ""]);
        assert_eq!(
            tokenize("SET key value\\ ").unwrap(),
            ["SET", "key", "value "]
        );
        assert!(tokenize("SET key 'unfinished").is_err());
    }

    #[test]
    fn normalizes_resp3_hashes_and_rejects_an_incomplete_list() {
        let hash = Value::Map(vec![(
            Value::SimpleString("name".to_owned()),
            Value::SimpleString("value".to_owned()),
        )]);
        assert_eq!(editable_value("hash", &hash), Some(json!({"name":"value"})));

        let values = (0..=MAX_VISUAL_ITEMS)
            .map(|value| Value::BulkString(value.to_string().into_bytes()))
            .collect();
        assert!(editable_value("list", &Value::Array(values)).is_none());
    }
}
