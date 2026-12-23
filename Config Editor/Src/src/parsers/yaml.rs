use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    ops::Range,
    str::FromStr,
};
use yaml_edit::{ScalarValue, YamlFile, YamlNode};

use super::{
    ConfigFormat, ParsedConfig, ParsedField,
    common::{field_at_path, replace_ranges},
};

pub fn parse(content: &str) -> anyhow::Result<ParsedConfig> {
    let fields = document_fields(content)?
        .into_iter()
        .map(|field| field.parsed)
        .collect();
    Ok(ParsedConfig {
        format: ConfigFormat::Yaml,
        fields,
        warnings: Vec::new(),
    })
}

pub fn apply(content: &str, values: &HashMap<String, Value>) -> anyhow::Result<String> {
    let fields = document_fields(content)?;
    let mut edited = HashSet::new();
    let mut edits = Vec::new();
    for field in &fields {
        let id = &field.parsed.id;
        let Some(next) = values.get(id) else {
            continue;
        };
        anyhow::ensure!(
            edited.insert(id),
            "The key {id} appears more than once. Edit it in the text editor."
        );
        if next == &field.parsed.value {
            continue;
        }
        let raw = &content[field.span.clone()];
        let replacement = match next {
            Value::String(text) => match &field.block {
                Some(block) => block.render(text),
                None => inline_string(raw, text),
            },
            Value::Number(_) | Value::Bool(_) if field.block.is_none() => next.to_string(),
            _ => continue,
        };
        let replacement = if raw.is_empty() {
            format!(" {replacement}")
        } else {
            replacement
        };
        edits.push((field.span.clone(), replacement));
    }
    replace_ranges(content, edits)
}

struct Field<'a> {
    parsed: ParsedField,
    span: Range<usize>,
    block: Option<Block<'a>>,
}

fn document_fields(content: &str) -> anyhow::Result<Vec<Field<'_>>> {
    let fields = read_fields(content, content)?;
    // yaml-edit can absorb a sibling after an empty block, or stop inside an explicitly indented block.
    // Mask only these values at the same byte offsets so the parser can see the real neighboring keys.
    let mut masked = None;
    for field in &fields {
        if field.block.as_ref().is_some_and(|block| block.needs_mask) {
            let mut span = field.span.clone();
            if content[span.clone()].ends_with('\n') {
                span.end -= 1;
            }

            let placeholder = format!("x{}", " ".repeat(span.len() - 1));
            let source = masked.get_or_insert_with(|| content.to_owned());
            source.replace_range(span, &placeholder);
        }
    }
    match masked {
        Some(source) => read_fields(content, &source),
        None => Ok(fields),
    }
}

fn read_fields<'a>(content: &'a str, source: &str) -> anyhow::Result<Vec<Field<'a>>> {
    let yaml = YamlFile::from_str(source)?;
    let mut fields = Vec::new();
    if let Some(document) = yaml.document() {
        let root = document
            .as_mapping()
            .map(YamlNode::Mapping)
            .or_else(|| document.as_sequence().map(YamlNode::Sequence));
        if let Some(root) = root {
            collect_node(content, root, &mut Vec::new(), &mut fields, None)?;
        }
    }
    Ok(fields)
}

fn collect_node<'a>(
    content: &'a str,
    node: YamlNode,
    path: &mut Vec<String>,
    fields: &mut Vec<Field<'a>>,
    key_end: Option<usize>,
) -> anyhow::Result<()> {
    match node {
        YamlNode::Mapping(mapping) => {
            for (key, value) in mapping.iter() {
                let Some(key) = key.as_scalar() else { continue };
                path.push(key.as_string());
                collect_node(
                    content,
                    value,
                    path,
                    fields,
                    Some(key.byte_range().end as usize),
                )?;
                path.pop();
            }
        }
        YamlNode::Sequence(sequence) => {
            for (index, item) in sequence.values().enumerate() {
                path.push(index.to_string());
                collect_node(content, item, path, fields, None)?;
                path.pop();
            }
        }
        YamlNode::Scalar(scalar) => {
            let range = scalar.byte_range();
            let mut span = range.start as usize..range.end as usize;
            let raw = content
                .get(span.clone())
                .ok_or_else(|| anyhow::anyhow!("Invalid YAML field position."))?;
            // yaml-edit places an empty value after the comment and newline, before the next key.
            if raw.is_empty()
                && let Some(start) = key_end
            {
                let Some(colon) = content.get(start..span.start).and_then(|gap| gap.find(':'))
                else {
                    return Ok(());
                };
                let insert = start + colon + 1;
                span = insert..insert;
            }
            let (value, block) = if raw.starts_with(['|', '>']) {
                let block = Block::read(&content[..span.start], &content[span.start..], raw);
                span.end = span.start + block.header.len() + block.body.len();
                (Value::String(block.text()), Some(block))
            } else {
                (scalar_value(ScalarValue::from_scalar(&scalar)), None)
            };
            fields.push(Field {
                parsed: field_at_path(path, value),
                span,
                block,
            });
        }
        YamlNode::Alias(_) | YamlNode::TaggedNode(_) => {}
    }
    Ok(())
}

fn scalar_value(scalar: ScalarValue) -> Value {
    if let Some(value) = scalar.to_bool() {
        return Value::Bool(value);
    }
    if let Some(value) = scalar.to_i64() {
        return Value::Number(value.into());
    }
    if let Some(value) = scalar.to_f64().and_then(serde_json::Number::from_f64) {
        return Value::Number(value);
    }
    Value::String(scalar.value().to_owned())
}

fn inline_string(raw: &str, text: &str) -> String {
    if raw.starts_with('"') || text.contains(char::is_control) {
        return Value::from(text).to_string();
    }
    // Punctuation can start a tag, a date or another element in a flow collection.
    let plain = text
        .chars()
        .all(|ch| ch.is_alphanumeric() || matches!(ch, '.' | '_' | ' '));
    if plain && !raw.starts_with('\'') && text != "..." {
        return ScalarValue::string(text).to_yaml_string();
    }
    format!("'{}'", text.replace('\'', "''"))
}

struct Block<'a> {
    header: &'a str,
    style: &'a str,
    body: &'a str,
    indent: usize,
    parent: usize,
    needs_mask: bool,
}

impl<'a> Block<'a> {
    fn read(prefix: &str, source: &'a str, raw: &str) -> Self {
        let line = prefix.rsplit('\n').next().unwrap_or_default();
        let mut key = line.trim_start();
        if let Some(after_dash) = key.strip_prefix("- ")
            && !after_dash.trim_start().is_empty()
        {
            key = after_dash.trim_start();
        }
        let parent = line.len() - key.len();

        let header = source.split_inclusive('\n').next().unwrap_or(source);
        let style = header.split_whitespace().next().unwrap_or_default();
        let mut indent = style
            .chars()
            .find_map(|ch| ch.to_digit(10))
            .map(|width| parent + width as usize);
        let body = &source[header.len()..];
        let mut end = 0;
        let mut cursor = 0;
        // A scalar span can include dedented comments or even the key after an empty block.
        for line in body.split_inclusive('\n') {
            cursor += line.len();
            if line.trim().is_empty() {
                if style.contains('+') {
                    end = cursor;
                }
                continue;
            }
            let spaces = line.len() - line.trim_start_matches(' ').len();
            if spaces <= parent || spaces < *indent.get_or_insert(spaces) {
                break;
            }
            end = cursor;
        }
        let block_len = header.len() + end;
        let needs_mask = raw.len() < block_len
            || raw[block_len..].lines().any(|line| {
                let line = line.trim_start();
                !line.is_empty() && !line.starts_with('#')
            });

        Self {
            header,
            style,
            body: &body[..end],
            indent: indent.unwrap_or(parent + 2),
            parent,
            needs_mask,
        }
    }

    fn text(&self) -> String {
        let mut result = String::new();
        let mut breaks = 0;
        let mut previous_indented = false;
        for line in self.body.lines() {
            let text = line.get(self.indent..).unwrap_or_default();
            if text.is_empty() {
                breaks += 1;
                continue;
            }

            // Fold a single break to a space, except beside more-indented text.
            let indented = text.starts_with([' ', '\t']);
            if self.style.starts_with('>') && !result.is_empty() && !previous_indented && !indented
            {
                if breaks == 1 {
                    result.push(' ');
                }
                breaks -= 1;
            }
            result.extend(std::iter::repeat_n('\n', breaks));
            result.push_str(text);
            previous_indented = indented;
            breaks = 1;
        }
        if self.style.contains('+') {
            let trailing = breaks.saturating_sub(usize::from(!self.body.ends_with('\n')));
            result.extend(std::iter::repeat_n('\n', trailing));
        } else if !self.style.contains('-') && !result.is_empty() && self.body.ends_with('\n') {
            result.push('\n');
        }
        result
    }

    fn render(&self, text: &str) -> String {
        let eol = if self.header.ends_with("\r\n") {
            "\r\n"
        } else {
            "\n"
        };
        let mut result = self.header.trim_end_matches(['\r', '\n']).to_string();
        if result.starts_with('>') && text.trim_end_matches('\n').contains('\n') {
            result.replace_range(..1, "|");
        }
        let mut indent = self.indent;
        if text.trim_start_matches('\n').starts_with(' ')
            && !self.style.contains(|ch: char| ch.is_ascii_digit())
        {
            // With implicit indentation, leading spaces in the first line would disappear.
            result.insert(1, '2');
            indent = self.parent + 2;
        }
        let indent = " ".repeat(indent);
        for line in text.lines() {
            result.push_str(eol);
            result.push_str(&indent);
            result.push_str(line);
        }
        if self.body.ends_with('\n') || self.body.is_empty() && self.header.ends_with('\n') {
            result.push_str(eol);
        }
        result
    }
}
