use super::xml::{Element, Node};
use serde::Deserialize;
use std::collections::HashMap;
use utoipa::ToSchema;

#[derive(Deserialize, ToSchema, Clone, Debug, Default)]
pub struct Segment {
    #[serde(default)]
    pub base: Option<u32>,
    pub text: String,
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
    pub highlight: Option<String>,
    #[serde(default)]
    pub size: Option<f32>,
    #[serde(default)]
    pub font: Option<String>,
}

#[derive(Deserialize, ToSchema, Clone, Debug, Default)]
pub struct ParagraphEdit {
    pub paragraph: u32,
    #[serde(default)]
    pub runs: Option<Vec<Segment>>,
    #[serde(default)]
    pub align: Option<String>,
    #[serde(default)]
    pub style: Option<String>,
}

pub fn collect_paragraphs<'a>(element: &'a Element, out: &mut Vec<&'a Element>) {
    for child in element.elements() {
        if child.name == "w:p" {
            out.push(child);
        } else if child.name != "w:r" && child.local() != "Fallback" {
            collect_paragraphs(child, out);
        }
    }
}

pub fn collect_paragraphs_mut(
    element: &mut Element,
    counter: &mut u32,
    visit: &mut dyn FnMut(u32, &mut Element),
) {
    for child in element.elements_mut() {
        if child.name == "w:p" {
            visit(*counter, child);
            *counter += 1;
        } else if child.name != "w:r" && child.local() != "Fallback" {
            collect_paragraphs_mut(child, counter, visit);
        }
    }
}

const KEEP_AROUND_RUNS: [&str; 7] = [
    "pPr",
    "bookmarkStart",
    "bookmarkEnd",
    "proofErr",
    "permStart",
    "permEnd",
    "commentRangeStart",
];

pub fn is_rich(paragraph: &Element, plain_run: impl Fn(&Element) -> bool) -> bool {
    paragraph.elements().all(|child| {
        if child.name == "w:r" {
            plain_run(child)
        } else {
            KEEP_AROUND_RUNS.contains(&child.local()) || child.local() == "commentRangeEnd"
        }
    })
}

const RPR_ORDER: [&str; 39] = [
    "rStyle",
    "rFonts",
    "b",
    "bCs",
    "i",
    "iCs",
    "caps",
    "smallCaps",
    "strike",
    "dstrike",
    "outline",
    "shadow",
    "emboss",
    "imprint",
    "noProof",
    "snapToGrid",
    "vanish",
    "webHidden",
    "color",
    "spacing",
    "w",
    "kern",
    "position",
    "sz",
    "szCs",
    "highlight",
    "u",
    "effect",
    "bdr",
    "shd",
    "fitText",
    "vertAlign",
    "rtl",
    "cs",
    "em",
    "lang",
    "eastAsianLayout",
    "specVanish",
    "oMath",
];

const PPR_ORDER: [&str; 36] = [
    "pStyle",
    "keepNext",
    "keepLines",
    "pageBreakBefore",
    "framePr",
    "widowControl",
    "numPr",
    "suppressLineNumbers",
    "pBdr",
    "shd",
    "tabs",
    "suppressAutoHyphens",
    "kinsoku",
    "wordWrap",
    "overflowPunct",
    "topLinePunct",
    "autoSpaceDE",
    "autoSpaceDN",
    "bidi",
    "adjustRightInd",
    "snapToGrid",
    "spacing",
    "ind",
    "contextualSpacing",
    "mirrorIndents",
    "suppressOverlap",
    "jc",
    "textDirection",
    "textAlignment",
    "textboxTightWrap",
    "outlineLvl",
    "divId",
    "cnfStyle",
    "rPr",
    "sectPr",
    "pPrChange",
];

fn remove(parent: &mut Element, local: &str) {
    parent
        .children
        .retain(|node| !matches!(node, Node::Element(element) if element.is(local)));
}

fn set_child(parent: &mut Element, local: &str, attrs: &[(&str, &str)]) {
    remove(parent, local);
    let mut element = Element::new(format!("w:{local}"));
    for (key, value) in attrs {
        element.set_attr(key, *value);
    }
    parent.children.push(Node::Element(element));
}

fn hex(value: &str) -> Option<String> {
    let value = value.trim_start_matches('#');
    (value.len() == 6 && value.chars().all(|c| c.is_ascii_hexdigit())).then(|| value.to_uppercase())
}

fn set_toggle(rpr: &mut Element, locals: &[&str], value: Option<bool>) {
    let Some(value) = value else { return };
    for local in locals {
        if value {
            set_child(rpr, local, &[]);
        } else {
            set_child(rpr, local, &[("w:val", "0")]);
        }
    }
}

pub fn segment_properties(base: Option<&Element>, segment: &Segment) -> Option<Element> {
    let mut rpr = base.cloned().unwrap_or_else(|| Element::new("w:rPr"));
    set_toggle(&mut rpr, &["b", "bCs"], segment.bold);
    set_toggle(&mut rpr, &["i", "iCs"], segment.italic);
    set_toggle(&mut rpr, &["strike"], segment.strike);
    if let Some(underline) = segment.underline {
        set_child(
            &mut rpr,
            "u",
            &[("w:val", if underline { "single" } else { "none" })],
        );
    }
    if let Some(color) = &segment.color {
        match hex(color) {
            Some(value) => set_child(&mut rpr, "color", &[("w:val", &value)]),
            None => remove(&mut rpr, "color"),
        }
    }
    if let Some(highlight) = &segment.highlight {
        remove(&mut rpr, "highlight");
        match hex(highlight) {
            Some(value) => set_child(
                &mut rpr,
                "shd",
                &[("w:val", "clear"), ("w:color", "auto"), ("w:fill", &value)],
            ),
            None => remove(&mut rpr, "shd"),
        }
    }
    if let Some(size) = segment.size {
        let half_points = ((size.clamp(1.0, 1638.0)) * 2.0).round().to_string();
        set_child(&mut rpr, "sz", &[("w:val", &half_points)]);
        set_child(&mut rpr, "szCs", &[("w:val", &half_points)]);
    }
    if let Some(font) = segment
        .font
        .as_deref()
        .map(str::trim)
        .filter(|font| !font.is_empty())
    {
        let east_asia = rpr
            .child("rFonts")
            .and_then(|fonts| fonts.attr("w:eastAsia"))
            .map(str::to_string);
        let mut attrs = vec![("w:ascii", font), ("w:hAnsi", font), ("w:cs", font)];
        if let Some(east_asia) = east_asia.as_deref() {
            attrs.push(("w:eastAsia", east_asia));
        }
        set_child(&mut rpr, "rFonts", &attrs);
    }
    rpr.sort_children(&RPR_ORDER);
    (!rpr.children.is_empty()).then_some(rpr)
}

pub fn rewrite_runs(
    paragraph: &mut Element,
    segments: &[Segment],
    base_properties: &HashMap<u32, Option<Element>>,
    fallback: Option<&Element>,
    set_text: impl Fn(&mut Element, &str),
) {
    let first_run = paragraph
        .children
        .iter()
        .position(|node| matches!(node, Node::Element(element) if element.name == "w:r"));
    paragraph
        .children
        .retain(|node| !matches!(node, Node::Element(element) if element.name == "w:r"));
    let insert_at = first_run
        .unwrap_or(paragraph.children.len())
        .min(paragraph.children.len());
    let mut runs = Vec::new();
    for segment in segments {
        if segment.text.is_empty() {
            continue;
        }
        let base = segment
            .base
            .and_then(|id| base_properties.get(&id).cloned().flatten())
            .or_else(|| fallback.cloned());
        let mut run = Element::new("w:r");
        if let Some(rpr) = segment_properties(base.as_ref(), segment) {
            run.children.push(Node::Element(rpr));
        }
        set_text(&mut run, &segment.text);
        runs.push(Node::Element(run));
    }
    paragraph.children.splice(insert_at..insert_at, runs);
}

pub fn set_paragraph_properties(paragraph: &mut Element, align: Option<&str>, style: Option<&str>) {
    if align.is_none() && style.is_none() {
        return;
    }
    if paragraph.child("pPr").is_none() {
        paragraph
            .children
            .insert(0, Node::Element(Element::new("w:pPr")));
    }
    let ppr = paragraph.child_mut("pPr").expect("just inserted");
    if let Some(align) = align {
        let value = match align {
            "justify" => "both",
            "center" | "right" | "left" => align,
            _ => "",
        };
        if value.is_empty() {
            remove(ppr, "jc");
        } else {
            set_child(ppr, "jc", &[("w:val", value)]);
        }
    }
    if let Some(style) = style {
        if style.is_empty() {
            remove(ppr, "pStyle");
        } else {
            set_child(ppr, "pStyle", &[("w:val", style)]);
        }
    }
    ppr.sort_children(&PPR_ORDER);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::service::documents::{
        docx::{self, Block, Paragraph, tests::sample},
        package::Package,
    };

    fn paragraphs(doc: &docx::WordDocument) -> Vec<&Paragraph> {
        doc.blocks
            .iter()
            .filter_map(|block| match block {
                Block::Paragraph(paragraph) => Some(paragraph),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn rewrites_a_paragraph_with_formatting() {
        let doc = docx::read(sample()).unwrap();
        let list = paragraphs(&doc);
        assert!(list[1].rich);
        assert!(
            !list[4].rich,
            "links and fields keep the paragraph text-only"
        );
        assert!(
            doc.styles
                .iter()
                .any(|style| style.id == "Heading1" && style.name == "Heading 1")
        );
        let body = list[1];
        let (be, kind, rest) = (body.runs[0].id, body.runs[1].id, body.runs[2].id);

        let edit = ParagraphEdit {
            paragraph: body.id,
            runs: Some(vec![
                Segment {
                    base: Some(be),
                    text: "Be ".into(),
                    ..Segment::default()
                },
                Segment {
                    base: Some(kind),
                    text: "very ".into(),
                    italic: Some(true),
                    color: Some("#0000FF".into()),
                    ..Segment::default()
                },
                Segment {
                    base: Some(kind),
                    text: "kind".into(),
                    ..Segment::default()
                },
                Segment {
                    base: Some(rest),
                    text: " to others.".into(),
                    highlight: Some("#FFFF00".into()),
                    size: Some(14.0),
                    font: Some("Arial".into()),
                    ..Segment::default()
                },
            ]),
            align: Some("center".into()),
            style: Some("Heading1".into()),
        };
        let link_paragraph = ParagraphEdit {
            paragraph: list[4].id,
            align: Some("right".into()),
            ..ParagraphEdit::default()
        };
        let saved = docx::patch_all(sample(), &[], &[edit, link_paragraph]).unwrap();

        let reread = docx::read(saved.clone()).unwrap();
        let list = paragraphs(&reread);
        let body = list[1];
        assert_eq!(body.align.as_deref(), Some("center"));
        assert_eq!(body.heading, Some(1));
        let texts: Vec<&str> = body.runs.iter().map(|run| run.text.as_str()).collect();
        assert_eq!(texts, vec!["Be ", "very ", "kind", " to others."]);
        let very = &body.runs[1];
        assert!(
            very.bold && very.italic,
            "bold comes from the base run, italic is new"
        );
        assert_eq!(very.color.as_deref(), Some("#0000FF"));
        assert_eq!(body.runs[2].color.as_deref(), Some("#FF0000"));
        let last = &body.runs[3];
        assert_eq!(last.highlight.as_deref(), Some("#FFFF00"));
        assert_eq!(last.size, 14.0);
        assert_eq!(last.font.as_deref(), Some("Arial"));
        assert_eq!(list[4].align.as_deref(), Some("right"));
        assert_eq!(
            list[4].runs[0].link.as_deref(),
            Some("https://example.com"),
            "the link survives"
        );

        let mut package = Package::open(saved).unwrap();
        let xml = String::from_utf8(package.read("word/document.xml").unwrap().unwrap()).unwrap();
        let run = &xml[xml
            .find("very </w:t>")
            .map(|end| xml[..end].rfind("<w:r>").unwrap())
            .unwrap()..];
        let order: Vec<usize> = ["<w:b/>", "<w:i/>", "<w:color "]
            .iter()
            .map(|tag| run.find(tag).unwrap())
            .collect();
        assert!(
            order.windows(2).all(|pair| pair[0] < pair[1]),
            "rPr in schema order"
        );
        let ppr = &xml[xml.find("<w:pStyle w:val=\"Heading1\"/>").unwrap()..];
        assert!(ppr.find("<w:pStyle").unwrap() < ppr.find("<w:jc").unwrap());
    }

    #[test]
    fn refuses_to_restyle_paragraphs_with_links_or_fields() {
        let doc = docx::read(sample()).unwrap();
        let link = paragraphs(&doc)[4];
        let edit = ParagraphEdit {
            paragraph: link.id,
            runs: Some(vec![Segment {
                text: "gone".into(),
                ..Segment::default()
            }]),
            ..ParagraphEdit::default()
        };
        assert!(docx::patch_all(sample(), &[], &[edit]).is_err());
        let missing = ParagraphEdit {
            paragraph: 999,
            align: Some("left".into()),
            ..ParagraphEdit::default()
        };
        assert!(docx::patch_all(sample(), &[], &[missing]).is_err());
    }
}
