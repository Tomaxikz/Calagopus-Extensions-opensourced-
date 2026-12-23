use super::{
    DocError, numfmt,
    package::{Package, Relationship, relationships, rels_path, resolve_target},
    sheet::{
        Book, Border, Cell, CellEdit, CellStyle, Sheet, cell_name, parse_cell_name, parse_range,
        shift_formula,
    },
    xlsx_format::{self, cell_position},
    xml::{self, Element, Node},
};
use std::collections::{BTreeMap, HashMap, HashSet};

const MAX_CELLS: usize = 2_000_000;
const REL_SHARED_STRINGS: &str = "/sharedStrings";
const REL_STYLES: &str = "/styles";
const REL_THEME: &str = "/theme";
const REL_CALC_CHAIN: &str = "/calcChain";

const INDEXED: [&str; 64] = [
    "000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF", "000000",
    "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF", "800000", "008000",
    "000080", "808000", "800080", "008080", "C0C0C0", "808080", "9999FF", "993366", "FFFFCC",
    "CCFFFF", "660066", "FF8080", "0066CC", "CCCCFF", "000080", "FF00FF", "FFFF00", "00FFFF",
    "800080", "800000", "008080", "0000FF", "00CCFF", "CCFFFF", "CCFFCC", "FFFF99", "99CCFF",
    "FF99CC", "CC99FF", "FFCC99", "3366FF", "33CCCC", "99CC00", "FFCC00", "FF9900", "FF6600",
    "666699", "969696", "003366", "339966", "003300", "333300", "993300", "993366", "333399",
    "333333",
];

struct Workbook {
    package: Package,
    part: String,
    document: xml::XmlDoc,
    sheets: Vec<SheetEntry>,
    workbook_rels: Vec<Relationship>,
    date1904: bool,
}

struct SheetEntry {
    name: String,
    part: String,
    hidden: bool,
}

const WORKBOOK: &str = "xl/workbook.xml";

fn open(bytes: Vec<u8>) -> Result<Workbook, DocError> {
    let mut package = Package::open(bytes)?;
    let workbook_part = package.office_document(WORKBOOK, "This is not an Excel workbook.")?;
    let doc = package
        .read_xml(&workbook_part)?
        .ok_or_else(DocError::corrupt)?;
    let workbook_rels = relationships(&mut package, &workbook_part)?;
    let date1904 = doc
        .root
        .child("workbookPr")
        .and_then(|pr| pr.attr("date1904"))
        .is_some_and(|value| value == "1" || value == "true");
    let mut sheets = Vec::new();
    if let Some(list) = doc.root.child("sheets") {
        for sheet in list.children_named("sheet") {
            let id = sheet.attr("r:id").unwrap_or_default();
            let Some(rel) = workbook_rels.iter().find(|rel| rel.id == id) else {
                continue;
            };
            if !rel.kind.ends_with("/worksheet") {
                continue;
            }
            sheets.push(SheetEntry {
                name: sheet.attr("name").unwrap_or("Sheet").to_string(),
                part: rel.target.clone(),
                hidden: matches!(sheet.attr("state"), Some("hidden" | "veryHidden")),
            });
        }
    }
    if sheets.is_empty() {
        return Err(DocError::new("This workbook has no worksheets."));
    }
    Ok(Workbook {
        package,
        part: workbook_part,
        document: doc,
        sheets,
        workbook_rels,
        date1904,
    })
}

fn part_for(rels: &[Relationship], suffix: &str) -> Option<String> {
    rels.iter()
        .find(|rel| rel.kind.ends_with(suffix))
        .map(|rel| rel.target.clone())
}

fn shared_strings(package: &mut Package, rels: &[Relationship]) -> Result<Vec<String>, DocError> {
    let Some(part) = part_for(rels, REL_SHARED_STRINGS) else {
        return Ok(Vec::new());
    };
    let Some(doc) = package.read_xml(&part)? else {
        return Ok(Vec::new());
    };
    Ok(doc.root.children_named("si").map(rich_text).collect())
}

fn rich_text(item: &Element) -> String {
    let mut out = String::new();
    for element in item.elements() {
        match element.local() {
            "t" => out.push_str(&element.text()),
            "r" => {
                if let Some(text) = element.child("t") {
                    out.push_str(&text.text());
                }
            }
            _ => {}
        }
    }
    out
}

struct Theme {
    colors: Vec<String>,
}

fn theme(package: &mut Package, rels: &[Relationship]) -> Result<Theme, DocError> {
    let mut colors = Vec::new();
    if let Some(part) = part_for(rels, REL_THEME)
        && let Some(doc) = package.read_xml(&part)?
        && let Some(scheme) = doc.root.find("clrScheme")
    {
        let read = |name: &str| -> String {
            scheme
                .child(name)
                .and_then(|slot| {
                    slot.child("srgbClr")
                        .and_then(|c| c.attr("val"))
                        .or_else(|| slot.child("sysClr").and_then(|c| c.attr("lastClr")))
                })
                .unwrap_or("000000")
                .to_string()
        };
        for name in [
            "lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5",
            "accent6", "hlink", "folHlink",
        ] {
            colors.push(read(name));
        }
    }
    Ok(Theme { colors })
}

fn apply_tint(hex: &str, tint: f64) -> String {
    let parse = |i: usize| {
        u8::from_str_radix(hex.get(i..i + 2).unwrap_or("00"), 16).unwrap_or(0) as f64 / 255.0
    };
    let (r, g, b) = (parse(0), parse(2), parse(4));
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let mut l = (max + min) / 2.0;
    let d = max - min;
    let (h, s) = if d == 0.0 {
        (0.0, 0.0)
    } else {
        let s = if l > 0.5 {
            d / (2.0 - max - min)
        } else {
            d / (max + min)
        };
        let h = if max == r {
            (g - b) / d + if g < b { 6.0 } else { 0.0 }
        } else if max == g {
            (b - r) / d + 2.0
        } else {
            (r - g) / d + 4.0
        } / 6.0;
        (h, s)
    };
    l = if tint < 0.0 {
        l * (1.0 + tint)
    } else {
        l * (1.0 - tint) + tint
    };
    let to_rgb = |p: f64, q: f64, mut t: f64| {
        if t < 0.0 {
            t += 1.0;
        }
        if t > 1.0 {
            t -= 1.0;
        }
        if t < 1.0 / 6.0 {
            p + (q - p) * 6.0 * t
        } else if t < 0.5 {
            q
        } else if t < 2.0 / 3.0 {
            p + (q - p) * (2.0 / 3.0 - t) * 6.0
        } else {
            p
        }
    };
    let (r, g, b) = if s == 0.0 {
        (l, l, l)
    } else {
        let q = if l < 0.5 {
            l * (1.0 + s)
        } else {
            l + s - l * s
        };
        let p = 2.0 * l - q;
        (
            to_rgb(p, q, h + 1.0 / 3.0),
            to_rgb(p, q, h),
            to_rgb(p, q, h - 1.0 / 3.0),
        )
    };
    format!(
        "{:02X}{:02X}{:02X}",
        (r * 255.0).round() as u8,
        (g * 255.0).round() as u8,
        (b * 255.0).round() as u8
    )
}

fn color(element: Option<&Element>, theme: &Theme) -> Option<String> {
    let element = element?;
    if element
        .attr("auto")
        .is_some_and(|value| value == "1" || value == "true")
    {
        return None;
    }
    let hex = if let Some(rgb) = element.attr("rgb") {
        let rgb = rgb.trim_start_matches('#');
        if rgb.len() == 8 {
            rgb[2..].to_string()
        } else {
            rgb.to_string()
        }
    } else if let Some(index) = element
        .attr("theme")
        .and_then(|value| value.parse::<usize>().ok())
    {
        theme.colors.get(index)?.clone()
    } else {
        let index = element
            .attr("indexed")
            .and_then(|value| value.parse::<usize>().ok())?;
        INDEXED.get(index)?.to_string()
    };
    let hex = match element
        .attr("tint")
        .and_then(|value| value.parse::<f64>().ok())
    {
        Some(tint) if tint != 0.0 => apply_tint(&hex, tint),
        _ => hex.to_uppercase(),
    };
    Some(format!("#{hex}"))
}

struct Styles {
    cells: Vec<CellStyle>,
    formats: Vec<String>,
}

fn flag(element: Option<&Element>) -> bool {
    element.is_some_and(|element| !matches!(element.attr("val"), Some("0" | "false" | "none")))
}

fn styles(package: &mut Package, rels: &[Relationship], theme: &Theme) -> Result<Styles, DocError> {
    let mut result = Styles {
        cells: vec![CellStyle::default()],
        formats: vec!["General".into()],
    };
    let Some(part) = part_for(rels, REL_STYLES) else {
        return Ok(result);
    };
    let Some(doc) = package.read_xml(&part)? else {
        return Ok(result);
    };
    let root = &doc.root;

    let mut custom_formats = HashMap::new();
    if let Some(list) = root.child("numFmts") {
        for format in list.children_named("numFmt") {
            if let (Some(id), Some(code)) = (
                format
                    .attr("numFmtId")
                    .and_then(|id| id.parse::<u32>().ok()),
                format.attr("formatCode"),
            ) {
                custom_formats.insert(id, code.to_string());
            }
        }
    }

    let fonts: Vec<&Element> = root
        .child("fonts")
        .map(|list| list.children_named("font").collect())
        .unwrap_or_default();
    let fills: Vec<&Element> = root
        .child("fills")
        .map(|list| list.children_named("fill").collect())
        .unwrap_or_default();
    let borders: Vec<&Element> = root
        .child("borders")
        .map(|list| list.children_named("border").collect())
        .unwrap_or_default();

    let border_side = |border: &Element, name: &str| -> Option<Border> {
        let side = border.child(name)?;
        let style = side.attr("style")?;
        if style == "none" {
            return None;
        }
        Some(Border {
            style: style.to_string(),
            color: color(side.child("color"), theme),
        })
    };

    let Some(xfs) = root.child("cellXfs") else {
        return Ok(result);
    };
    result.cells.clear();
    result.formats.clear();
    for xf in xfs.children_named("xf") {
        let index = |name: &str| {
            xf.attr(name)
                .and_then(|value| value.parse::<usize>().ok())
                .unwrap_or(0)
        };
        let mut style = CellStyle::default();
        if let Some(font) = fonts.get(index("fontId")) {
            style.bold = flag(font.child("b"));
            style.italic = flag(font.child("i"));
            style.underline = flag(font.child("u"));
            style.strike = flag(font.child("strike"));
            style.size = font.child_val("sz").and_then(|value| value.parse().ok());
            style.font = font.child_val("name").map(str::to_string);
            style.color = color(font.child("color"), theme);
        }
        if let Some(fill) = fills.get(index("fillId")) {
            if let Some(pattern) = fill.child("patternFill") {
                if !matches!(pattern.attr("patternType"), None | Some("none")) {
                    style.fill = color(pattern.child("fgColor"), theme)
                        .or_else(|| color(pattern.child("bgColor"), theme));
                }
            } else if let Some(stop) = fill
                .child("gradientFill")
                .and_then(|gradient| gradient.find("color"))
            {
                style.fill = color(Some(stop), theme);
            }
        }
        if let Some(border) = borders.get(index("borderId")) {
            style.border_top = border_side(border, "top");
            style.border_right = border_side(border, "right");
            style.border_bottom = border_side(border, "bottom");
            style.border_left = border_side(border, "left");
        }
        if let Some(alignment) = xf.child("alignment") {
            style.align = alignment
                .attr("horizontal")
                .filter(|value| *value != "general")
                .map(str::to_string);
            style.valign = alignment.attr("vertical").map(str::to_string);
            style.wrap = alignment
                .attr("wrapText")
                .is_some_and(|value| value == "1" || value == "true");
            style.indent = alignment
                .attr("indent")
                .and_then(|value| value.parse().ok())
                .unwrap_or(0);
        }
        let format_id = index("numFmtId") as u32;
        let format = custom_formats
            .get(&format_id)
            .cloned()
            .or_else(|| numfmt::builtin_format(format_id).map(str::to_string))
            .unwrap_or_else(|| "General".into());
        style.num_format = (format != "General").then(|| format.clone());
        result.cells.push(style);
        result.formats.push(format);
    }
    if result.cells.is_empty() {
        result.cells.push(CellStyle::default());
        result.formats.push("General".into());
    }
    Ok(result)
}

fn px_from_width(width: f64) -> f32 {
    (width * 7.0 + 5.0).round() as f32
}

fn px_from_points(points: f64) -> f32 {
    (points * 4.0 / 3.0).round() as f32
}

struct SharedFormula {
    row: u32,
    col: u32,
    formula: String,
}

fn shared_formulas(sheet_data: &Element) -> HashMap<String, SharedFormula> {
    let mut out = HashMap::new();
    for row in sheet_data.children_named("row") {
        for cell in row.children_named("c") {
            let Some(formula) = cell.child("f") else {
                continue;
            };
            if formula.attr("t") != Some("shared") || formula.attr("ref").is_none() {
                continue;
            }
            let (Some(si), Some((r, c))) =
                (formula.attr("si"), cell.attr("r").and_then(parse_cell_name))
            else {
                continue;
            };
            out.insert(
                si.to_string(),
                SharedFormula {
                    row: r,
                    col: c,
                    formula: formula.text(),
                },
            );
        }
    }
    out
}

fn formula_text(
    cell_formula: &Element,
    row: u32,
    col: u32,
    shared: &HashMap<String, SharedFormula>,
) -> Option<String> {
    let text = cell_formula.text();
    if !text.is_empty() {
        return Some(text);
    }
    let master = shared.get(cell_formula.attr("si")?)?;
    Some(shift_formula(
        &master.formula,
        row as i64 - master.row as i64,
        col as i64 - master.col as i64,
    ))
}

fn read_sheet(
    package: &mut Package,
    entry: &SheetEntry,
    strings: &[String],
    styles: &Styles,
    date1904: bool,
    budget: &mut usize,
) -> Result<Sheet, DocError> {
    let doc = package
        .read_xml(&entry.part)?
        .ok_or_else(DocError::corrupt)?;
    let root = &doc.root;
    let mut sheet = Sheet {
        name: entry.name.clone(),
        hidden: entry.hidden,
        default_col_width: 64.0,
        default_row_height: 20.0,
        ..Sheet::default()
    };

    if let Some(format) = root.child("sheetFormatPr") {
        if let Some(height) = format
            .attr("defaultRowHeight")
            .and_then(|value| value.parse::<f64>().ok())
        {
            sheet.default_row_height = px_from_points(height);
        }
        if let Some(width) = format
            .attr("defaultColWidth")
            .and_then(|value| value.parse::<f64>().ok())
        {
            sheet.default_col_width = px_from_width(width);
        } else if let Some(base) = format
            .attr("baseColWidth")
            .and_then(|value| value.parse::<f64>().ok())
        {
            sheet.default_col_width = px_from_width(base + 0.71);
        }
    }

    if let Some(pane) = root
        .child("sheetViews")
        .and_then(|views| views.child("sheetView"))
        .and_then(|view| view.child("pane"))
        && matches!(pane.attr("state"), Some("frozen" | "frozenSplit"))
    {
        sheet.frozen_cols = pane
            .attr("xSplit")
            .and_then(|value| value.parse::<f64>().ok())
            .unwrap_or(0.0) as u32;
        sheet.frozen_rows = pane
            .attr("ySplit")
            .and_then(|value| value.parse::<f64>().ok())
            .unwrap_or(0.0) as u32;
    }

    if let Some(cols) = root.child("cols") {
        for col in cols.children_named("col") {
            let min = col
                .attr("min")
                .and_then(|value| value.parse::<u32>().ok())
                .unwrap_or(1)
                .max(1);
            let max = col
                .attr("max")
                .and_then(|value| value.parse::<u32>().ok())
                .unwrap_or(min)
                .clamp(min, 16384);
            let hidden = col
                .attr("hidden")
                .is_some_and(|value| value == "1" || value == "true");
            let width = col
                .attr("width")
                .and_then(|value| value.parse::<f64>().ok());
            let max = max.min(min + 1024);
            for index in min - 1..max {
                if hidden {
                    sheet.hidden_cols.push(index);
                } else if let Some(width) = width {
                    sheet.col_widths.push((index, px_from_width(width)));
                }
            }
        }
    }

    let mut max_row = 0;
    let mut max_col = 0;
    if let Some(data) = root.child("sheetData") {
        let shared = shared_formulas(data);
        let mut next_row = 0;
        for row in data.children_named("row") {
            let row_index = row
                .attr("r")
                .and_then(|value| value.parse::<u32>().ok())
                .map_or(next_row, |r| r.saturating_sub(1));
            next_row = row_index + 1;
            if row
                .attr("hidden")
                .is_some_and(|value| value == "1" || value == "true")
            {
                sheet.hidden_rows.push(row_index);
            }
            if (row
                .attr("customHeight")
                .is_some_and(|value| value == "1" || value == "true")
                || row.attr("ht").is_some())
                && let Some(height) = row.attr("ht").and_then(|value| value.parse::<f64>().ok())
            {
                sheet.row_heights.push((row_index, px_from_points(height)));
            }
            let mut next_col = 0;
            for cell in row.children_named("c") {
                let (r, c) = cell
                    .attr("r")
                    .and_then(parse_cell_name)
                    .unwrap_or((row_index, next_col));
                next_col = c + 1;
                let style_index = cell
                    .attr("s")
                    .and_then(|value| value.parse::<usize>().ok())
                    .unwrap_or(0);
                let format = styles
                    .formats
                    .get(style_index)
                    .map(String::as_str)
                    .unwrap_or("General");
                let raw = cell.child("v").map(Element::text);
                let formula = cell.child("f").and_then(|f| formula_text(f, r, c, &shared));
                let (display, edit, kind) = match cell.attr("t").unwrap_or("n") {
                    "s" => {
                        let text = raw
                            .and_then(|index| index.trim().parse::<usize>().ok())
                            .and_then(|index| strings.get(index).cloned())
                            .unwrap_or_default();
                        (text, None, "s")
                    }
                    "inlineStr" => (
                        cell.child("is").map(rich_text).unwrap_or_default(),
                        None,
                        "s",
                    ),
                    "str" => (raw.unwrap_or_default(), None, "s"),
                    "b" => {
                        let text = if raw.as_deref().map(str::trim) == Some("1") {
                            "TRUE"
                        } else {
                            "FALSE"
                        };
                        (text.to_string(), None, "b")
                    }
                    "e" => (raw.unwrap_or_default(), None, "e"),
                    "d" => {
                        let text = raw.unwrap_or_default();
                        match numfmt::parse_iso_datetime(&text) {
                            Some(value) => {
                                let serial = numfmt::datetime_to_serial(value, date1904);
                                (
                                    numfmt::format_value(serial, format, date1904),
                                    Some(text),
                                    "d",
                                )
                            }
                            None => (text, None, "s"),
                        }
                    }
                    _ => match raw
                        .as_deref()
                        .map(str::trim)
                        .and_then(|value| value.parse::<f64>().ok())
                    {
                        Some(value) => {
                            let display = numfmt::format_value(value, format, date1904);
                            if numfmt::is_date_format(format) {
                                (display, numfmt::iso_datetime(value, date1904), "d")
                            } else {
                                let plain = numfmt::general(value);
                                let edit = (plain != display).then_some(plain);
                                (display, edit, "n")
                            }
                        }
                        None => (String::new(), None, "n"),
                    },
                };
                if display.is_empty() && formula.is_none() && style_index == 0 {
                    continue;
                }
                if *budget == 0 {
                    return Err(DocError::new(
                        "This workbook has too many cells to open here.",
                    ));
                }
                *budget -= 1;
                max_row = max_row.max(r + 1);
                max_col = max_col.max(c + 1);
                sheet.cells.push(Cell {
                    r,
                    c,
                    d: display,
                    v: edit,
                    f: formula,
                    s: style_index as u32,
                    k: kind,
                });
            }
        }
    }

    if let Some(merges) = root.child("mergeCells") {
        for merge in merges.children_named("mergeCell") {
            if let Some(range) = merge.attr("ref").and_then(parse_range) {
                max_row = max_row.max(range[2] + 1);
                max_col = max_col.max(range[3] + 1);
                sheet.merges.push(range);
            }
        }
    }

    sheet.rows = max_row.max(sheet.frozen_rows);
    sheet.cols = max_col.max(sheet.frozen_cols);
    sheet.hidden_cols.retain(|&col| col < sheet.cols.max(1));
    sheet
        .col_widths
        .retain(|&(col, _)| col < sheet.cols.max(1) + 1);
    Ok(sheet)
}

pub fn read(bytes: Vec<u8>) -> Result<Book, DocError> {
    let mut workbook = open(bytes)?;
    let strings = shared_strings(&mut workbook.package, &workbook.workbook_rels)?;
    let theme = theme(&mut workbook.package, &workbook.workbook_rels)?;
    let styles = styles(&mut workbook.package, &workbook.workbook_rels, &theme)?;
    let mut budget = MAX_CELLS;
    let mut sheets = Vec::with_capacity(workbook.sheets.len());
    for entry in &workbook.sheets {
        sheets.push(read_sheet(
            &mut workbook.package,
            entry,
            &strings,
            &styles,
            workbook.date1904,
            &mut budget,
        )?);
    }
    Ok(Book {
        format: "xlsx",
        sheets,
        styles: styles.cells,
    })
}

enum Input {
    Clear,
    Number(f64),
    Text(String),
    Bool(bool),
    Formula(String),
}

fn parse_input(value: &str, date_cell: bool, date1904: bool) -> Input {
    let trimmed = value.trim();
    if value.is_empty() {
        return Input::Clear;
    }
    if let Some(formula) = trimmed
        .strip_prefix('=')
        .filter(|formula| !formula.is_empty())
    {
        return Input::Formula(formula.to_string());
    }
    if trimmed.eq_ignore_ascii_case("true") {
        return Input::Bool(true);
    }
    if trimmed.eq_ignore_ascii_case("false") {
        return Input::Bool(false);
    }
    if date_cell && let Some(value) = numfmt::parse_iso_datetime(trimmed) {
        return Input::Number(numfmt::datetime_to_serial(value, date1904));
    }
    let (number_text, percent) = match trimmed.strip_suffix('%') {
        Some(rest) => (rest.trim(), true),
        None => (trimmed, false),
    };
    let looks_numeric = !number_text.is_empty()
        && number_text
            .chars()
            .all(|c| c.is_ascii_digit() || matches!(c, '.' | ',' | '-' | '+' | 'e' | 'E'))
        && number_text.chars().any(|c| c.is_ascii_digit())
        && !(number_text.len() > 1
            && number_text.starts_with('0')
            && !number_text.starts_with("0.")
            && !number_text.contains(','));
    if looks_numeric {
        let commas_ok = !number_text.contains(',')
            || number_text.split('.').next().is_some_and(|integer| {
                let groups: Vec<&str> = integer.trim_start_matches(['-', '+']).split(',').collect();
                groups.len() > 1
                    && groups[0].len() <= 3
                    && groups[1..].iter().all(|group| group.len() == 3)
            });
        if commas_ok
            && let Ok(number) = number_text.replace(',', "").parse::<f64>()
            && number.is_finite()
        {
            return Input::Number(if percent { number / 100.0 } else { number });
        }
    }
    Input::Text(value.to_string())
}

fn format_number_value(value: f64) -> String {
    let text = format!("{value}");
    if text.contains('e') || text.contains('E') {
        format!("{value:E}")
    } else {
        text
    }
}

fn new_cell(reference: &str, style: Option<&str>, input: Input) -> Option<Element> {
    let mut cell = Element::new("c");
    cell.set_attr("r", reference);
    if let Some(style) = style {
        cell.set_attr("s", style);
    }
    let value_element = |text: String| {
        let mut v = Element::new("v");
        v.children.push(Node::Text(text));
        Node::Element(v)
    };
    match input {
        Input::Clear => {
            style?;
        }
        Input::Number(number) => cell
            .children
            .push(value_element(format_number_value(number))),
        Input::Bool(value) => {
            cell.set_attr("t", "b");
            cell.children
                .push(value_element(if value { "1" } else { "0" }.into()));
        }
        Input::Text(text) => {
            cell.set_attr("t", "inlineStr");
            let mut t = Element::new("t");
            if text.starts_with(char::is_whitespace)
                || text.ends_with(char::is_whitespace)
                || text.contains('\n')
            {
                t.set_attr("xml:space", "preserve");
            }
            t.children.push(Node::Text(text));
            let mut is = Element::new("is");
            is.children.push(Node::Element(t));
            cell.children.push(Node::Element(is));
        }
        Input::Formula(formula) => {
            let mut f = Element::new("f");
            f.children.push(Node::Text(formula));
            cell.children.push(Node::Element(f));
        }
    }
    Some(cell)
}

fn detach_shared(data: &mut Element, edited: &HashSet<(u32, u32)>) {
    let shared = shared_formulas(data);
    let detached: HashMap<&String, &SharedFormula> = shared
        .iter()
        .filter(|(_, master)| edited.contains(&(master.row, master.col)))
        .collect();
    if detached.is_empty() {
        return;
    }
    for row in data.elements_mut().filter(|element| element.is("row")) {
        for cell in row.elements_mut().filter(|element| element.is("c")) {
            let Some((r, c)) = cell_position(cell) else {
                continue;
            };
            let Some(formula) = cell.child_mut("f") else {
                continue;
            };
            let Some(master) = formula
                .attr("si")
                .and_then(|si| detached.get(&si.to_string()))
            else {
                continue;
            };
            if formula.attr("t") != Some("shared") {
                continue;
            }
            let text = shift_formula(
                &master.formula,
                r as i64 - master.row as i64,
                c as i64 - master.col as i64,
            );
            formula.attrs.clear();
            formula.children = vec![Node::Text(text)];
        }
    }
}

fn apply_edits(
    doc: &mut xml::XmlDoc,
    edits: &[&CellEdit],
    date_style: &dyn Fn(u32, u32, Option<&str>) -> bool,
    date1904: bool,
) -> Result<(), DocError> {
    let root = &mut doc.root;
    if root.child("sheetData").is_none() {
        let position = root
            .child_index(|element| {
                !matches!(
                    element.local(),
                    "sheetPr" | "dimension" | "sheetViews" | "sheetFormatPr" | "cols"
                )
            })
            .unwrap_or(root.children.len());
        root.children
            .insert(position, Node::Element(Element::new("sheetData")));
    }
    let prefix = root.namespace_prefix();

    let data = root.child_mut("sheetData").ok_or_else(DocError::corrupt)?;
    let edited: HashSet<(u32, u32)> = edits.iter().map(|edit| (edit.row, edit.col)).collect();
    detach_shared(data, &edited);

    let mut by_row: BTreeMap<u32, BTreeMap<u32, &CellEdit>> = BTreeMap::new();
    for edit in edits {
        by_row.entry(edit.row).or_default().insert(edit.col, edit);
    }

    for (row_index, cells) in by_row {
        let row = xlsx_format::row_mut(data, &prefix, row_index);
        for (col, edit) in cells {
            let reference = cell_name(row_index, col);
            let existing = xlsx_format::cell_index(row, row_index, col);
            let style = existing.and_then(|position| match &row.children[position] {
                Node::Element(cell) => cell.attr("s").map(str::to_string),
                _ => None,
            });
            let input = parse_input(
                &edit.value,
                date_style(row_index, col, style.as_deref()),
                date1904,
            );
            let replacement = new_cell(&reference, style.as_deref(), input).map(|mut cell| {
                cell.name = format!("{prefix}c");
                for child in cell.elements_mut() {
                    child.name = format!("{prefix}{}", child.name);
                    for grandchild in child.elements_mut() {
                        grandchild.name = format!("{prefix}{}", grandchild.name);
                    }
                }
                cell
            });
            match (existing, replacement) {
                (Some(position), Some(cell)) => row.children[position] = Node::Element(cell),
                (Some(position), None) => {
                    row.children.remove(position);
                }
                (None, Some(cell)) => {
                    xlsx_format::insert_cell(row, col, cell);
                }
                (None, None) => {}
            }
        }
    }

    let mut bounds: Option<[u32; 4]> = None;
    for row in data.children_named("row") {
        for cell in row.children_named("c") {
            if let Some((r, c)) = cell_position(cell) {
                bounds = Some(match bounds {
                    None => [r, c, r, c],
                    Some([r1, c1, r2, c2]) => [r1.min(r), c1.min(c), r2.max(r), c2.max(c)],
                });
            }
        }
    }
    if let (Some([r1, c1, r2, c2]), Some(dimension)) = (bounds, root.child_mut("dimension")) {
        let range = if (r1, c1) == (r2, c2) {
            cell_name(r1, c1)
        } else {
            format!("{}:{}", cell_name(r1, c1), cell_name(r2, c2))
        };
        dimension.set_attr("ref", range);
    }
    Ok(())
}

fn update_references(
    workbook: &mut Workbook,
    replace: &mut HashMap<String, Vec<u8>>,
    new_styles: Option<Vec<u8>>,
    chain: Option<&str>,
) -> Result<(), DocError> {
    if new_styles.is_none() && chain.is_none() {
        return Ok(());
    }

    let rels_part = rels_path(&workbook.part);
    let mut rels = workbook
        .package
        .read_xml(&rels_part)?
        .ok_or_else(DocError::corrupt)?;
    let mut types = workbook.package.read_xml("[Content_Types].xml")?;

    if let Some(chain) = chain {
        rels.root.children.retain(|node| {
            !matches!(node, Node::Element(element) if element.attr("Type").is_some_and(|kind| kind.ends_with(REL_CALC_CHAIN)))
        });
        if let Some(types) = &mut types {
            let part_name = format!("/{chain}");
            types.root.children.retain(|node| {
                !matches!(node, Node::Element(element) if element.attr("PartName") == Some(part_name.as_str()))
            });
        }
    }

    if let Some(styles) = new_styles {
        let dir = workbook.part.rsplit_once('/').map_or("", |(dir, _)| dir);
        let mut target = "styles.xml".to_string();
        let mut suffix = 1;
        while workbook.package.has(&resolve_target(dir, &target)) {
            target = format!("styles{suffix}.xml");
            suffix += 1;
        }
        let part = resolve_target(dir, &target);
        let mut id = "rIdFtStyles".to_string();
        while workbook.workbook_rels.iter().any(|rel| rel.id == id) {
            id.push('_');
        }

        let mut rel = Element::new("Relationship");
        rel.set_attr("Id", id);
        rel.set_attr(
            "Type",
            "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles",
        );
        rel.set_attr("Target", target);
        rels.root.children.push(Node::Element(rel));
        if let Some(types) = &mut types {
            let mut over = Element::new("Override");
            over.set_attr("PartName", format!("/{part}"));
            over.set_attr(
                "ContentType",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml",
            );
            types.root.children.push(Node::Element(over));
        }
        replace.insert(part, styles);
    }

    replace.insert(rels_part, xml::serialize(&rels));
    if let Some(types) = types {
        replace.insert("[Content_Types].xml".to_string(), xml::serialize(&types));
    }
    Ok(())
}

fn request_recalculation(root: &mut Element) {
    let prefix = root.namespace_prefix();
    if root.child("calcPr").is_none() {
        let after = root
            .children
            .iter()
            .rposition(|node| {
                matches!(node, Node::Element(element) if matches!(element.local(), "sheets" | "functionGroups" | "externalReferences" | "definedNames"))
            })
            .map_or(root.children.len(), |position| position + 1);
        root.children.insert(
            after,
            Node::Element(Element::new(format!("{prefix}calcPr"))),
        );
    }
    if let Some(calc) = root.child_mut("calcPr") {
        calc.set_attr("fullCalcOnLoad", "1");
    }
}

#[derive(Default)]
pub struct Changes<'a> {
    pub edits: &'a [CellEdit],
    pub formats: &'a [xlsx_format::CellFormat],
    pub merges: &'a [xlsx_format::MergeEdit],
    pub sizes: &'a [xlsx_format::SizeEdit],
}

#[cfg(test)]
pub fn patch(bytes: Vec<u8>, edits: &[CellEdit]) -> Result<Vec<u8>, DocError> {
    patch_all(
        bytes,
        &Changes {
            edits,
            ..Changes::default()
        },
    )
}

pub fn patch_all(bytes: Vec<u8>, changes: &Changes) -> Result<Vec<u8>, DocError> {
    let edits = changes.edits;
    let mut workbook = open(bytes)?;
    let theme = theme(&mut workbook.package, &workbook.workbook_rels)?;
    let styles = styles(&mut workbook.package, &workbook.workbook_rels, &theme)?;
    let date1904 = workbook.date1904;
    let date_style = |style: Option<&str>| {
        let index = style
            .and_then(|value| value.parse::<usize>().ok())
            .unwrap_or(0);
        styles
            .formats
            .get(index)
            .is_some_and(|format| numfmt::is_date_format(format))
    };

    let mut replace = HashMap::new();
    let sheet_count = workbook.sheets.len();
    let outside = || DocError::new("An edit points outside the workbook.");
    let in_bounds =
        |sheet: usize, row: u32, col: u32| sheet < sheet_count && row < 1_048_576 && col < 16_384;
    let mut touched = std::collections::BTreeSet::new();
    for edit in edits {
        if !in_bounds(edit.sheet, edit.row, edit.col) {
            return Err(outside());
        }
        touched.insert(edit.sheet);
    }
    for format in changes.formats {
        if !in_bounds(format.sheet, format.row, format.col) {
            return Err(outside());
        }
        touched.insert(format.sheet);
    }
    for merge in changes.merges {
        if !in_bounds(
            merge.sheet,
            merge.range[2].max(merge.range[0]),
            merge.range[3].max(merge.range[1]),
        ) {
            return Err(outside());
        }
        touched.insert(merge.sheet);
    }
    for size in changes.sizes {
        if !in_bounds(size.sheet, size.row.unwrap_or(0), size.col.unwrap_or(0)) {
            return Err(outside());
        }
        touched.insert(size.sheet);
    }

    let styles_part = part_for(&workbook.workbook_rels, REL_STYLES);
    let mut book = if changes.formats.is_empty() {
        None
    } else {
        Some(match &styles_part {
            Some(part) => match workbook.package.read_xml(part)? {
                Some(doc) => xlsx_format::StyleBook::new(doc),
                None => xlsx_format::StyleBook::empty(),
            },
            None => xlsx_format::StyleBook::empty(),
        })
    };

    for sheet in touched {
        let part = workbook.sheets[sheet].part.clone();
        let mut doc = workbook
            .package
            .read_xml(&part)?
            .ok_or_else(DocError::corrupt)?;
        let sheet_edits: Vec<&CellEdit> = edits.iter().filter(|edit| edit.sheet == sheet).collect();
        if !sheet_edits.is_empty() {
            let picked: HashMap<(u32, u32), bool> =
                changes
                    .formats
                    .iter()
                    .filter(|format| format.sheet == sheet)
                    .filter_map(|format| {
                        let code = format.set.num_format.as_deref().or(
                            if format.set.clear == Some(true) {
                                Some("General")
                            } else {
                                None
                            },
                        )?;
                        Some(((format.row, format.col), numfmt::is_date_format(code)))
                    })
                    .collect();
            let cell_date = |row: u32, col: u32, style: Option<&str>| {
                picked
                    .get(&(row, col))
                    .copied()
                    .unwrap_or_else(|| date_style(style))
            };
            apply_edits(&mut doc, &sheet_edits, &cell_date, date1904)?;
        }
        if let Some(book) = book.as_mut() {
            let formats: Vec<_> = changes
                .formats
                .iter()
                .filter(|format| format.sheet == sheet)
                .collect();
            xlsx_format::apply_formats(&mut doc, &formats, book)?;
        }
        let merges: Vec<_> = changes
            .merges
            .iter()
            .filter(|merge| merge.sheet == sheet)
            .collect();
        xlsx_format::apply_merges(&mut doc, &merges);
        let sizes: Vec<_> = changes
            .sizes
            .iter()
            .filter(|size| size.sheet == sheet)
            .collect();
        xlsx_format::apply_sizes(&mut doc, &sizes)?;
        replace.insert(part, xml::serialize(&doc));
    }

    let mut new_styles = None;
    if let Some(book) = book.filter(|book| book.changed) {
        let styles = xml::serialize(&book.doc);
        if let Some(part) = styles_part {
            replace.insert(part, styles);
        } else {
            new_styles = Some(styles);
        }
    }

    request_recalculation(&mut workbook.document.root);
    replace.insert(workbook.part.clone(), xml::serialize(&workbook.document));
    let chain = part_for(&workbook.workbook_rels, REL_CALC_CHAIN);
    update_references(&mut workbook, &mut replace, new_styles, chain.as_deref())?;
    let remove = chain.into_iter().collect();
    workbook.package.rewrite(&replace, &remove)
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::io::{Cursor, Write};
    use zip::{ZipWriter, write::SimpleFileOptions};

    pub fn build(parts: &[(&str, &str)]) -> Vec<u8> {
        let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
        for (name, content) in parts {
            writer
                .start_file(*name, SimpleFileOptions::default())
                .unwrap();
            writer.write_all(content.as_bytes()).unwrap();
        }
        writer.finish().unwrap().into_inner()
    }

    const NS: &str = r#"xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships""#;

    pub fn sample() -> Vec<u8> {
        let workbook = format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook {NS}><workbookPr/><sheets><sheet name="Prices" sheetId="1" r:id="rId1"/><sheet name="Secret" sheetId="2" state="hidden" r:id="rId2"/></sheets><calcPr calcId="191029"/></workbook>"#
        );
        let sheet1 = format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet {NS}><dimension ref="A1:C4"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="1" width="20" customWidth="1"/></cols><sheetData><row r="1" spans="1:3"><c r="A1" s="1" t="s"><v>0</v></c><c r="B1" s="1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" s="2"><v>1234.5</v></c><c r="C2" s="3"><v>45000</v></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>Bread</t></is></c><c r="B3" s="2"><v>2.25</v></c><c r="C3"><f t="shared" ref="C3:C4" si="0">B3*2</f><v>4.5</v></c></row><row r="4"><c r="B4"><v>10</v></c><c r="C4"><f t="shared" si="0"/><v>20</v></c><c r="D4" t="b"><v>1</v></c></row></sheetData><mergeCells count="1"><mergeCell ref="A4:A5"/></mergeCells></worksheet>"#
        );
        let sheet2 = format!(r#"<worksheet {NS}><sheetData/></worksheet>"#);
        let styles = r#"<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\-mm\-dd"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="12"/><color theme="4" tint="-0.25"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/></patternFill></fill></fills><borders count="2"><border/><border><bottom style="thin"><color indexed="8"/></bottom></border></borders><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" applyAlignment="1"><alignment horizontal="center"/></xf><xf numFmtId="4" fontId="0" fillId="0" borderId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0"/></cellXfs></styleSheet>"#;
        let strings = r#"<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="4" uniqueCount="4"><si><t>Item</t></si><si><t>Price</t></si><si><r><t>Bought</t></r><r><rPr><b/></rPr><t> on</t></r></si><si><t>Milk &amp; honey</t></si></sst>"#;
        let theme = r#"<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme></a:themeElements></a:theme>"#;
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/><Relationship Id="rId6" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain" Target="calcChain.xml"/></Relationships>"#;
        let root_rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#;
        let types = r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/></Types>"#;
        build(&[
            ("[Content_Types].xml", types),
            ("_rels/.rels", root_rels),
            ("xl/workbook.xml", &workbook),
            ("xl/_rels/workbook.xml.rels", rels),
            ("xl/worksheets/sheet1.xml", &sheet1),
            ("xl/worksheets/sheet2.xml", &sheet2),
            ("xl/styles.xml", styles),
            ("xl/sharedStrings.xml", strings),
            ("xl/theme/theme1.xml", theme),
            (
                "xl/calcChain.xml",
                r#"<calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><c r="C3" i="1"/></calcChain>"#,
            ),
            ("xl/media/keep.bin", "untouched bytes"),
        ])
    }

    fn cell(sheet: &Sheet, r: u32, c: u32) -> &Cell {
        sheet
            .cells
            .iter()
            .find(|cell| cell.r == r && cell.c == c)
            .unwrap_or_else(|| panic!("no cell {r},{c}"))
    }

    #[test]
    fn reads_values_styles_and_layout() {
        let book = read(sample()).unwrap();
        assert_eq!(book.sheets.len(), 2);
        let sheet = &book.sheets[0];
        assert_eq!(sheet.name, "Prices");
        assert!(book.sheets[1].hidden);
        assert_eq!((sheet.rows, sheet.cols), (5, 4));
        assert_eq!(sheet.frozen_rows, 1);
        assert_eq!(sheet.col_widths, vec![(0, 145.0)]);
        assert_eq!(cell(sheet, 0, 0).d, "Item");
        assert_eq!(cell(sheet, 0, 2).d, "Bought on");
        assert_eq!(cell(sheet, 1, 0).d, "Milk & honey");
        assert_eq!(cell(sheet, 1, 1).d, "1,234.50");
        assert_eq!(cell(sheet, 1, 1).v.as_deref(), Some("1234.5"));
        assert_eq!(cell(sheet, 1, 2).d, "2023-03-15");
        assert_eq!(cell(sheet, 1, 2).k, "d");
        assert_eq!(cell(sheet, 2, 0).d, "Bread");
        assert_eq!(cell(sheet, 2, 2).f.as_deref(), Some("B3*2"));
        assert_eq!(cell(sheet, 3, 2).f.as_deref(), Some("B4*2"));
        assert_eq!(cell(sheet, 3, 2).d, "20");
        assert_eq!(cell(sheet, 3, 3).d, "TRUE");
        assert_eq!(sheet.merges, vec![[3, 0, 4, 0]]);
        let header = &book.styles[cell(sheet, 0, 0).s as usize];
        assert!(header.bold);
        assert_eq!(header.fill.as_deref(), Some("#FFFF00"));
        assert_eq!(header.align.as_deref(), Some("center"));
        assert_eq!(
            header.border_bottom.as_ref().map(|b| b.style.as_str()),
            Some("thin")
        );
        assert_eq!(header.color.as_deref(), Some("#2F5597"));
    }

    #[test]
    fn first_format_survives_removing_the_calculation_chain() {
        let source = build(&[
            (
                "xl/workbook.xml",
                r#"<workbook><sheets><sheet name="Items" r:id="rIdFtStyles"/></sheets></workbook>"#,
            ),
            (
                "xl/_rels/workbook.xml.rels",
                r#"<Relationships>
                <Relationship Id="rIdFtStyles" Type="office/worksheet" Target="sheet.xml"/>
                <Relationship Id="rId2" Type="office/calcChain" Target="calcChain.xml"/>
            </Relationships>"#,
            ),
            (
                "xl/sheet.xml",
                "<worksheet><sheetData><row r=\"1\"><c r=\"A1\"><v>42</v></c></row></sheetData></worksheet>",
            ),
            ("xl/calcChain.xml", "<calcChain/>"),
            (
                "[Content_Types].xml",
                r#"<Types><Override PartName="/xl/calcChain.xml"/></Types>"#,
            ),
        ]);
        let format = xlsx_format::CellFormat {
            sheet: 0,
            row: 0,
            col: 0,
            set: xlsx_format::StylePatch {
                bold: Some(true),
                ..Default::default()
            },
        };
        let saved = patch_all(
            source,
            &Changes {
                formats: &[format],
                ..Default::default()
            },
        )
        .unwrap();
        let mut package = Package::open(saved.clone()).unwrap();
        let rels = relationships(&mut package, WORKBOOK).unwrap();
        assert_eq!(
            part_for(&rels, REL_STYLES).as_deref(),
            Some("xl/styles.xml")
        );
        assert_ne!(rels[0].id, rels[1].id);
        assert!(!package.has("xl/calcChain.xml"));
        assert!(part_for(&rels, REL_CALC_CHAIN).is_none());
        let types = package.read_xml("[Content_Types].xml").unwrap().unwrap();
        let overrides: Vec<_> = types
            .root
            .children_named("Override")
            .filter_map(|item| item.attr("PartName"))
            .collect();
        assert_eq!(overrides, ["/xl/styles.xml"]);

        let book = read(saved).unwrap();
        let first = cell(&book.sheets[0], 0, 0);
        assert_eq!(first.d, "42");
        assert!(book.styles[first.s as usize].bold);
    }

    #[test]
    fn saves_only_edited_cells() {
        let edits = vec![
            CellEdit {
                sheet: 0,
                row: 1,
                col: 1,
                value: "99.5".into(),
            },
            CellEdit {
                sheet: 0,
                row: 1,
                col: 2,
                value: "2024-01-31".into(),
            },
            CellEdit {
                sheet: 0,
                row: 2,
                col: 0,
                value: "Rye bread".into(),
            },
            CellEdit {
                sheet: 0,
                row: 2,
                col: 2,
                value: "=B3*3".into(),
            },
            CellEdit {
                sheet: 0,
                row: 6,
                col: 4,
                value: "new row".into(),
            },
            CellEdit {
                sheet: 0,
                row: 3,
                col: 3,
                value: "".into(),
            },
            CellEdit {
                sheet: 0,
                row: 0,
                col: 4,
                value: "TRUE".into(),
            },
        ];
        let saved = patch(sample(), &edits).unwrap();
        let book = read(saved.clone()).unwrap();
        let sheet = &book.sheets[0];
        assert_eq!(cell(sheet, 1, 1).d, "99.50");
        assert_eq!(cell(sheet, 1, 2).d, "2024-01-31");
        assert_eq!(cell(sheet, 2, 0).d, "Rye bread");
        assert_eq!(cell(sheet, 2, 2).f.as_deref(), Some("B3*3"));
        assert_eq!(cell(sheet, 3, 2).f.as_deref(), Some("B4*2"));
        assert_eq!(cell(sheet, 6, 4).d, "new row");
        assert_eq!(cell(sheet, 0, 4).d, "TRUE");
        assert!(sheet.cells.iter().all(|cell| !(cell.r == 3 && cell.c == 3)));
        assert_eq!(cell(sheet, 0, 0).s, 1);

        let mut package = Package::open(saved).unwrap();
        assert!(!package.has("xl/calcChain.xml"));
        assert_eq!(
            package.read("xl/media/keep.bin").unwrap().unwrap(),
            b"untouched bytes"
        );
        let workbook =
            String::from_utf8(package.read("xl/workbook.xml").unwrap().unwrap()).unwrap();
        assert!(workbook.contains("fullCalcOnLoad=\"1\""));
        let types =
            String::from_utf8(package.read("[Content_Types].xml").unwrap().unwrap()).unwrap();
        assert!(!types.contains("calcChain"));
        let sheet_xml =
            String::from_utf8(package.read("xl/worksheets/sheet1.xml").unwrap().unwrap()).unwrap();
        assert!(
            sheet_xml.contains(r#"<dimension ref="A1:E7"/>"#),
            "{sheet_xml}"
        );
        let rows: Vec<usize> = ["r=\"1\"", "r=\"2\"", "r=\"7\""]
            .iter()
            .map(|r| sheet_xml.find(r).unwrap())
            .collect();
        assert!(rows.windows(2).all(|pair| pair[0] < pair[1]));
    }

    #[test]
    fn typed_values() {
        assert!(matches!(parse_input("1,234.5", false, false), Input::Number(n) if n == 1234.5));
        assert!(
            matches!(parse_input("12%", false, false), Input::Number(n) if (n - 0.12).abs() < 1e-12)
        );
        assert!(matches!(parse_input("007", false, false), Input::Text(_)));
        assert!(matches!(parse_input("1,23", false, false), Input::Text(_)));
        assert!(matches!(
            parse_input("2024-01-31", false, false),
            Input::Text(_)
        ));
        assert!(matches!(
            parse_input("2024-01-31", true, false),
            Input::Number(_)
        ));
        assert!(
            matches!(parse_input("=SUM(A1:A2)", false, false), Input::Formula(f) if f == "SUM(A1:A2)")
        );
        assert!(matches!(parse_input("", false, false), Input::Clear));
        assert!(matches!(
            parse_input("false", false, false),
            Input::Bool(false)
        ));
    }
}
