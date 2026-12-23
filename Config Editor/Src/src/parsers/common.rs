use serde_json::Value;
use std::ops::Range;

use super::{FieldKind, ParsedField};

pub fn field_at_path(path: &[String], value: Value) -> ParsedField {
    ParsedField {
        id: path_id(path),
        path: path.to_vec(),
        label: path.last().cloned().unwrap_or_else(|| "Root".into()),
        kind: value_kind(&value),
        value,
        line: None,
    }
}

// Use the parser's original byte ranges. Earlier replacements can change the length of the file.
pub fn replace_ranges(
    content: &str,
    mut edits: Vec<(Range<usize>, String)>,
) -> anyhow::Result<String> {
    edits.sort_unstable_by_key(|(range, _)| range.start);
    let mut output = String::with_capacity(content.len());
    let mut cursor = 0;
    for (range, value) in edits {
        anyhow::ensure!(
            cursor <= range.start && content.get(range.clone()).is_some(),
            "Could not locate a field in the original file. Open it in the text editor."
        );
        output.push_str(&content[cursor..range.start]);
        output.push_str(&value);
        cursor = range.end;
    }
    output.push_str(&content[cursor..]);
    Ok(output)
}

pub fn value_kind(value: &Value) -> FieldKind {
    match value {
        Value::Bool(_) => FieldKind::Boolean,
        Value::Number(_) => FieldKind::Number,
        Value::String(value) if value.len() > 80 || value.contains('\n') => FieldKind::LongText,
        Value::String(_) => FieldKind::Text,
        _ => FieldKind::Object,
    }
}

pub fn path_id(path: &[String]) -> String {
    path.iter().fold(String::new(), |mut id, part| {
        id.push('/');
        id.push_str(&part.replace('~', "~0").replace('/', "~1"));
        id
    })
}
