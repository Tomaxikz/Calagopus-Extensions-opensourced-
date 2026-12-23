use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::HashMap, path::Path};
use utoipa::ToSchema;

mod common;
mod json;
mod key_value;
mod toml;
mod yaml;

#[derive(ToSchema, Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ConfigFormat {
    Env,
    Json,
    Properties,
    Toml,
    Yaml,
}

#[derive(ToSchema, Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FieldKind {
    Boolean,
    Number,
    Object,
    Text,
    LongText,
}

#[derive(ToSchema, Serialize, Deserialize, Clone, Debug)]
pub struct ParsedField {
    pub id: String,
    pub path: Vec<String>,
    pub label: String,
    pub kind: FieldKind,
    #[schema(value_type = serde_json::Value)]
    pub value: Value,
    pub line: Option<usize>,
}

#[derive(ToSchema, Serialize, Deserialize, Clone, Debug)]
pub struct ParsedConfig {
    pub format: ConfigFormat,
    pub fields: Vec<ParsedField>,
    pub warnings: Vec<String>,
}

pub fn supported_format(path: &str) -> Option<ConfigFormat> {
    let file_name = Path::new(path)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(path)
        .to_ascii_lowercase();

    if file_name.ends_with(".env") {
        return Some(ConfigFormat::Env);
    }

    match Path::new(&file_name)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
    {
        "cfg" | "properties" => Some(ConfigFormat::Properties),
        "json" => Some(ConfigFormat::Json),
        "toml" => Some(ConfigFormat::Toml),
        "yaml" | "yml" => Some(ConfigFormat::Yaml),
        _ => None,
    }
}

pub fn parse_config(path: &str, content: &str) -> Result<ParsedConfig, anyhow::Error> {
    let format =
        supported_format(path).ok_or_else(|| anyhow::anyhow!("unsupported config file type"))?;

    match format {
        ConfigFormat::Json => json::parse(content),
        ConfigFormat::Env | ConfigFormat::Properties => Ok(key_value::parse(content, format)),
        ConfigFormat::Toml => toml::parse(content),
        ConfigFormat::Yaml => yaml::parse(content),
    }
}

pub fn apply_config_values(
    path: &str,
    content: &str,
    values: &HashMap<String, Value>,
) -> Result<String, anyhow::Error> {
    let format =
        supported_format(path).ok_or_else(|| anyhow::anyhow!("unsupported config file type"))?;

    match format {
        ConfigFormat::Json => json::apply(content, values),
        ConfigFormat::Env | ConfigFormat::Properties => {
            Ok(key_value::apply(content, values, format))
        }
        ConfigFormat::Toml => toml::apply(content, values),
        ConfigFormat::Yaml => yaml::apply(content, values),
    }
}

#[cfg(test)]
mod tests;
