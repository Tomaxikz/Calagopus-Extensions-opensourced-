use serde_json::Value;
use std::collections::HashMap;

use super::{ConfigFormat, ParsedConfig, ParsedField, common::field_at_path};

pub fn parse(content: &str) -> Result<ParsedConfig, anyhow::Error> {
    let value: Value = serde_json::from_str(content)?;
    let mut fields = Vec::new();
    flatten_json(&value, &mut Vec::new(), &mut fields);

    if fields.is_empty() && matches!(value, Value::Array(_) | Value::Object(_)) {
        fields.push(field_at_path(&[], value));
    }

    Ok(ParsedConfig {
        format: ConfigFormat::Json,
        fields,
        warnings: Vec::new(),
    })
}

pub fn apply(content: &str, values: &HashMap<String, Value>) -> Result<String, anyhow::Error> {
    let mut value: Value = serde_json::from_str(content)?;

    let mut edits: Vec<_> = values
        .iter()
        .map(|(id, next)| (parse_json_path_id(id), next))
        .collect();
    // Update containers first so a more specific edit wins independently of hash map order.
    edits.sort_unstable_by_key(|(path, _)| path.len());
    let mut changed = false;
    for (path, next) in edits {
        if let Some(target) = json_value_at_path(&mut value, &path)
            && target != next
        {
            *target = next.clone();
            changed = true;
        }
    }

    if !changed {
        return Ok(content.to_owned());
    }
    Ok(format!("{}\n", serde_json::to_string_pretty(&value)?))
}

fn flatten_json(value: &Value, path: &mut Vec<String>, fields: &mut Vec<ParsedField>) {
    let root_container = path.is_empty() && (value.is_array() || value.is_object());
    if !root_container && !value.is_null() {
        fields.push(field_at_path(path, value.clone()));
    }

    match value {
        Value::Object(map) => {
            for (key, value) in map {
                path.push(key.clone());
                flatten_json(value, path, fields);
                path.pop();
            }
        }
        Value::Array(values) => {
            for (index, value) in values.iter().enumerate() {
                path.push(index.to_string());
                flatten_json(value, path, fields);
                path.pop();
            }
        }
        _ => {}
    }
}

fn parse_json_path_id(id: &str) -> Vec<String> {
    if id.is_empty() {
        return Vec::new();
    }

    if !id.starts_with('/') {
        return id.split('.').map(str::to_string).collect();
    }

    id.split('/')
        .skip(1)
        .map(|part| part.replace("~1", "/").replace("~0", "~"))
        .collect()
}

fn json_value_at_path<'a>(mut value: &'a mut Value, path: &[String]) -> Option<&'a mut Value> {
    for key in path {
        value = match value {
            Value::Object(map) => map.get_mut(key)?,
            Value::Array(items) => items.get_mut(key.parse::<usize>().ok()?)?,
            _ => return None,
        };
    }
    Some(value)
}
