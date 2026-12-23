use serde_json::Value;
use std::collections::HashMap;
use toml_edit::{Datetime, Document, Item, Table, Value as TomlValue};

use super::{
    ConfigFormat, ParsedConfig,
    common::{field_at_path, path_id, replace_ranges},
};

pub fn parse(content: &str) -> anyhow::Result<ParsedConfig> {
    let document = Document::parse(content)?;
    let mut fields = Vec::new();
    visit_table(
        document.as_table(),
        &mut Vec::new(),
        &mut |path, _, value| {
            fields.push(field_at_path(path, value));
            Ok(())
        },
    )?;
    Ok(ParsedConfig {
        format: ConfigFormat::Toml,
        fields,
        warnings: Vec::new(),
    })
}

pub fn apply(content: &str, values: &HashMap<String, Value>) -> anyhow::Result<String> {
    let document = Document::parse(content)?;
    let mut edits = Vec::new();
    visit_table(
        document.as_table(),
        &mut Vec::new(),
        &mut |path, original, value| {
            let id = path_id(path);
            let Some(next) = values.get(&id).filter(|next| **next != value) else {
                return Ok(());
            };
            let Some(replacement) = json_to_toml(next, original, &id)? else {
                return Ok(());
            };

            let span = original
                .span()
                .ok_or_else(|| anyhow::anyhow!("Could not locate {id} in this file."))?;
            edits.push((span, replacement.to_string()));
            Ok(())
        },
    )?;
    replace_ranges(content, edits)
}

fn visit_table(
    table: &Table,
    path: &mut Vec<String>,
    visit: &mut impl FnMut(&[String], &TomlValue, Value) -> anyhow::Result<()>,
) -> anyhow::Result<()> {
    for (key, item) in table {
        path.push(key.to_string());
        match item {
            Item::Table(table) => visit_table(table, path, visit)?,
            Item::Value(original) => {
                if let Some(value) = toml_to_json(original) {
                    visit(path, original, value)?;
                }
            }
            Item::ArrayOfTables(_) | Item::None => {}
        }
        path.pop();
    }
    Ok(())
}

fn json_to_toml(
    value: &Value,
    original: &TomlValue,
    id: &str,
) -> anyhow::Result<Option<TomlValue>> {
    let replacement = match value {
        Value::String(text) if original.is_datetime() => {
            let date = text
                .parse::<Datetime>()
                .map_err(|error| anyhow::anyhow!("Invalid date or time for {id}. {error}"))?;
            TomlValue::from(date)
        }
        Value::String(text) => TomlValue::from(text.clone()),
        Value::Bool(flag) => TomlValue::from(*flag),
        Value::Number(number) => {
            if let Some(integer) = number.as_i64()
                && !original.is_float()
            {
                TomlValue::from(integer)
            } else {
                let float = number
                    .as_f64()
                    .ok_or_else(|| anyhow::anyhow!("Invalid number for {id}"))?;
                TomlValue::from(float)
            }
        }
        Value::Null | Value::Array(_) | Value::Object(_) => return Ok(None),
    };

    Ok(Some(replacement))
}

fn toml_to_json(value: &TomlValue) -> Option<Value> {
    match value {
        TomlValue::Boolean(value) => Some(Value::Bool(*value.value())),
        TomlValue::Integer(value) => Some(Value::Number((*value.value()).into())),
        TomlValue::Float(value) => serde_json::Number::from_f64(*value.value()).map(Value::Number),
        TomlValue::String(value) => Some(Value::String(value.value().clone())),
        TomlValue::Datetime(value) => Some(Value::String(value.value().to_string())),
        TomlValue::Array(_) | TomlValue::InlineTable(_) => None,
    }
}
