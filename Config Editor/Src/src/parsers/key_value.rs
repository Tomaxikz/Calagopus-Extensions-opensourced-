use serde_json::Value;
use std::collections::HashMap;

use super::{ConfigFormat, ParsedConfig, ParsedField, common::value_kind};

pub fn parse(content: &str, format: ConfigFormat) -> ParsedConfig {
    let fields = content
        .lines()
        .enumerate()
        .filter_map(|(index, line)| {
            let (key, raw) = split_field(line, format)?;
            let value = parse_scalar(value_token(raw, format));
            let line = index + 1;
            Some(ParsedField {
                id: format!("{key}@{line}"),
                path: vec![key.to_string()],
                label: key.to_string(),
                kind: value_kind(&value),
                value,
                line: Some(line),
            })
        })
        .collect();
    ParsedConfig {
        format,
        fields,
        warnings: Vec::new(),
    }
}

pub fn apply(content: &str, values: &HashMap<String, Value>, format: ConfigFormat) -> String {
    let mut output = String::with_capacity(content.len());
    for (index, line) in content.split_inclusive('\n').enumerate() {
        let Some((key, raw)) = split_field(line, format) else {
            output.push_str(line);
            continue;
        };
        let id = format!("{key}@{}", index + 1);
        let token = value_token(raw, format);
        let Some(next) = values.get(&id).filter(|next| **next != parse_scalar(token)) else {
            output.push_str(line);
            continue;
        };

        let start = line.len() - raw.len();
        let suffix = &raw[token.len()..];
        output.push_str(&line[..start]);
        output.push_str(&serialize_value(next, token, format));
        if suffix.starts_with('#') {
            output.push(' ');
        }
        output.push_str(suffix);
    }
    output
}

fn split_field(line: &str, format: ConfigFormat) -> Option<(&str, &str)> {
    let mut line = line.trim_start();
    if line.starts_with(['#', '!']) {
        return None;
    }
    if format == ConfigFormat::Env {
        line = line.strip_prefix("export ").unwrap_or(line);
    }
    let mut chars = line.char_indices();
    while let Some((index, ch)) = chars.next() {
        if ch == '=' || (ch == ':' && format == ConfigFormat::Properties) {
            let key = line[..index].trim();
            let raw = line[index + 1..].trim_start_matches([' ', '\t']);
            return (!key.is_empty()).then_some((key, raw));
        }
        if ch == '\\' && format == ConfigFormat::Properties {
            chars.next();
        }
    }
    None
}

fn value_token(input: &str, format: ConfigFormat) -> &str {
    if format == ConfigFormat::Properties {
        return input.trim_end();
    }
    let mut quote = None;
    let mut chars = input.char_indices();
    while let Some((index, ch)) = chars.next() {
        match (quote, ch) {
            (Some('"'), '\\') => {
                chars.next();
            }
            (Some(open), close) if open == close => quote = None,
            (None, '\'' | '"') if index == 0 || input[..index].ends_with(char::is_whitespace) => {
                quote = Some(ch);
            }
            (None, '#') if index == 0 || input[..index].ends_with(char::is_whitespace) => {
                return input[..index].trim_end();
            }
            _ => {}
        }
    }
    input.trim_end()
}

fn parse_scalar(raw: &str) -> Value {
    if let Some(text) = raw.strip_prefix('"').and_then(|s| s.strip_suffix('"')) {
        return Value::String(unescape_double_quoted(text));
    }
    if let Some(text) = raw.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')) {
        return Value::String(text.replace("''", "'"));
    }

    match raw.to_ascii_lowercase().as_str() {
        "true" | "yes" | "on" => return Value::Bool(true),
        "false" | "no" | "off" => return Value::Bool(false),
        _ => {}
    }
    if let Ok(number) = raw.parse::<i64>() {
        return Value::Number(number.into());
    }
    if let Ok(number) = raw.parse::<f64>()
        && let Some(number) = serde_json::Number::from_f64(number)
    {
        return Value::Number(number);
    }
    Value::String(raw.to_string())
}

fn serialize_value(value: &Value, original: &str, format: ConfigFormat) -> String {
    let Value::String(text) = value else {
        return value.to_string();
    };
    let multiline = text.contains(['\r', '\n']);
    if original.starts_with('\'') && original.ends_with('\'') && !multiline {
        return format!("'{}'", text.replace('\'', "''"));
    }
    let quoted = original.starts_with('"') && original.ends_with('"');
    if quoted
        || format == ConfigFormat::Env
            && (multiline
                || text.trim() != text
                || text.contains(['#', '\'', '"'])
                || parse_scalar(text) != *value)
    {
        return format!("\"{}\"", escape_double_quoted(text));
    }
    text.replace('\r', "\\r").replace('\n', "\\n")
}

fn unescape_double_quoted(value: &str) -> String {
    let mut result = String::with_capacity(value.len());
    let mut chars = value.chars();

    while let Some(ch) = chars.next() {
        if ch != '\\' {
            result.push(ch);
            continue;
        }

        match chars.next() {
            Some('n') => result.push('\n'),
            Some('r') => result.push('\r'),
            Some('t') => result.push('\t'),
            Some('"') => result.push('"'),
            Some('\\') => result.push('\\'),
            Some(other) => {
                result.push('\\');
                result.push(other);
            }
            None => result.push('\\'),
        }
    }

    result
}

fn escape_double_quoted(value: &str) -> String {
    value
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', "\\n")
        .replace('\r', "\\r")
        .replace('\t', "\\t")
}
