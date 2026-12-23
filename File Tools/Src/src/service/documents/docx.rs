use super::{
    DocError, docx_format,
    package::{Package, Relationship, relationships},
    xml::{self, Element, Node},
};
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use utoipa::ToSchema;

const MAX_IMAGE_BYTES: usize = 40 * 1024 * 1024;
const TWIPS_PER_PX: f32 = 15.0;
const EMU_PER_PX: f32 = 9525.0;

fn is_false(value: &bool) -> bool {
    !*value
}

fn is_zero(value: &f32) -> bool {
    *value == 0.0
}

#[derive(Serialize, ToSchema, Debug, Clone)]
pub struct Page {
    pub width: f32,
    pub height: f32,
    pub margin_top: f32,
    pub margin_right: f32,
    pub margin_bottom: f32,
    pub margin_left: f32,
}

#[derive(Serialize, ToSchema, Debug, Clone)]
pub struct Image {
    pub src: String,
    pub width: f32,
    pub height: f32,
    #[serde(skip)]
    pub bytes: Vec<u8>,
}

#[derive(Serialize, ToSchema, Debug, Clone, Default)]
pub struct Run {
    pub id: u32,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub text: String,
    #[serde(skip_serializing_if = "is_false")]
    pub editable: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub bold: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub italic: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub underline: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub strike: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub caps: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub highlight: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font: Option<String>,
    pub size: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vert: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image: Option<Image>,
}

#[derive(Serialize, ToSchema, Debug, Clone, Default)]
pub struct Paragraph {
    pub id: u32,
    #[serde(skip_serializing_if = "is_false")]
    pub rich: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub style: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub heading: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub align: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub marker: Option<String>,
    #[serde(skip_serializing_if = "is_zero")]
    pub indent: f32,
    #[serde(skip_serializing_if = "is_zero")]
    pub first_line: f32,
    #[serde(skip_serializing_if = "is_zero")]
    pub indent_right: f32,
    pub space_before: f32,
    pub space_after: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line_height: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shading: Option<String>,
    pub size: f32,
    pub runs: Vec<Run>,
}

#[derive(Serialize, ToSchema, Debug, Clone, Default)]
pub struct TableCell {
    pub span: u32,
    pub rowspan: u32,
    #[serde(skip_serializing_if = "is_false")]
    pub covered: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub valign: Option<String>,
    #[schema(no_recursion)]
    pub blocks: Vec<Block>,
}

#[derive(Serialize, ToSchema, Debug, Clone, Default)]
pub struct TableRow {
    #[serde(skip_serializing_if = "is_false")]
    pub header: bool,
    pub cells: Vec<TableCell>,
}

#[derive(Serialize, ToSchema, Debug, Clone, Default)]
pub struct Table {
    pub columns: Vec<f32>,
    pub borders: bool,
    pub rows: Vec<TableRow>,
}

#[derive(Serialize, ToSchema, Debug, Clone)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Block {
    Paragraph(Paragraph),
    Table(Table),
    PageBreak,
}

#[derive(Serialize, ToSchema, Debug, Clone)]
pub struct StyleOption {
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub heading: Option<u8>,
    pub size: f32,
    #[serde(skip_serializing_if = "is_false")]
    pub bold: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub italic: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font: Option<String>,
}

#[derive(Serialize, ToSchema, Debug, Clone)]
pub struct WordDocument {
    pub page: Page,
    pub blocks: Vec<Block>,
    pub styles: Vec<StyleOption>,
}

#[derive(Deserialize, ToSchema, Debug, Clone)]
pub struct RunEdit {
    pub run: u32,
    pub text: String,
}

#[derive(Clone, Default, Debug)]
struct RunProps {
    bold: Option<bool>,
    italic: Option<bool>,
    underline: Option<bool>,
    strike: Option<bool>,
    caps: Option<bool>,
    hidden: Option<bool>,
    color: Option<String>,
    highlight: Option<String>,
    font: Option<String>,
    size: Option<f32>,
    vert: Option<String>,
}

impl RunProps {
    fn merge(&mut self, other: &RunProps) {
        macro_rules! take {
            ($($field:ident),*) => {$(if other.$field.is_some() { self.$field = other.$field.clone(); })*};
        }
        take!(
            bold, italic, underline, strike, caps, hidden, color, highlight, font, size, vert
        );
    }
}

#[derive(Clone, Default, Debug)]
struct ParaProps {
    align: Option<String>,
    indent: Option<f32>,
    indent_right: Option<f32>,
    first_line: Option<f32>,
    before: Option<f32>,
    after: Option<f32>,
    line: Option<f32>,
    numbering: Option<(String, usize)>,
    shading: Option<String>,
    outline: Option<u8>,
    page_break_before: Option<bool>,
}

impl ParaProps {
    fn merge(&mut self, other: &ParaProps) {
        macro_rules! take {
            ($($field:ident),*) => {$(if other.$field.is_some() { self.$field = other.$field.clone(); })*};
        }
        take!(
            align,
            indent,
            indent_right,
            first_line,
            before,
            after,
            line,
            numbering,
            shading,
            outline,
            page_break_before
        );
    }
}

fn on(element: Option<&Element>) -> Option<bool> {
    element.map(|element| {
        !matches!(
            element.attr("w:val").or(element.attr("val")),
            Some("0" | "false" | "off" | "none")
        )
    })
}

fn val<'a>(element: &'a Element, name: &str) -> Option<&'a str> {
    element
        .child(name)
        .and_then(|child| child.attr("w:val").or(child.attr("val")))
}

fn hex_color(value: &str) -> Option<String> {
    let value = value.trim_start_matches('#');
    (value.len() == 6 && value != "auto" && value.chars().all(|c| c.is_ascii_hexdigit()))
        .then(|| format!("#{}", value.to_uppercase()))
}

fn highlight_color(name: &str) -> Option<String> {
    Some(
        match name {
            "yellow" => "#FFFF00",
            "green" => "#00FF00",
            "cyan" => "#00FFFF",
            "magenta" => "#FF00FF",
            "blue" => "#0000FF",
            "red" => "#FF0000",
            "darkBlue" => "#000080",
            "darkCyan" => "#008080",
            "darkGreen" => "#008000",
            "darkMagenta" => "#800080",
            "darkRed" => "#800000",
            "darkYellow" => "#808000",
            "darkGray" => "#808080",
            "lightGray" => "#C0C0C0",
            "black" => "#000000",
            "white" => "#FFFFFF",
            _ => return None,
        }
        .to_string(),
    )
}

fn twips(value: Option<&str>) -> Option<f32> {
    value
        .and_then(|value| value.parse::<f32>().ok())
        .map(|value| value / TWIPS_PER_PX)
}

fn read_rpr(rpr: Option<&Element>) -> RunProps {
    let Some(rpr) = rpr else {
        return RunProps::default();
    };
    RunProps {
        bold: on(rpr.child("b")),
        italic: on(rpr.child("i")),
        underline: rpr
            .child("u")
            .map(|u| !matches!(u.attr("w:val"), Some("none" | "0"))),
        strike: on(rpr.child("strike")).or(on(rpr.child("dstrike"))),
        caps: on(rpr.child("caps")),
        hidden: on(rpr.child("vanish")),
        color: val(rpr, "color").and_then(hex_color),
        highlight: val(rpr, "highlight").and_then(highlight_color).or_else(|| {
            rpr.child("shd")
                .and_then(|shd| shd.attr("w:fill"))
                .and_then(hex_color)
        }),
        font: rpr
            .child("rFonts")
            .and_then(|fonts| fonts.attr("w:ascii").or(fonts.attr("w:hAnsi")))
            .map(str::to_string),
        size: val(rpr, "sz")
            .and_then(|size| size.parse::<f32>().ok())
            .map(|half| half / 2.0),
        vert: match val(rpr, "vertAlign") {
            Some("superscript") => Some("super".into()),
            Some("subscript") => Some("sub".into()),
            _ => None,
        },
    }
}

fn read_ppr(ppr: Option<&Element>) -> ParaProps {
    let Some(ppr) = ppr else {
        return ParaProps::default();
    };
    let ind = ppr.child("ind");
    let spacing = ppr.child("spacing");
    ParaProps {
        align: val(ppr, "jc").map(|jc| match jc {
            "both" | "distribute" => "justify".to_string(),
            "start" => "left".to_string(),
            "end" => "right".to_string(),
            other => other.to_string(),
        }),
        indent: ind.and_then(|ind| twips(ind.attr("w:left").or(ind.attr("w:start")))),
        indent_right: ind.and_then(|ind| twips(ind.attr("w:right").or(ind.attr("w:end")))),
        first_line: ind.and_then(|ind| {
            twips(ind.attr("w:firstLine"))
                .or_else(|| twips(ind.attr("w:hanging")).map(|hanging| -hanging))
        }),
        before: spacing.and_then(|spacing| twips(spacing.attr("w:before"))),
        after: spacing.and_then(|spacing| twips(spacing.attr("w:after"))),
        line: spacing.and_then(|spacing| match spacing.attr("w:lineRule") {
            None | Some("auto") => spacing
                .attr("w:line")
                .and_then(|line| line.parse::<f32>().ok())
                .map(|line| line / 240.0),
            _ => None,
        }),
        numbering: ppr.child("numPr").and_then(|num| {
            let id = val(num, "numId")?.to_string();
            let level = val(num, "ilvl")
                .and_then(|level| level.parse().ok())
                .unwrap_or(0);
            Some((id, level))
        }),
        shading: ppr
            .child("shd")
            .and_then(|shd| shd.attr("w:fill"))
            .and_then(hex_color),
        outline: val(ppr, "outlineLvl")
            .and_then(|level| level.parse::<u8>().ok())
            .filter(|level| *level < 9)
            .map(|level| level + 1),
        page_break_before: on(ppr.child("pageBreakBefore")),
    }
}

struct StyleDef {
    name: String,
    paragraph: bool,
    hidden: bool,
    priority: i32,
    based_on: Option<String>,
    ppr: ParaProps,
    rpr: RunProps,
}

#[derive(Default)]
struct Styles {
    defs: HashMap<String, StyleDef>,
    default_rpr: RunProps,
    default_ppr: ParaProps,
    default_paragraph: Option<String>,
}

impl Styles {
    fn load(doc: Option<xml::XmlDoc>) -> Self {
        let mut styles = Styles::default();
        let Some(doc) = doc else { return styles };
        if let Some(defaults) = doc.root.child("docDefaults") {
            styles.default_rpr =
                read_rpr(defaults.child("rPrDefault").and_then(|d| d.child("rPr")));
            styles.default_ppr =
                read_ppr(defaults.child("pPrDefault").and_then(|d| d.child("pPr")));
        }
        for style in doc.root.children_named("style") {
            let Some(id) = style.attr("w:styleId") else {
                continue;
            };
            if style.attr("w:type") == Some("paragraph")
                && matches!(style.attr("w:default"), Some("1" | "true"))
            {
                styles.default_paragraph = Some(id.to_string());
            }
            styles.defs.insert(
                id.to_string(),
                StyleDef {
                    name: val(style, "name").unwrap_or(id).to_string(),
                    paragraph: style.attr("w:type") == Some("paragraph"),
                    hidden: style.child("semiHidden").is_some() || style.child("hidden").is_some(),
                    priority: val(style, "uiPriority")
                        .and_then(|value| value.parse().ok())
                        .unwrap_or(99),
                    based_on: val(style, "basedOn").map(str::to_string),
                    ppr: read_ppr(style.child("pPr")),
                    rpr: read_rpr(style.child("rPr")),
                },
            );
        }
        styles
    }

    fn options(&self) -> Vec<StyleOption> {
        let mut list: Vec<(&String, &StyleDef)> = self
            .defs
            .iter()
            .filter(|(_, def)| def.paragraph && !def.hidden)
            .collect();
        list.sort_by(|a, b| {
            a.1.priority
                .cmp(&b.1.priority)
                .then_with(|| a.1.name.cmp(&b.1.name))
        });
        list.into_iter()
            .map(|(id, def)| {
                let mut name = def.name.clone();
                if let Some(first) = name.get(..1) {
                    name = first.to_uppercase() + &name[1..];
                }
                let (_, rpr, heading) = self.resolve(id);
                let mut look = self.default_rpr.clone();
                look.merge(&rpr);
                StyleOption {
                    id: id.clone(),
                    name,
                    heading,
                    size: look.size.unwrap_or(11.0),
                    bold: look.bold.unwrap_or(false),
                    italic: look.italic.unwrap_or(false),
                    color: look.color,
                    font: look.font,
                }
            })
            .collect()
    }

    fn resolve(&self, id: &str) -> (ParaProps, RunProps, Option<u8>) {
        let mut chain = Vec::new();
        let mut current = Some(id.to_string());
        while let Some(id) = current {
            if chain.len() > 20 {
                break;
            }
            let Some(def) = self.defs.get(&id) else { break };
            chain.push(def);
            current = def.based_on.clone();
        }
        let mut ppr = ParaProps::default();
        let mut rpr = RunProps::default();
        let mut heading = None;
        for def in chain.iter().rev() {
            ppr.merge(&def.ppr);
            rpr.merge(&def.rpr);
            let name = def.name.to_ascii_lowercase();
            if let Some(level) = name
                .strip_prefix("heading ")
                .and_then(|level| level.trim().parse::<u8>().ok())
            {
                heading = Some(level.min(6));
            } else if name == "title" {
                heading = Some(1);
            } else if name == "subtitle" {
                heading = None;
            }
        }
        if heading.is_none() {
            heading = ppr.outline.map(|level| level.min(6));
        }
        (ppr, rpr, heading)
    }
}

struct Level {
    format: String,
    text: String,
    start: u32,
    indent: Option<f32>,
    hanging: Option<f32>,
}

#[derive(Default)]
struct Numbering {
    nums: HashMap<String, (String, HashMap<usize, u32>)>,
    abstracts: HashMap<String, HashMap<usize, Level>>,
    counters: HashMap<String, [u32; 9]>,
}

impl Numbering {
    fn load(doc: Option<xml::XmlDoc>) -> Self {
        let mut numbering = Numbering::default();
        let Some(doc) = doc else { return numbering };
        for abstract_num in doc.root.children_named("abstractNum") {
            let Some(id) = abstract_num.attr("w:abstractNumId") else {
                continue;
            };
            let mut levels = HashMap::new();
            for level in abstract_num.children_named("lvl") {
                let index = level
                    .attr("w:ilvl")
                    .and_then(|i| i.parse::<usize>().ok())
                    .unwrap_or(0);
                let ind = level.child("pPr").and_then(|ppr| ppr.child("ind"));
                levels.insert(
                    index,
                    Level {
                        format: val(level, "numFmt").unwrap_or("decimal").to_string(),
                        text: val(level, "lvlText").unwrap_or("").to_string(),
                        start: val(level, "start")
                            .and_then(|start| start.parse().ok())
                            .unwrap_or(1),
                        indent: ind
                            .and_then(|ind| twips(ind.attr("w:left").or(ind.attr("w:start")))),
                        hanging: ind.and_then(|ind| twips(ind.attr("w:hanging"))),
                    },
                );
            }
            numbering.abstracts.insert(id.to_string(), levels);
        }
        for num in doc.root.children_named("num") {
            let (Some(id), Some(abstract_id)) = (num.attr("w:numId"), val(num, "abstractNumId"))
            else {
                continue;
            };
            let mut overrides = HashMap::new();
            for level in num.children_named("lvlOverride") {
                let index = level
                    .attr("w:ilvl")
                    .and_then(|i| i.parse::<usize>().ok())
                    .unwrap_or(0);
                if let Some(start) = level
                    .child("startOverride")
                    .and_then(|s| s.attr("w:val"))
                    .and_then(|s| s.parse().ok())
                {
                    overrides.insert(index, start);
                }
            }
            numbering
                .nums
                .insert(id.to_string(), (abstract_id.to_string(), overrides));
        }
        numbering
    }

    fn next(&mut self, num_id: &str, level: usize) -> Option<(String, Option<f32>, Option<f32>)> {
        let level = level.min(8);
        let (abstract_id, overrides) = self.nums.get(num_id)?;
        let levels = self.abstracts.get(abstract_id)?;
        let definition = levels.get(&level)?;
        let start_of = |index: usize| {
            overrides
                .get(&index)
                .copied()
                .or_else(|| levels.get(&index).map(|l| l.start))
                .unwrap_or(1)
        };
        let counters = self.counters.entry(num_id.to_string()).or_insert([0; 9]);
        counters[level] = if counters[level] == 0 {
            start_of(level)
        } else {
            counters[level] + 1
        };
        counters[level + 1..].fill(0);
        let counters = *counters;
        let marker = match definition.format.as_str() {
            "none" => String::new(),
            "bullet" => match definition.text.chars().next() {
                Some('o') => "◦".into(),
                Some('§' | '\u{F0A7}') => "▪".into(),
                Some(ch) if ('\u{F000}'..='\u{F0FF}').contains(&ch) || ch == '·' => "•".into(),
                Some(ch) => ch.to_string(),
                None => "•".into(),
            },
            _ => {
                let mut text = definition.text.clone();
                for (index, &counter) in counters.iter().enumerate().take(level + 1) {
                    let format = levels
                        .get(&index)
                        .map(|l| l.format.as_str())
                        .unwrap_or("decimal");
                    let value = if counter == 0 {
                        start_of(index)
                    } else {
                        counter
                    };
                    text = text.replace(&format!("%{}", index + 1), &format_counter(value, format));
                }
                text
            }
        };
        Some((marker, definition.indent, definition.hanging))
    }
}

fn roman(mut value: u32) -> String {
    const TABLE: [(u32, &str); 13] = [
        (1000, "m"),
        (900, "cm"),
        (500, "d"),
        (400, "cd"),
        (100, "c"),
        (90, "xc"),
        (50, "l"),
        (40, "xl"),
        (10, "x"),
        (9, "ix"),
        (5, "v"),
        (4, "iv"),
        (1, "i"),
    ];
    let mut out = String::new();
    for (amount, letters) in TABLE {
        while value >= amount {
            out.push_str(letters);
            value -= amount;
        }
    }
    out
}

fn letters(value: u32) -> String {
    let value = value.max(1) - 1;
    let ch = (b'a' + (value % 26) as u8) as char;
    ch.to_string().repeat(value as usize / 26 + 1)
}

fn format_counter(value: u32, format: &str) -> String {
    match format {
        "lowerLetter" => letters(value),
        "upperLetter" => letters(value).to_uppercase(),
        "lowerRoman" => roman(value),
        "upperRoman" => roman(value).to_uppercase(),
        "decimalZero" => format!("{value:02}"),
        _ => value.to_string(),
    }
}

fn collect_runs<'a>(element: &'a Element, out: &mut Vec<&'a Element>) {
    for child in element.elements() {
        if child.name == "w:r" {
            out.push(child);
        } else if child.local() != "Fallback" {
            collect_runs(child, out);
        }
    }
}

fn collect_runs_mut(
    element: &mut Element,
    counter: &mut u32,
    visit: &mut dyn FnMut(u32, &mut Element),
) {
    for child in element.elements_mut() {
        if child.name == "w:r" {
            visit(*counter, child);
            *counter += 1;
        } else if child.local() != "Fallback" {
            collect_runs_mut(child, counter, visit);
        }
    }
}

const TEXT_PARTS: [&str; 7] = [
    "t",
    "tab",
    "br",
    "cr",
    "noBreakHyphen",
    "softHyphen",
    "lastRenderedPageBreak",
];

fn is_plain_run(run: &Element) -> bool {
    run.elements().all(|child| {
        child.is("rPr")
            || (TEXT_PARTS.contains(&child.local())
                && !(child.is("br") && child.attr("w:type") == Some("page")))
    })
}

struct Reader<'a> {
    package: &'a mut Package,
    rels: Vec<Relationship>,
    styles: Styles,
    numbering: Numbering,
    run_ids: HashMap<*const Element, u32>,
    paragraph_ids: HashMap<*const Element, u32>,
    image_budget: usize,
    fields: Vec<bool>,
}

impl Reader<'_> {
    fn image(&mut self, rel_id: &str, width: f32, height: f32) -> Option<Image> {
        let rel = self
            .rels
            .iter()
            .find(|rel| rel.id == rel_id && !rel.external)?;
        let extension = rel
            .target
            .rsplit('.')
            .next()
            .unwrap_or_default()
            .to_ascii_lowercase();
        let mime = match extension.as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" | "jfif" => "image/jpeg",
            "gif" => "image/gif",
            "bmp" => "image/bmp",
            "webp" => "image/webp",
            "svg" => "image/svg+xml",
            _ => return None,
        };
        let bytes = self.package.read(&rel.target).ok().flatten()?;
        if bytes.len() > self.image_budget {
            return None;
        }
        self.image_budget -= bytes.len();
        let src = format!(
            "data:{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(&bytes)
        );
        Some(Image {
            src,
            width,
            height,
            bytes,
        })
    }

    fn drawing_image(&mut self, drawing: &Element) -> Option<Image> {
        let blip = drawing.find("blip")?;
        let id = blip.attr("r:embed")?;
        let extent = drawing.find("extent");
        let size = |name: &str| {
            extent
                .and_then(|extent| extent.attr(name))
                .and_then(|value| value.parse::<f32>().ok())
                .map(|emu| emu / EMU_PER_PX)
                .unwrap_or(200.0)
        };
        self.image(id, size("cx"), size("cy"))
    }

    fn pict_image(&mut self, pict: &Element) -> Option<Image> {
        let data = pict.find("imagedata")?;
        let id = data.attr("r:id")?;
        let style = pict
            .find("shape")
            .and_then(|shape| shape.attr("style"))
            .unwrap_or_default();
        let dimension = |name: &str| {
            style.split(';').find_map(|part| {
                let (key, value) = part.split_once(':')?;
                (key.trim() == name).then(|| {
                    let value = value.trim();
                    let number: f32 = value
                        .trim_end_matches(|c: char| c.is_ascii_alphabetic())
                        .parse()
                        .ok()?;
                    Some(if value.ends_with("pt") {
                        number * 4.0 / 3.0
                    } else {
                        number
                    })
                })?
            })
        };
        self.image(
            id,
            dimension("width").unwrap_or(200.0),
            dimension("height").unwrap_or(150.0),
        )
    }

    fn runs(
        &mut self,
        element: &Element,
        base: &RunProps,
        link: Option<&str>,
        out: &mut Vec<Run>,
        breaks: &mut bool,
    ) {
        for child in element.elements() {
            match child.local() {
                "r" if child.name == "w:r" => self.run(child, base, link, out, breaks),
                "hyperlink" => {
                    let target = child
                        .attr("r:id")
                        .and_then(|id| self.rels.iter().find(|rel| rel.id == id))
                        .map(|rel| rel.target.clone())
                        .or_else(|| child.attr("w:anchor").map(|anchor| format!("#{anchor}")));
                    self.runs(child, base, target.as_deref().or(link), out, breaks);
                }
                "del" | "moveFrom" | "rPr" | "pPr" | "Fallback" | "bookmarkStart"
                | "bookmarkEnd" | "proofErr" => {}
                _ => self.runs(child, base, link, out, breaks),
            }
        }
    }

    fn run(
        &mut self,
        run: &Element,
        base: &RunProps,
        link: Option<&str>,
        out: &mut Vec<Run>,
        breaks: &mut bool,
    ) {
        let id = self
            .run_ids
            .get(&(run as *const Element))
            .copied()
            .unwrap_or(u32::MAX);
        let mut props = base.clone();
        if let Some(style) = run.child("rPr").and_then(|rpr| val(rpr, "rStyle")) {
            let (_, style_rpr, _) = self.styles.resolve(style);
            props.merge(&style_rpr);
        }
        props.merge(&read_rpr(run.child("rPr")));

        let mut text = String::new();
        let mut image = None;
        let mut field_part = false;
        for child in run.elements() {
            match child.local() {
                "fldChar" => {
                    field_part = true;
                    match child.attr("w:fldCharType") {
                        Some("begin") => self.fields.push(true),
                        Some("separate") => {
                            if let Some(stage) = self.fields.last_mut() {
                                *stage = false;
                            }
                        }
                        Some("end") => {
                            self.fields.pop();
                        }
                        _ => {}
                    }
                }
                "instrText" => field_part = true,
                "t" => text.push_str(&child.text()),
                "tab" | "ptab" => text.push('\t'),
                "br" if child.attr("w:type") == Some("page") => *breaks = true,
                "br" | "cr" => text.push('\n'),
                "noBreakHyphen" => text.push('\u{2011}'),
                "sym" => {
                    if let Some(ch) = child
                        .attr("w:char")
                        .and_then(|code| u32::from_str_radix(code, 16).ok())
                        .and_then(char::from_u32)
                    {
                        text.push(if ('\u{F000}'..='\u{F0FF}').contains(&ch) {
                            '•'
                        } else {
                            ch
                        });
                    }
                }
                "drawing" => image = image.or_else(|| self.drawing_image(child)),
                "pict" | "object" => image = image.or_else(|| self.pict_image(child)),
                _ => {}
            }
        }
        let in_instructions = self.fields.last().copied().unwrap_or(false);
        if (in_instructions && !field_part) || props.hidden == Some(true) {
            return;
        }
        if text.is_empty() && image.is_none() {
            return;
        }
        out.push(Run {
            id,
            text,
            editable: id != u32::MAX
                && self.fields.is_empty()
                && !field_part
                && image.is_none()
                && is_plain_run(run),
            bold: props.bold.unwrap_or(false),
            italic: props.italic.unwrap_or(false),
            underline: props.underline.unwrap_or(false) || link.is_some(),
            strike: props.strike.unwrap_or(false),
            caps: props.caps.unwrap_or(false),
            color: props
                .color
                .clone()
                .or_else(|| link.map(|_| "#0563C1".to_string())),
            highlight: props.highlight.clone(),
            font: props.font.clone(),
            size: props.size.unwrap_or(11.0),
            vert: props.vert.clone(),
            link: link.map(str::to_string),
            image,
        });
    }

    fn paragraph(&mut self, paragraph: &Element, out: &mut Vec<Block>) {
        let ppr_element = paragraph.child("pPr");
        let style_id = ppr_element
            .and_then(|ppr| val(ppr, "pStyle"))
            .map(str::to_string)
            .or_else(|| self.styles.default_paragraph.clone());
        let mut ppr = self.styles.default_ppr.clone();
        let mut rpr = self.styles.default_rpr.clone();
        let mut heading = None;
        if let Some(style) = &style_id {
            let (style_ppr, style_rpr, style_heading) = self.styles.resolve(style);
            ppr.merge(&style_ppr);
            rpr.merge(&style_rpr);
            heading = style_heading;
        }
        let direct = read_ppr(ppr_element);
        ppr.merge(&direct);
        if direct.outline.is_some() {
            heading = direct.outline.map(|level| level.min(6));
        }

        if ppr.page_break_before == Some(true) {
            out.push(Block::PageBreak);
        }

        let mut marker = None;
        let mut indent = ppr.indent;
        let mut first_line = ppr.first_line;
        if let Some((num_id, level)) = &ppr.numbering
            && num_id != "0"
            && let Some((text, list_indent, hanging)) = self.numbering.next(num_id, *level)
        {
            marker = Some(text).filter(|text| !text.is_empty());
            if direct.indent.is_none() {
                indent = list_indent.or(indent);
            }
            if direct.first_line.is_none() {
                first_line = hanging.map(|hanging| -hanging).or(first_line);
            }
        }

        let mut mark = rpr.clone();
        mark.merge(&read_rpr(ppr_element.and_then(|ppr| ppr.child("rPr"))));

        let id = self
            .paragraph_ids
            .get(&(paragraph as *const Element))
            .copied()
            .unwrap_or(u32::MAX);
        let outside_fields = self.fields.is_empty();
        let mut runs = Vec::new();
        let mut page_break = false;
        self.runs(paragraph, &rpr, None, &mut runs, &mut page_break);
        let section_break = ppr_element.is_some_and(|ppr| ppr.child("sectPr").is_some());
        let rich = id != u32::MAX
            && outside_fields
            && self.fields.is_empty()
            && docx_format::is_rich(paragraph, is_plain_run);

        out.push(Block::Paragraph(Paragraph {
            id,
            rich,
            style: style_id.clone(),
            heading,
            align: ppr.align.filter(|align| align != "left"),
            marker,
            indent: indent.unwrap_or(0.0),
            first_line: first_line.unwrap_or(0.0),
            indent_right: ppr.indent_right.unwrap_or(0.0),
            space_before: ppr.before.unwrap_or(0.0),
            space_after: ppr.after.unwrap_or(0.0),
            line_height: ppr.line,
            shading: ppr.shading,
            size: mark.size.unwrap_or(11.0),
            runs,
        }));
        if page_break || section_break {
            out.push(Block::PageBreak);
        }
    }

    fn table(&mut self, table: &Element, out: &mut Vec<Block>) {
        let columns: Vec<f32> = table
            .child("tblGrid")
            .map(|grid| {
                grid.children_named("gridCol")
                    .filter_map(|col| twips(col.attr("w:w")))
                    .collect()
            })
            .unwrap_or_default();
        let borders = table
            .child("tblPr")
            .map(|pr| {
                pr.child("tblBorders").is_some_and(|borders| {
                    borders
                        .elements()
                        .any(|side| !matches!(side.attr("w:val"), Some("none" | "nil")))
                }) || val(pr, "tblStyle")
                    .is_some_and(|style| style.to_ascii_lowercase().contains("grid"))
            })
            .unwrap_or(false);

        let mut rows = Vec::new();
        let mut starts: Vec<Vec<usize>> = Vec::new();
        for row in table.children_named("tr") {
            let header = row
                .child("trPr")
                .is_some_and(|pr| pr.child("tblHeader").is_some());
            let mut cells = Vec::new();
            let mut row_starts = Vec::new();
            let mut column = row
                .child("trPr")
                .and_then(|pr| val(pr, "gridBefore"))
                .and_then(|before| before.parse::<usize>().ok())
                .unwrap_or(0);
            for cell in row.children_named("tc") {
                let pr = cell.child("tcPr");
                let span = pr
                    .and_then(|pr| val(pr, "gridSpan"))
                    .and_then(|span| span.parse::<u32>().ok())
                    .unwrap_or(1)
                    .max(1);
                let covered = pr.and_then(|pr| pr.child("vMerge")).is_some_and(|merge| {
                    merge.attr("w:val").is_none_or(|value| value == "continue")
                });
                let mut blocks = Vec::new();
                self.blocks(cell, &mut blocks);
                cells.push(TableCell {
                    span,
                    rowspan: 1,
                    covered,
                    fill: pr
                        .and_then(|pr| pr.child("shd"))
                        .and_then(|shd| shd.attr("w:fill"))
                        .and_then(hex_color),
                    valign: pr.and_then(|pr| val(pr, "vAlign")).map(str::to_string),
                    blocks,
                });
                row_starts.push(column);
                column += span as usize;
            }
            starts.push(row_starts);
            rows.push(TableRow { header, cells });
        }

        for r in 0..rows.len() {
            for c in 0..rows[r].cells.len() {
                if rows[r].cells[c].covered {
                    continue;
                }
                let start = starts[r][c];
                let mut span = 1;
                while let Some(next) = rows.get(r + span) {
                    let Some(index) = starts[r + span].iter().position(|&s| s == start) else {
                        break;
                    };
                    if !next.cells[index].covered {
                        break;
                    }
                    span += 1;
                }
                rows[r].cells[c].rowspan = span as u32;
            }
        }

        out.push(Block::Table(Table {
            columns,
            borders,
            rows,
        }));
    }

    fn blocks(&mut self, container: &Element, out: &mut Vec<Block>) {
        for child in container.elements() {
            match child.local() {
                "p" => self.paragraph(child, out),
                "tbl" => self.table(child, out),
                "sdt" | "sdtContent" | "customXml" | "ins" | "moveTo" | "AlternateContent"
                | "Choice" => self.blocks(child, out),
                _ => {}
            }
        }
    }
}

pub fn read(bytes: Vec<u8>) -> Result<WordDocument, DocError> {
    let mut package = Package::open(bytes)?;
    let part = package.office_document("word/document.xml", "This is not a Word document.")?;
    let doc = package.read_xml(&part)?.ok_or_else(DocError::corrupt)?;
    let rels = relationships(&mut package, &part)?;
    let part_of = |suffix: &str| {
        rels.iter()
            .find(|rel| rel.kind.ends_with(suffix))
            .map(|rel| rel.target.clone())
    };
    let styles = match part_of("/styles") {
        Some(path) => Styles::load(package.read_xml(&path)?),
        None => Styles::default(),
    };
    let numbering = match part_of("/numbering") {
        Some(path) => Numbering::load(package.read_xml(&path)?),
        None => Numbering::default(),
    };

    let mut paragraphs = Vec::new();
    docx_format::collect_paragraphs(&doc.root, &mut paragraphs);
    let paragraph_ids = paragraphs
        .iter()
        .enumerate()
        .map(|(index, paragraph)| (*paragraph as *const Element, index as u32))
        .collect();

    let mut ordered = Vec::new();
    collect_runs(&doc.root, &mut ordered);
    let run_ids = ordered
        .iter()
        .enumerate()
        .map(|(index, run)| (*run as *const Element, index as u32))
        .collect();

    let body = doc.root.child("body").ok_or_else(DocError::corrupt)?;
    let section = body.child("sectPr");
    let size = section.and_then(|s| s.child("pgSz"));
    let margins = section.and_then(|s| s.child("pgMar"));
    let read_size = |element: Option<&Element>, name: &str, fallback: f32| {
        twips(element.and_then(|e| e.attr(name))).unwrap_or(fallback / TWIPS_PER_PX)
    };
    let page = Page {
        width: read_size(size, "w:w", 11906.0),
        height: read_size(size, "w:h", 16838.0),
        margin_top: read_size(margins, "w:top", 1440.0),
        margin_right: read_size(margins, "w:right", 1440.0),
        margin_bottom: read_size(margins, "w:bottom", 1440.0),
        margin_left: read_size(margins, "w:left", 1440.0),
    };

    let mut reader = Reader {
        package: &mut package,
        rels,
        styles,
        numbering,
        run_ids,
        paragraph_ids,
        image_budget: MAX_IMAGE_BYTES,
        fields: Vec::new(),
    };
    let mut blocks = Vec::new();
    reader.blocks(body, &mut blocks);
    while matches!(blocks.last(), Some(Block::PageBreak)) {
        blocks.pop();
    }
    let styles = reader.styles.options();
    Ok(WordDocument {
        page,
        blocks,
        styles,
    })
}

fn set_run_text(run: &mut Element, text: &str) {
    run.children.retain(|node| match node {
        Node::Element(element) => !TEXT_PARTS.contains(&element.local()),
        Node::Text(_) => false,
        Node::Raw(_) => true,
    });
    let mut push = |element: Element| run.children.push(Node::Element(element));
    for (line_index, line) in text.split('\n').enumerate() {
        if line_index > 0 {
            push(Element::new("w:br"));
        }
        for (part_index, part) in line.split('\t').enumerate() {
            if part_index > 0 {
                push(Element::new("w:tab"));
            }
            if !part.is_empty() {
                let mut t = Element::new("w:t");
                t.set_attr("xml:space", "preserve");
                t.children.push(Node::Text(part.to_string()));
                push(t);
            }
        }
    }
}

#[cfg(test)]
pub fn patch(bytes: Vec<u8>, edits: &[RunEdit]) -> Result<Vec<u8>, DocError> {
    patch_all(bytes, edits, &[])
}

fn changed() -> DocError {
    DocError::new("The document changed since it was opened. Reload it and try again.")
}

pub fn patch_all(
    bytes: Vec<u8>,
    edits: &[RunEdit],
    paragraphs: &[docx_format::ParagraphEdit],
) -> Result<Vec<u8>, DocError> {
    let mut package = Package::open(bytes)?;
    let part = package.office_document("word/document.xml", "This is not a Word document.")?;
    let mut doc = package.read_xml(&part)?.ok_or_else(DocError::corrupt)?;

    let wanted_bases: std::collections::HashSet<u32> = paragraphs
        .iter()
        .flat_map(|edit| edit.runs.iter().flatten())
        .filter_map(|segment| segment.base)
        .collect();
    let mut ordered = Vec::new();
    collect_runs(&doc.root, &mut ordered);
    let base_properties: HashMap<u32, Option<Element>> = ordered
        .iter()
        .enumerate()
        .filter(|(index, _)| wanted_bases.contains(&(*index as u32)))
        .map(|(index, run)| (index as u32, run.child("rPr").cloned()))
        .collect();
    let mut all_paragraphs = Vec::new();
    docx_format::collect_paragraphs(&doc.root, &mut all_paragraphs);
    let first_run_properties: HashMap<u32, Option<Element>> = paragraphs
        .iter()
        .filter_map(|edit| {
            let paragraph = all_paragraphs.get(edit.paragraph as usize)?;
            let first = paragraph
                .children_named("r")
                .next()
                .and_then(|run| run.child("rPr").cloned());
            Some((edit.paragraph, first))
        })
        .collect();

    let mut wanted: HashMap<u32, &str> = edits
        .iter()
        .map(|edit| (edit.run, edit.text.as_str()))
        .collect();
    let mut problem = false;
    let mut counter = 0;
    let mut field_depth = 0usize;
    collect_runs_mut(&mut doc.root, &mut counter, &mut |id, run| {
        let mut field_part = false;
        for child in run.elements() {
            match (child.local(), child.attr("w:fldCharType")) {
                ("fldChar", Some("begin")) => {
                    field_depth += 1;
                    field_part = true;
                }
                ("fldChar", Some("end")) => {
                    field_depth = field_depth.saturating_sub(1);
                    field_part = true;
                }
                ("fldChar" | "instrText", _) => field_part = true,
                _ => {}
            }
        }
        if let Some(text) = wanted.remove(&id) {
            if field_depth == 0 && !field_part && is_plain_run(run) {
                set_run_text(run, text);
            } else {
                problem = true;
            }
        }
    });
    if problem || !wanted.is_empty() {
        return Err(changed());
    }

    let mut by_paragraph: HashMap<u32, &docx_format::ParagraphEdit> = paragraphs
        .iter()
        .map(|edit| (edit.paragraph, edit))
        .collect();
    let mut counter = 0;
    docx_format::collect_paragraphs_mut(&mut doc.root, &mut counter, &mut |id, paragraph| {
        let Some(edit) = by_paragraph.remove(&id) else {
            return;
        };
        if let Some(segments) = &edit.runs {
            if !docx_format::is_rich(paragraph, is_plain_run) {
                problem = true;
                return;
            }
            let fallback = first_run_properties.get(&id).cloned().flatten();
            docx_format::rewrite_runs(
                paragraph,
                segments,
                &base_properties,
                fallback.as_ref(),
                set_run_text,
            );
        }
        docx_format::set_paragraph_properties(
            paragraph,
            edit.align.as_deref(),
            edit.style.as_deref(),
        );
    });
    if problem || !by_paragraph.is_empty() {
        return Err(changed());
    }

    let mut replace = HashMap::new();
    replace.insert(part, xml::serialize(&doc));
    package.rewrite(&replace, &Default::default())
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::service::documents::xlsx::tests::build;

    const W: &str = r#"xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main""#;

    pub fn sample() -> Vec<u8> {
        let document = format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {W}><w:body>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Server rules</w:t></w:r></w:p>
<w:p><w:r><w:t xml:space="preserve">Be </w:t></w:r><w:r><w:rPr><w:b/><w:color w:val="FF0000"/></w:rPr><w:t>kind</w:t></w:r><w:r><w:t xml:space="preserve"> to &amp; others.</w:t></w:r></w:p>
<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>No griefing</w:t></w:r></w:p>
<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>No spam</w:t></w:r></w:p>
<w:p><w:hyperlink r:id="rId9"><w:r><w:t>Website</w:t></w:r></w:hyperlink><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>PAGE</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>3</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>
<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid>
<w:tr><w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>Rank</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Owner</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc><w:tc><w:p><w:r><w:t>Admin</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
<w:p><w:r><w:drawing><wp:inline><wp:extent cx="952500" cy="476250"/><a:graphic><a:graphicData><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:blipFill><a:blip r:embed="rId5"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r><w:r><w:br w:type="page"/></w:r></w:p>
<w:p><w:r><w:t>Last page</w:t></w:r></w:p>
<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1080" w:bottom="1440" w:left="1080"/></w:sectPr></w:body></w:document>"#
        );
        let styles = r#"<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:after="160"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style></w:styles>"#;
        let numbering = r#"<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>"#;
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/><Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com" TargetMode="External"/></Relationships>"#;
        let root_rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#;
        build(&[
            (
                "[Content_Types].xml",
                "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"/>",
            ),
            ("_rels/.rels", root_rels),
            ("word/document.xml", &document),
            ("word/_rels/document.xml.rels", rels),
            ("word/styles.xml", styles),
            ("word/numbering.xml", numbering),
            ("word/media/logo.png", "\u{89}PNG fake"),
        ])
    }

    fn paragraph(block: &Block) -> &Paragraph {
        match block {
            Block::Paragraph(paragraph) => paragraph,
            other => panic!("expected a paragraph, got {other:?}"),
        }
    }

    #[test]
    fn reads_structure_and_formatting() {
        let doc = read(sample()).unwrap();
        assert_eq!(doc.page.width, 816.0);
        assert_eq!(doc.page.margin_left, 72.0);
        let heading = paragraph(&doc.blocks[0]);
        assert_eq!(heading.heading, Some(1));
        assert!(heading.runs[0].bold);
        assert_eq!(heading.runs[0].size, 16.0);
        let body = paragraph(&doc.blocks[1]);
        assert_eq!(
            body.runs
                .iter()
                .map(|run| run.text.as_str())
                .collect::<String>(),
            "Be kind to & others."
        );
        assert!(body.runs[1].bold && body.runs[1].color.as_deref() == Some("#FF0000"));
        assert_eq!(body.space_after, 160.0 / 15.0);
        assert_eq!(paragraph(&doc.blocks[2]).marker.as_deref(), Some("1."));
        assert_eq!(paragraph(&doc.blocks[3]).marker.as_deref(), Some("2."));
        assert_eq!(paragraph(&doc.blocks[3]).indent, 48.0);
        let links = paragraph(&doc.blocks[4]);
        assert_eq!(links.runs[0].link.as_deref(), Some("https://example.com"));
        assert_eq!(
            links
                .runs
                .iter()
                .map(|run| run.text.as_str())
                .collect::<Vec<_>>(),
            vec!["Website", "3"]
        );
        assert!(!links.runs[1].editable);
        let Block::Table(table) = &doc.blocks[5] else {
            panic!("expected a table")
        };
        assert!(table.borders);
        assert_eq!(table.columns, vec![200.0, 200.0]);
        assert_eq!(table.rows[0].cells[0].rowspan, 2);
        assert!(table.rows[1].cells[0].covered);
        let image = paragraph(&doc.blocks[6]).runs[0].image.as_ref().unwrap();
        assert_eq!((image.width, image.height), (100.0, 50.0));
        assert!(image.src.starts_with("data:image/png;base64,"));
        assert!(matches!(doc.blocks[7], Block::PageBreak));
        assert_eq!(paragraph(&doc.blocks[8]).runs[0].text, "Last page");
    }

    #[test]
    fn saves_text_edits_in_place() {
        let doc = read(sample()).unwrap();
        let kind = paragraph(&doc.blocks[1]).runs[1].clone();
        let rest = paragraph(&doc.blocks[1]).runs[2].clone();
        let saved = patch(
            sample(),
            &[
                RunEdit {
                    run: kind.id,
                    text: "very kind".into(),
                },
                RunEdit {
                    run: rest.id,
                    text: " to others.\tThanks\nLine two".into(),
                },
            ],
        )
        .unwrap();
        let reread = read(saved.clone()).unwrap();
        let body = paragraph(&reread.blocks[1]);
        assert_eq!(body.runs[1].text, "very kind");
        assert!(body.runs[1].bold, "formatting kept");
        assert_eq!(body.runs[2].text, " to others.\tThanks\nLine two");
        let mut package = Package::open(saved).unwrap();
        assert_eq!(
            package.read("word/media/logo.png").unwrap().unwrap(),
            "\u{89}PNG fake".as_bytes()
        );

        let field = paragraph(&doc.blocks[4]).runs[1].id;
        assert!(
            patch(
                sample(),
                &[RunEdit {
                    run: field,
                    text: "x".into()
                }]
            )
            .is_err()
        );
        assert!(
            patch(
                sample(),
                &[RunEdit {
                    run: 9999,
                    text: "x".into()
                }]
            )
            .is_err()
        );
    }
}
