use super::{
    DocError, numfmt,
    sheet::{cell_name, parse_range},
    xml::{Element, Node, XmlDoc},
};
use serde::Deserialize;
use std::collections::HashMap;
use utoipa::ToSchema;

#[derive(Deserialize, ToSchema, Clone, Debug, PartialEq)]
pub struct BorderPatch {
    pub style: String,
    #[serde(default)]
    pub color: Option<String>,
}

#[derive(Deserialize, ToSchema, Clone, Debug, Default, PartialEq)]
pub struct StylePatch {
    #[serde(default)]
    pub clear: Option<bool>,
    #[serde(default)]
    pub bold: Option<bool>,
    #[serde(default)]
    pub italic: Option<bool>,
    #[serde(default)]
    pub underline: Option<bool>,
    #[serde(default)]
    pub strike: Option<bool>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub fill: Option<String>,
    #[serde(default)]
    pub size: Option<f32>,
    #[serde(default)]
    pub font: Option<String>,
    #[serde(default)]
    pub align: Option<String>,
    #[serde(default)]
    pub valign: Option<String>,
    #[serde(default)]
    pub wrap: Option<bool>,
    #[serde(default)]
    pub num_format: Option<String>,
    #[serde(default)]
    pub border_top: Option<BorderPatch>,
    #[serde(default)]
    pub border_right: Option<BorderPatch>,
    #[serde(default)]
    pub border_bottom: Option<BorderPatch>,
    #[serde(default)]
    pub border_left: Option<BorderPatch>,
}

impl StylePatch {
    fn touches_font(&self) -> bool {
        self.bold.is_some()
            || self.italic.is_some()
            || self.underline.is_some()
            || self.strike.is_some()
            || self.color.is_some()
            || self.size.is_some()
            || self.font.is_some()
    }

    fn touches_border(&self) -> bool {
        self.border_top.is_some()
            || self.border_right.is_some()
            || self.border_bottom.is_some()
            || self.border_left.is_some()
    }

    fn touches_alignment(&self) -> bool {
        self.align.is_some() || self.valign.is_some() || self.wrap.is_some()
    }
}

#[derive(Deserialize, ToSchema, Clone, Debug)]
pub struct CellFormat {
    pub sheet: usize,
    pub row: u32,
    pub col: u32,
    pub set: StylePatch,
}

#[derive(Deserialize, ToSchema, Clone, Debug)]
pub struct MergeEdit {
    pub sheet: usize,
    pub range: [u32; 4],
    pub merge: bool,
}

#[derive(Deserialize, ToSchema, Clone, Debug)]
pub struct SizeEdit {
    pub sheet: usize,
    #[serde(default)]
    pub col: Option<u32>,
    #[serde(default)]
    pub row: Option<u32>,
    pub size: f32,
}

fn insert_ordered(parent: &mut Element, element: Element, before: &[&str]) -> usize {
    let position = parent
        .children
        .iter()
        .rposition(|node| matches!(node, Node::Element(child) if before.contains(&child.local())))
        .map_or(0, |position| position + 1);
    parent.children.insert(position, Node::Element(element));
    position
}

fn argb(hex: &str) -> String {
    format!("FF{}", hex.trim_start_matches('#').to_uppercase())
}

fn valid_hex(hex: &str) -> bool {
    let hex = hex.trim_start_matches('#');
    hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit())
}

const FONT_ORDER: [&str; 15] = [
    "b",
    "i",
    "strike",
    "condense",
    "extend",
    "outline",
    "shadow",
    "u",
    "vertAlign",
    "sz",
    "color",
    "name",
    "family",
    "charset",
    "scheme",
];
const BORDER_ORDER: [&str; 9] = [
    "start",
    "end",
    "left",
    "right",
    "top",
    "bottom",
    "diagonal",
    "vertical",
    "horizontal",
];
const XF_ORDER: [&str; 3] = ["alignment", "protection", "extLst"];
const STYLESHEET_ORDER: [&str; 11] = [
    "numFmts",
    "fonts",
    "fills",
    "borders",
    "cellStyleXfs",
    "cellXfs",
    "cellStyles",
    "dxfs",
    "tableStyles",
    "colors",
    "extLst",
];

pub struct StyleBook {
    pub doc: XmlDoc,
    prefix: String,
    derived: HashMap<(usize, String), usize>,
    pub changed: bool,
}

impl StyleBook {
    pub fn new(doc: XmlDoc) -> Self {
        let prefix = doc.root.namespace_prefix();
        Self {
            doc,
            prefix,
            derived: HashMap::new(),
            changed: false,
        }
    }

    pub fn empty() -> Self {
        let doc = super::xml::parse(
            br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>"#,
        )
        .expect("built-in stylesheet parses");
        Self::new(doc)
    }

    fn name(&self, local: &str) -> String {
        format!("{}{local}", self.prefix)
    }

    fn list_mut(&mut self, local: &str) -> &mut Element {
        if self.doc.root.child(local).is_none() {
            let element = Element::new(self.name(local));
            let position = STYLESHEET_ORDER
                .iter()
                .position(|name| *name == local)
                .unwrap_or(0);
            insert_ordered(&mut self.doc.root, element, &STYLESHEET_ORDER[..position]);
        }
        self.doc.root.child_mut(local).expect("just inserted")
    }

    fn items(&self, list: &str, item: &str) -> Vec<Element> {
        self.doc
            .root
            .child(list)
            .map(|list| list.children_named(item).cloned().collect())
            .unwrap_or_default()
    }

    fn intern(&mut self, list: &str, item: Element) -> usize {
        let serialized = serialize_element(&item);
        let items = self.items(list, item.local());
        if let Some(index) = items
            .iter()
            .position(|existing| serialize_element(existing) == serialized)
        {
            return index;
        }
        let local = item.local().to_string();
        let list_element = self.list_mut(list);
        list_element.children.push(Node::Element(item));
        let count = list_element.children_named(&local).count();
        list_element.set_attr("count", count.to_string());
        self.changed = true;
        count - 1
    }

    fn number_format_id(&mut self, code: &str) -> u32 {
        if code.eq_ignore_ascii_case("general") || code.is_empty() {
            return 0;
        }
        for id in 0..50 {
            if numfmt::builtin_format(id) == Some(code) {
                return id;
            }
        }
        let formats = self.items("numFmts", "numFmt");
        if let Some(existing) = formats
            .iter()
            .find(|format| format.attr("formatCode") == Some(code))
            && let Some(id) = existing.attr("numFmtId").and_then(|id| id.parse().ok())
        {
            return id;
        }
        let id = formats
            .iter()
            .filter_map(|format| {
                format
                    .attr("numFmtId")
                    .and_then(|id| id.parse::<u32>().ok())
            })
            .max()
            .map_or(164, |max| (max + 1).max(164));
        let mut format = Element::new(self.name("numFmt"));
        format.set_attr("numFmtId", id.to_string());
        format.set_attr("formatCode", code);
        self.intern("numFmts", format);
        id
    }

    fn derive_font(&mut self, base: usize, patch: &StylePatch) -> usize {
        let mut font = self
            .items("fonts", "font")
            .get(base)
            .cloned()
            .unwrap_or_else(|| Element::new(self.name("font")));
        let prefix = self.prefix.clone();
        let set_flag =
            |font: &mut Element, local: &str, value: Option<bool>, on: Option<(&str, &str)>| {
                let Some(value) = value else { return };
                font.children
                    .retain(|node| !matches!(node, Node::Element(element) if element.is(local)));
                if value {
                    let mut element = Element::new(format!("{prefix}{local}"));
                    if let Some((key, val)) = on {
                        element.set_attr(key, val);
                    }
                    font.children.push(Node::Element(element));
                }
            };
        set_flag(&mut font, "b", patch.bold, None);
        set_flag(&mut font, "i", patch.italic, None);
        set_flag(&mut font, "u", patch.underline, None);
        set_flag(&mut font, "strike", patch.strike, None);
        let replace = |font: &mut Element, local: &str, value: Option<Element>| {
            font.children
                .retain(|node| !matches!(node, Node::Element(element) if element.is(local)));
            if let Some(element) = value {
                font.children.push(Node::Element(element));
            }
        };
        if let Some(size) = patch.size {
            let mut element = Element::new(self.name("sz"));
            element.set_attr("val", trim_number(size.clamp(1.0, 409.0)));
            replace(&mut font, "sz", Some(element));
        }
        if let Some(color) = &patch.color {
            let element = valid_hex(color).then(|| {
                let mut element = Element::new(self.name("color"));
                element.set_attr("rgb", argb(color));
                element
            });
            replace(&mut font, "color", element);
        }
        if let Some(name) = patch.font.as_ref().filter(|name| !name.trim().is_empty()) {
            let mut element = Element::new(self.name("name"));
            element.set_attr("val", name.trim());
            replace(&mut font, "name", Some(element));
            replace(&mut font, "scheme", None);
            replace(&mut font, "family", None);
        }
        font.sort_children(&FONT_ORDER);
        self.intern("fonts", font)
    }

    fn derive_fill(&mut self, fill: &str) -> usize {
        if !valid_hex(fill) {
            return 0;
        }
        let mut fg = Element::new(self.name("fgColor"));
        fg.set_attr("rgb", argb(fill));
        let mut bg = Element::new(self.name("bgColor"));
        bg.set_attr("indexed", "64");
        let mut pattern = Element::new(self.name("patternFill"));
        pattern.set_attr("patternType", "solid");
        pattern.children = vec![Node::Element(fg), Node::Element(bg)];
        let mut element = Element::new(self.name("fill"));
        element.children.push(Node::Element(pattern));
        self.intern("fills", element)
    }

    fn derive_border(&mut self, base: usize, patch: &StylePatch) -> usize {
        let mut border = self
            .items("borders", "border")
            .get(base)
            .cloned()
            .unwrap_or_else(|| Element::new(self.name("border")));
        for (local, side) in [
            ("top", &patch.border_top),
            ("right", &patch.border_right),
            ("bottom", &patch.border_bottom),
            ("left", &patch.border_left),
        ] {
            let Some(side) = side else { continue };
            border.children.retain(|node| {
                !matches!(node, Node::Element(element) if element.is(local) || (local == "left" && element.is("start")) || (local == "right" && element.is("end")))
            });
            let mut element = Element::new(self.name(local));
            if side.style != "none" {
                element.set_attr("style", side.style.as_str());
                let mut color = Element::new(self.name("color"));
                match side.color.as_deref().filter(|color| valid_hex(color)) {
                    Some(hex) => color.set_attr("rgb", argb(hex)),
                    None => color.set_attr("auto", "1"),
                }
                element.children.push(Node::Element(color));
            }
            border.children.push(Node::Element(element));
        }
        for local in ["left", "right", "top", "bottom", "diagonal"] {
            let present = border.children.iter().any(|node| {
                matches!(node, Node::Element(element) if element.is(local) || (local == "left" && element.is("start")) || (local == "right" && element.is("end")))
            });
            if !present {
                border
                    .children
                    .push(Node::Element(Element::new(self.name(local))));
            }
        }
        border.sort_children(&BORDER_ORDER);
        self.intern("borders", border)
    }

    pub fn derive(&mut self, base: usize, patch: &StylePatch) -> usize {
        let base = if patch.clear == Some(true) { 0 } else { base };
        let key = (base, format!("{patch:?}"));
        if let Some(&index) = self.derived.get(&key) {
            return index;
        }
        let xfs = self.items("cellXfs", "xf");
        let mut xf = xfs.get(base).or(xfs.first()).cloned().unwrap_or_else(|| {
            let mut xf = Element::new(self.name("xf"));
            for key in ["numFmtId", "fontId", "fillId", "borderId", "xfId"] {
                xf.set_attr(key, "0");
            }
            xf
        });
        let index_of = |xf: &Element, key: &str| {
            xf.attr(key)
                .and_then(|value| value.parse::<usize>().ok())
                .unwrap_or(0)
        };

        if patch.touches_font() {
            let font = self.derive_font(index_of(&xf, "fontId"), patch);
            xf.set_attr("fontId", font.to_string());
            xf.set_attr("applyFont", "1");
        }
        if let Some(fill) = &patch.fill {
            let fill = self.derive_fill(fill);
            xf.set_attr("fillId", fill.to_string());
            xf.set_attr("applyFill", "1");
        }
        if patch.touches_border() {
            let border = self.derive_border(index_of(&xf, "borderId"), patch);
            xf.set_attr("borderId", border.to_string());
            xf.set_attr("applyBorder", "1");
        }
        if let Some(code) = &patch.num_format {
            let id = self.number_format_id(code);
            xf.set_attr("numFmtId", id.to_string());
            xf.set_attr("applyNumberFormat", "1");
        }
        if patch.touches_alignment() {
            if xf.child("alignment").is_none() {
                xf.children
                    .push(Node::Element(Element::new(self.name("alignment"))));
            }
            let alignment = xf.child_mut("alignment").expect("just added");
            if let Some(align) = &patch.align {
                if align.is_empty() || align == "general" {
                    alignment.remove_attr("horizontal");
                } else {
                    alignment.set_attr("horizontal", align.as_str());
                }
            }
            if let Some(valign) = &patch.valign {
                if valign.is_empty() || valign == "bottom" {
                    alignment.remove_attr("vertical");
                } else {
                    alignment.set_attr("vertical", valign.as_str());
                }
            }
            if let Some(wrap) = patch.wrap {
                if wrap {
                    alignment.set_attr("wrapText", "1");
                } else {
                    alignment.remove_attr("wrapText");
                }
            }
            xf.set_attr("applyAlignment", "1");
            xf.sort_children(&XF_ORDER);
        }
        let index = self.intern("cellXfs", xf);
        self.derived.insert(key, index);
        index
    }
}

fn trim_number(value: f32) -> String {
    let text = format!("{value:.2}");
    text.trim_end_matches('0').trim_end_matches('.').to_string()
}

fn serialize_element(element: &Element) -> String {
    let doc = XmlDoc {
        prolog: Vec::new(),
        root: element.clone(),
    };
    String::from_utf8(super::xml::serialize(&doc)).unwrap_or_default()
}

pub(super) fn cell_position(cell: &Element) -> Option<(u32, u32)> {
    cell.attr("r").and_then(super::sheet::parse_cell_name)
}

pub fn row_mut<'a>(data: &'a mut Element, prefix: &str, row: u32) -> &'a mut Element {
    let number = row + 1;
    let row_number = |element: &Element| {
        element
            .attr("r")
            .and_then(|value| value.parse::<u32>().ok())
    };
    let position = match data
        .child_index(|element| element.is("row") && row_number(element) == Some(number))
    {
        Some(position) => position,
        None => {
            let position = data
                .child_index(|element| {
                    element.is("row") && row_number(element).is_some_and(|r| r > number)
                })
                .unwrap_or(data.children.len());
            let mut element = Element::new(format!("{prefix}row"));
            element.set_attr("r", number.to_string());
            data.children.insert(position, Node::Element(element));
            position
        }
    };
    let Node::Element(element) = &mut data.children[position] else {
        unreachable!("row positions point at elements")
    };
    element.remove_attr("spans");
    element
}

pub(super) fn cell_index(row_element: &Element, row: u32, col: u32) -> Option<usize> {
    row_element.child_index(|element| element.is("c") && cell_position(element) == Some((row, col)))
}

pub(super) fn insert_cell(row: &mut Element, col: u32, cell: Element) -> usize {
    let position = row
        .child_index(|element| {
            element.is("c") && cell_position(element).is_some_and(|(_, c)| c > col)
        })
        .or_else(|| row.child_index(|element| element.is("extLst")))
        .unwrap_or(row.children.len());

    row.children.insert(position, Node::Element(cell));
    position
}

fn cell_mut<'a>(data: &'a mut Element, prefix: &str, row: u32, col: u32) -> &'a mut Element {
    let row_element = row_mut(data, prefix, row);
    let position = cell_index(row_element, row, col).unwrap_or_else(|| {
        let mut cell = Element::new(format!("{prefix}c"));
        cell.set_attr("r", cell_name(row, col));
        insert_cell(row_element, col, cell)
    });

    let Node::Element(cell) = &mut row_element.children[position] else {
        unreachable!("cell positions point at elements")
    };
    cell
}

const WORKSHEET_BEFORE_SHEET_DATA: [&str; 5] = [
    "sheetPr",
    "dimension",
    "sheetViews",
    "sheetFormatPr",
    "cols",
];
const WORKSHEET_BEFORE_MERGES: [&str; 14] = [
    "sheetPr",
    "dimension",
    "sheetViews",
    "sheetFormatPr",
    "cols",
    "sheetData",
    "sheetCalcPr",
    "sheetProtection",
    "protectedRanges",
    "scenarios",
    "autoFilter",
    "sortState",
    "dataConsolidate",
    "customSheetViews",
];

pub fn ensure_sheet_data(root: &mut Element) -> String {
    let prefix = root.namespace_prefix();
    if root.child("sheetData").is_none() {
        insert_ordered(
            root,
            Element::new(format!("{prefix}sheetData")),
            &WORKSHEET_BEFORE_SHEET_DATA,
        );
    }
    prefix
}

pub fn apply_formats(
    doc: &mut XmlDoc,
    formats: &[&CellFormat],
    book: &mut StyleBook,
) -> Result<(), DocError> {
    let prefix = ensure_sheet_data(&mut doc.root);
    let data = doc
        .root
        .child_mut("sheetData")
        .ok_or_else(DocError::corrupt)?;
    for format in formats {
        let cell = cell_mut(data, &prefix, format.row, format.col);
        let base = cell
            .attr("s")
            .and_then(|value| value.parse::<usize>().ok())
            .unwrap_or(0);
        let index = book.derive(base, &format.set);
        if index == 0 {
            cell.remove_attr("s");
        } else {
            cell.set_attr("s", index.to_string());
        }
    }
    Ok(())
}

fn overlaps(a: [u32; 4], b: [u32; 4]) -> bool {
    a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]
}

pub fn apply_merges(doc: &mut XmlDoc, merges: &[&MergeEdit]) {
    let prefix = doc.root.namespace_prefix();
    for edit in merges {
        let [r1, c1, r2, c2] = edit.range;
        let range = [r1.min(r2), c1.min(c2), r1.max(r2), c1.max(c2)];
        if doc.root.child("mergeCells").is_none() {
            insert_ordered(
                &mut doc.root,
                Element::new(format!("{prefix}mergeCells")),
                &WORKSHEET_BEFORE_MERGES,
            );
        }
        let list = doc.root.child_mut("mergeCells").expect("just inserted");
        list.children.retain(|node| match node {
            Node::Element(element) => !element
                .attr("ref")
                .and_then(parse_range)
                .is_some_and(|existing| overlaps(existing, range)),
            _ => false,
        });
        if edit.merge && (range[0] != range[2] || range[1] != range[3]) {
            let mut merge = Element::new(format!("{prefix}mergeCell"));
            merge.set_attr(
                "ref",
                format!(
                    "{}:{}",
                    cell_name(range[0], range[1]),
                    cell_name(range[2], range[3])
                ),
            );
            list.children.push(Node::Element(merge));
        }
        let count = list.children_named("mergeCell").count();
        list.set_attr("count", count.to_string());
        if count == 0 {
            doc.root
                .children
                .retain(|node| !matches!(node, Node::Element(element) if element.is("mergeCells")));
        }
    }
}

pub fn apply_sizes(doc: &mut XmlDoc, sizes: &[&SizeEdit]) -> Result<(), DocError> {
    let prefix = ensure_sheet_data(&mut doc.root);
    for edit in sizes {
        let size = edit.size.clamp(0.0, 2000.0);
        if let Some(col) = edit.col {
            set_column_width(&mut doc.root, &prefix, col, ((size - 5.0) / 7.0).max(0.0));
        }
        if let Some(row) = edit.row {
            let data = doc
                .root
                .child_mut("sheetData")
                .ok_or_else(DocError::corrupt)?;
            let element = row_mut(data, &prefix, row);
            element.set_attr("ht", trim_number(size * 0.75));
            element.set_attr("customHeight", "1");
        }
    }
    Ok(())
}

fn set_column_width(root: &mut Element, prefix: &str, col: u32, width: f32) {
    if root.child("cols").is_none() {
        insert_ordered(
            root,
            Element::new(format!("{prefix}cols")),
            &["sheetPr", "dimension", "sheetViews", "sheetFormatPr"],
        );
    }
    let cols = root.child_mut("cols").expect("just inserted");
    let number = col + 1;
    let bounds = |element: &Element| {
        let min = element
            .attr("min")
            .and_then(|value| value.parse::<u32>().ok())
            .unwrap_or(1);
        let max = element
            .attr("max")
            .and_then(|value| value.parse::<u32>().ok())
            .unwrap_or(min);
        (min, max)
    };
    let mut new_children = Vec::new();
    let mut placed = false;
    for node in cols.children.drain(..) {
        let Node::Element(element) = node else {
            continue;
        };
        let (min, max) = bounds(&element);
        if number < min || number > max {
            if !placed && min > number {
                new_children.push(Node::Element(width_column(prefix, number, width, None)));
                placed = true;
            }
            new_children.push(Node::Element(element));
            continue;
        }
        if min < number {
            let mut before = element.clone();
            before.set_attr("max", (number - 1).to_string());
            new_children.push(Node::Element(before));
        }
        new_children.push(Node::Element(width_column(
            prefix,
            number,
            width,
            Some(&element),
        )));
        placed = true;
        if max > number {
            let mut after = element.clone();
            after.set_attr("min", (number + 1).to_string());
            new_children.push(Node::Element(after));
        }
    }
    if !placed {
        new_children.push(Node::Element(width_column(prefix, number, width, None)));
    }
    cols.children = new_children;
}

fn width_column(prefix: &str, number: u32, width: f32, template: Option<&Element>) -> Element {
    let mut element = template
        .cloned()
        .unwrap_or_else(|| Element::new(format!("{prefix}col")));
    element.set_attr("min", number.to_string());
    element.set_attr("max", number.to_string());
    element.set_attr("width", trim_number(width));
    element.set_attr("customWidth", "1");
    element.remove_attr("hidden");
    element
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::service::documents::{
        package::Package,
        sheet::CellEdit,
        xlsx::{self, Changes, tests::sample},
    };

    fn format(row: u32, col: u32, set: StylePatch) -> CellFormat {
        CellFormat {
            sheet: 0,
            row,
            col,
            set,
        }
    }

    #[test]
    fn formats_merges_and_sizes_round_trip() {
        let bold_red = StylePatch {
            bold: Some(true),
            color: Some("#C00000".into()),
            fill: Some("#FFF2CC".into()),
            align: Some("center".into()),
            wrap: Some(true),
            border_bottom: Some(BorderPatch {
                style: "medium".into(),
                color: Some("#000000".into()),
            }),
            ..StylePatch::default()
        };
        let money = StylePatch {
            num_format: Some("\"$\"#,##0.00".into()),
            italic: Some(true),
            ..StylePatch::default()
        };
        let formats = vec![
            format(2, 0, bold_red.clone()),
            format(2, 1, money.clone()),
            format(10, 5, bold_red.clone()),
            format(
                0,
                0,
                StylePatch {
                    fill: Some(String::new()),
                    size: Some(14.0),
                    font: Some("Arial".into()),
                    ..StylePatch::default()
                },
            ),
        ];
        let merges = vec![
            MergeEdit {
                sheet: 0,
                range: [6, 0, 7, 2],
                merge: true,
            },
            MergeEdit {
                sheet: 0,
                range: [4, 0, 4, 0],
                merge: false,
            },
        ];
        let sizes = vec![
            SizeEdit {
                sheet: 0,
                col: Some(1),
                row: None,
                size: 145.0,
            },
            SizeEdit {
                sheet: 0,
                col: None,
                row: Some(12),
                size: 40.0,
            },
        ];
        let saved = xlsx::patch_all(
            sample(),
            &Changes {
                formats: &formats,
                merges: &merges,
                sizes: &sizes,
                ..Changes::default()
            },
        )
        .unwrap();

        let book = xlsx::read(saved.clone()).unwrap();
        let sheet = &book.sheets[0];
        let style_of = |r: u32, c: u32| {
            let cell = sheet
                .cells
                .iter()
                .find(|cell| cell.r == r && cell.c == c)
                .unwrap_or_else(|| panic!("no cell {r},{c}"));
            (&book.styles[cell.s as usize], cell)
        };
        let (style, cell) = style_of(2, 0);
        assert!(style.bold && style.wrap);
        assert_eq!(style.color.as_deref(), Some("#C00000"));
        assert_eq!(style.fill.as_deref(), Some("#FFF2CC"));
        assert_eq!(style.align.as_deref(), Some("center"));
        assert_eq!(
            style.border_bottom.as_ref().map(|b| b.style.as_str()),
            Some("medium")
        );
        assert_eq!(cell.d, "Bread", "the value stays");
        let (money_style, money_cell) = style_of(2, 1);
        assert!(money_style.italic);
        assert_eq!(money_cell.d, "$2.25");
        assert_eq!(style_of(10, 5).1.s, style_of(2, 0).1.s);
        let (header, _) = style_of(0, 0);
        assert_eq!(header.fill, None);
        assert!(header.bold, "other font settings stay");
        assert_eq!(header.size, Some(14.0));
        assert_eq!(header.font.as_deref(), Some("Arial"));
        assert!(sheet.merges.contains(&[6, 0, 7, 2]));
        assert!(
            !sheet.merges.iter().any(|m| m[0] == 3),
            "the old A4:A5 merge overlapping row 5 is gone"
        );
        assert!(sheet.col_widths.contains(&(1, 145.0)));
        assert!(sheet.row_heights.contains(&(12, 40.0)));
        assert_eq!(
            sheet
                .col_widths
                .iter()
                .find(|(c, _)| *c == 0)
                .map(|(_, w)| *w),
            Some(145.0),
            "the neighbouring column keeps its width"
        );

        let mut package = Package::open(saved).unwrap();
        let styles = String::from_utf8(package.read("xl/styles.xml").unwrap().unwrap()).unwrap();
        let font = &styles[styles.find("<font><b/>").expect("bold font")..];
        let font = &font[..font.find("</font>").unwrap()];
        let positions: Vec<usize> = ["<b/>", "<sz ", "<color ", "<name "]
            .iter()
            .filter_map(|tag| font.find(tag))
            .collect();
        assert!(
            positions.windows(2).all(|pair| pair[0] < pair[1]),
            "font children in schema order: {font}"
        );
        assert!(styles.contains("formatCode=\"&quot;$&quot;#,##0.00\""));
        let sheet_xml =
            String::from_utf8(package.read("xl/worksheets/sheet1.xml").unwrap().unwrap()).unwrap();
        let merge_pos = sheet_xml.find("<mergeCells").unwrap();
        assert!(sheet_xml.find("</sheetData>").unwrap() < merge_pos);
        assert!(sheet_xml.find("<cols>").unwrap() < sheet_xml.find("<sheetData>").unwrap());
    }

    #[test]
    fn clearing_and_dates_typed_with_a_new_format() {
        let formats = vec![
            format(
                0,
                0,
                StylePatch {
                    clear: Some(true),
                    italic: Some(true),
                    ..StylePatch::default()
                },
            ),
            format(
                20,
                0,
                StylePatch {
                    num_format: Some("dd.mm.yyyy".into()),
                    ..StylePatch::default()
                },
            ),
        ];
        let edits = vec![CellEdit {
            sheet: 0,
            row: 20,
            col: 0,
            value: "2024-05-01".into(),
        }];
        let saved = xlsx::patch_all(
            sample(),
            &Changes {
                edits: &edits,
                formats: &formats,
                ..Changes::default()
            },
        )
        .unwrap();
        let book = xlsx::read(saved).unwrap();
        let sheet = &book.sheets[0];
        let cell = |r: u32, c: u32| {
            sheet
                .cells
                .iter()
                .find(|cell| cell.r == r && cell.c == c)
                .unwrap()
        };
        let header = &book.styles[cell(0, 0).s as usize];
        assert!(
            header.italic && !header.bold,
            "the old bold header look is gone"
        );
        assert_eq!(header.fill, None);
        let date = cell(20, 0);
        assert_eq!(date.k, "d");
        assert_eq!(date.d, "01.05.2024");
        assert_eq!(
            book.styles[date.s as usize].num_format.as_deref(),
            Some("dd.mm.yyyy")
        );
    }

    #[test]
    fn identical_styles_are_reused() {
        let patch = StylePatch {
            bold: Some(true),
            ..StylePatch::default()
        };
        let formats = vec![
            format(1, 0, patch.clone()),
            format(2, 0, patch.clone()),
            format(5, 5, patch),
        ];
        let once = xlsx::patch_all(
            sample(),
            &Changes {
                formats: &formats,
                ..Changes::default()
            },
        )
        .unwrap();
        let twice = xlsx::patch_all(
            once.clone(),
            &Changes {
                formats: &formats,
                ..Changes::default()
            },
        )
        .unwrap();
        let count = |bytes: Vec<u8>| {
            let mut package = Package::open(bytes).unwrap();
            let styles =
                String::from_utf8(package.read("xl/styles.xml").unwrap().unwrap()).unwrap();
            styles.matches("<xf ").count()
        };
        assert_eq!(count(once), count(twice));
    }
}
