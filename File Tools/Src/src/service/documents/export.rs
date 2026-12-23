use super::{
    DocError, csv, docx,
    layout::{
        Align, Block, FontKind, ImageBlock, Layout, PageSetup, ParagraphBlock, Span, Style,
        TableBlock, TableCellBlock, rgb_from_hex,
    },
    pdf,
    sheet::{Book, CellStyle},
    xlsx,
};
use std::collections::{HashMap, HashSet};

const PX: f32 = 0.75;
const MAX_TEXT_BYTES: usize = 8 * 1024 * 1024;
const MAX_SHEET_ROWS: u32 = 20_000;
const MAX_SHEET_COLS: u32 = 60;

pub const IMAGE_EXTENSIONS: [&str; 9] = [
    "png", "jpg", "jpeg", "gif", "bmp", "webp", "tif", "tiff", "tga",
];

fn is_text(bytes: &[u8]) -> bool {
    let head = &bytes[..bytes.len().min(8192)];
    !head.contains(&0)
        && (std::str::from_utf8(head).is_ok()
            || std::str::from_utf8(&head[..head.len().saturating_sub(3)]).is_ok())
}

pub fn export(bytes: Vec<u8>, file_name: &str) -> Result<Vec<u8>, DocError> {
    let extension = file_name
        .rsplit_once('.')
        .map(|(_, ext)| ext.to_ascii_lowercase())
        .unwrap_or_default();
    match extension.as_str() {
        "pdf" => Err(DocError::new("This file is already a PDF.")),
        "docx" => word(bytes),
        "xlsx" | "xlsm" => book(&xlsx::read(bytes)?),
        "csv" | "tsv" => {
            let name = file_name.rsplit('/').next().unwrap_or(file_name);
            book(&csv::read(&bytes, name, &extension)?)
        }
        ext if IMAGE_EXTENSIONS.contains(&ext) => pdf::images_to_pdf(&[bytes], pdf::PageSize::A4),
        _ if is_text(&bytes) => text(&bytes),
        _ => Err(DocError::new(
            "This kind of file can't be turned into a PDF.",
        )),
    }
}

fn run_style(run: &docx::Run) -> Style {
    let mut style = Style::new(FontKind::sans(run.bold, run.italic), run.size.max(1.0));
    if run.vert.is_some() {
        style.size *= 0.7;
    }
    style.color = run
        .color
        .as_deref()
        .and_then(rgb_from_hex)
        .unwrap_or((0.0, 0.0, 0.0));
    style.underline = run.underline;
    style.strike = run.strike;
    style.background = run.highlight.as_deref().and_then(rgb_from_hex);
    style
}

fn align(value: Option<&str>) -> Align {
    match value {
        Some("center") => Align::Center,
        Some("right") => Align::Right,
        _ => Align::Left,
    }
}

fn word_blocks(blocks: &[docx::Block], out: &mut Vec<Block>) {
    for block in blocks {
        match block {
            docx::Block::PageBreak => out.push(Block::PageBreak),
            docx::Block::Paragraph(paragraph) => {
                let mut spans = Vec::new();
                let mut images = Vec::new();
                for run in &paragraph.runs {
                    if let Some(image) = &run.image {
                        images.push(ImageBlock {
                            bytes: image.bytes.clone(),
                            width: image.width * PX,
                            height: image.height * PX,
                        });
                    }
                    if !run.text.is_empty() {
                        let text = if run.caps {
                            run.text.to_uppercase()
                        } else {
                            run.text.clone()
                        };
                        spans.push(Span {
                            text,
                            style: run_style(run),
                        });
                    }
                }
                let only_images =
                    !images.is_empty() && spans.iter().all(|span| span.text.trim().is_empty());
                if !only_images {
                    let marker = paragraph.marker.as_ref().map(|marker| Span {
                        text: marker.clone(),
                        style: paragraph
                            .runs
                            .first()
                            .map(run_style)
                            .unwrap_or_else(|| Style::new(FontKind::Regular, paragraph.size)),
                    });
                    out.push(Block::Paragraph(ParagraphBlock {
                        spans,
                        marker,
                        align: align(paragraph.align.as_deref()),
                        indent: paragraph.indent * PX,
                        indent_right: paragraph.indent_right * PX,
                        first_line: paragraph.first_line * PX,
                        space_before: paragraph.space_before * PX,
                        space_after: paragraph.space_after * PX,
                        line_height: paragraph.line_height.unwrap_or(1.0),
                        background: paragraph.shading.as_deref().and_then(rgb_from_hex),
                        empty_size: paragraph.size,
                    }));
                }
                if !images.is_empty() {
                    out.push(Block::Images(images, align(paragraph.align.as_deref())));
                }
            }
            docx::Block::Table(table) => {
                let rows = table
                    .rows
                    .iter()
                    .map(|row| {
                        row.cells
                            .iter()
                            .map(|cell| {
                                let mut content = Vec::new();
                                if !cell.covered {
                                    word_blocks(&cell.blocks, &mut content);
                                }
                                TableCellBlock {
                                    span: cell.span as usize,
                                    content,
                                    fill: cell.fill.as_deref().and_then(rgb_from_hex),
                                }
                            })
                            .collect()
                    })
                    .collect();
                out.push(Block::Table(TableBlock {
                    columns: table.columns.clone(),
                    rows,
                    borders: table.borders,
                    header_rows: table.rows.iter().take_while(|row| row.header).count(),
                }));
            }
        }
    }
}

fn word(bytes: Vec<u8>) -> Result<Vec<u8>, DocError> {
    let document = docx::read(bytes)?;
    let page = &document.page;
    let setup = PageSetup {
        width: page.width * PX,
        height: page.height * PX,
        margin_top: page.margin_top * PX,
        margin_right: page.margin_right.max(24.0) * PX,
        margin_bottom: page.margin_bottom * PX,
        margin_left: page.margin_left.max(24.0) * PX,
    };
    let mut blocks = Vec::new();
    word_blocks(&document.blocks, &mut blocks);
    let mut layout = Layout::new(setup);
    layout.add(&blocks)?;
    layout.finish()
}

fn cell_style(style: &CellStyle, base_size: f32) -> Style {
    let size = style
        .size
        .map_or(base_size, |size| (size * base_size / 11.0).clamp(5.0, 24.0));
    let mut out = Style::new(FontKind::sans(style.bold, style.italic), size);
    out.color = style
        .color
        .as_deref()
        .and_then(rgb_from_hex)
        .unwrap_or((0.0, 0.0, 0.0));
    out.underline = style.underline;
    out.strike = style.strike;
    out
}

struct SheetSpan {
    width: usize,
    show_content: bool,
}

fn merge_spans(merges: &[[u32; 4]], rows: u32, columns: &[u32]) -> HashMap<(u32, u32), SheetSpan> {
    let mut spans = HashMap::new();
    for &[r1, c1, r2, c2] in merges {
        let mut visible = columns
            .iter()
            .copied()
            .filter(|col| (c1..=c2).contains(col));
        let Some(first) = visible.next() else {
            continue;
        };
        let width = 1 + visible.count();
        for row in r1..rows.min(r2.saturating_add(1)) {
            spans.insert(
                (row, first),
                SheetSpan {
                    width,
                    show_content: row == r1 && first == c1,
                },
            );
        }
    }
    spans
}

fn book(book: &Book) -> Result<Vec<u8>, DocError> {
    let mut layout: Option<Layout> = None;
    let visible: Vec<_> = book
        .sheets
        .iter()
        .filter(|sheet| !sheet.hidden && !sheet.cells.is_empty())
        .collect();
    if visible.is_empty() {
        return Err(DocError::new("The spreadsheet is empty."));
    }
    for sheet in &visible {
        let rows = sheet.rows.min(MAX_SHEET_ROWS);
        let cols = sheet.cols.clamp(1, MAX_SHEET_COLS);
        let shown_cols: Vec<u32> = (0..cols)
            .filter(|col| !sheet.hidden_cols.contains(col))
            .collect();
        let widths: HashMap<u32, f32> = sheet.col_widths.iter().copied().collect();
        let columns: Vec<_> = shown_cols
            .iter()
            .map(|col| widths.get(col).copied().unwrap_or(sheet.default_col_width))
            .collect();
        let total_width: f32 = columns.iter().sum();
        let landscape = total_width > 700.0;
        let setup = PageSetup::a4(landscape);
        let base_size = if total_width * PX > setup.width - 96.0 {
            (9.0 * (setup.width - 96.0) / (total_width * PX)).clamp(5.0, 9.0)
        } else {
            9.0
        };

        match layout.as_mut() {
            None => layout = Some(Layout::new(setup)),
            Some(layout) => layout.next_section(setup)?,
        }
        let layout = layout.as_mut().unwrap();

        if visible.len() > 1 {
            layout.add(&[Block::Paragraph(ParagraphBlock {
                spans: vec![Span {
                    text: sheet.name.clone(),
                    style: Style::new(FontKind::Bold, 13.0),
                }],
                space_after: 6.0,
                line_height: 1.0,
                empty_size: 13.0,
                ..ParagraphBlock::default()
            })])?;
        }

        let hidden_rows: HashSet<_> = sheet.hidden_rows.iter().copied().collect();
        let cells: HashMap<_, _> = sheet
            .cells
            .iter()
            .map(|cell| ((cell.r, cell.c), cell))
            .collect();
        let spans = merge_spans(&sheet.merges, rows, &shown_cols);
        let mut table_rows = Vec::new();
        for r in 0..rows {
            if hidden_rows.contains(&r) {
                continue;
            }
            let mut row = Vec::new();
            let mut skip = 0;
            for &c in &shown_cols {
                if skip > 0 {
                    skip -= 1;
                    continue;
                }
                let merged = spans.get(&(r, c));
                let span = merged.map_or(1, |cell| cell.width);
                skip = span - 1;
                let (content, fill) = match cells.get(&(r, c)) {
                    Some(cell) if merged.is_none_or(|cell| cell.show_content) => {
                        let style = book
                            .styles
                            .get(cell.s as usize)
                            .cloned()
                            .unwrap_or_default();
                        let text = if cell.d.is_empty() {
                            cell.f.as_ref().map(|f| format!("={f}")).unwrap_or_default()
                        } else {
                            cell.d.clone()
                        };
                        let alignment = match style.align.as_deref() {
                            Some("center" | "centerContinuous") => Align::Center,
                            Some("right") => Align::Right,
                            Some(_) => Align::Left,
                            None if matches!(cell.k, "n" | "d") => Align::Right,
                            None => Align::Left,
                        };
                        let paragraph = ParagraphBlock {
                            spans: vec![Span {
                                text,
                                style: cell_style(&style, base_size),
                            }],
                            align: alignment,
                            line_height: 1.0,
                            empty_size: base_size,
                            ..ParagraphBlock::default()
                        };
                        (
                            vec![Block::Paragraph(paragraph)],
                            style.fill.as_deref().and_then(rgb_from_hex),
                        )
                    }
                    _ => (Vec::new(), None),
                };
                row.push(TableCellBlock {
                    span,
                    content,
                    fill,
                });
            }
            table_rows.push(row);
        }
        layout.add(&[Block::Table(TableBlock {
            columns,
            rows: table_rows,
            borders: true,
            header_rows: sheet.frozen_rows.min(3) as usize,
        })])?;
    }
    layout.unwrap().finish()
}

fn text(bytes: &[u8]) -> Result<Vec<u8>, DocError> {
    if bytes.len() > MAX_TEXT_BYTES {
        return Err(DocError::too_large());
    }
    let text = String::from_utf8_lossy(bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes))
        .replace("\r\n", "\n")
        .replace('\t', "    ");
    let style = Style::new(FontKind::Mono, 8.5);
    let blocks: Vec<Block> = text
        .split('\n')
        .map(|line| {
            let indent = line.len() - line.trim_start_matches(' ').len();
            let text = format!("{}{}", "\u{00A0}".repeat(indent), &line[indent..]);
            Block::Paragraph(ParagraphBlock {
                spans: vec![Span {
                    text,
                    style: style.clone(),
                }],
                line_height: 1.0,
                empty_size: 8.5,
                ..ParagraphBlock::default()
            })
        })
        .collect();
    let mut layout = Layout::new(PageSetup::a4(false));
    layout.add(&blocks)?;
    layout.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pages(bytes: &[u8]) -> usize {
        pdf::info(bytes).unwrap().len()
    }

    fn text_of(bytes: &[u8]) -> String {
        let document = lopdf::Document::load_mem(bytes).unwrap();
        let numbers: Vec<u32> = document.get_pages().into_keys().collect();
        document.extract_text(&numbers).unwrap_or_default()
    }

    #[test]
    fn word_to_pdf() {
        let pdf = export(docx::tests::sample(), "rules.docx").unwrap();
        assert_eq!(pages(&pdf), 2);
        let text = text_of(&pdf);
        assert!(text.contains("Server rules"), "{text}");
        assert!(text.contains("No griefing"));
    }

    #[test]
    fn merges_keep_their_width_on_following_rows_and_skip_hidden_cells() {
        let spans = merge_spans(&[[0, 0, 1, 3], [2, 1, 1_048_575, 16_383]], 4, &[0, 2, 3, 4]);
        assert_eq!(spans.len(), 4);
        assert!(spans[&(0, 0)].show_content);
        assert_eq!(spans[&(1, 0)].width, 3);
        assert!(!spans[&(1, 0)].show_content);
        assert_eq!(spans[&(2, 2)].width, 3);
        assert!(!spans[&(2, 2)].show_content);
    }

    #[test]
    fn sheet_to_pdf() {
        let pdf = export(xlsx::tests::sample(), "prices.xlsx").unwrap();
        assert_eq!(pages(&pdf), 1);
        assert!(text_of(&pdf).contains("1,234.50"));
    }

    #[test]
    fn text_keeps_accents_and_wraps_to_pages() {
        let mut source = String::from("Príliš žluťoučký kůň úpěl ďábelské ódy\n");
        for line in 0..200 {
            source.push_str(&format!("  line {line}: {}\n", "word ".repeat(30)));
        }
        let pdf = export(source.into_bytes(), "notes.txt").unwrap();
        assert!(pages(&pdf) > 3);
        let text = text_of(&pdf);
        assert!(
            text.contains("žluťoučký"),
            "{}",
            &text[..200.min(text.len())]
        );
        assert!(export(vec![0, 1, 2, 3], "blob.bin").is_err());
    }
}
