use super::{DocError, pdf};
use lopdf::{Dictionary, Document, Object, ObjectId, Stream, StringFormat, dictionary};
use std::collections::BTreeMap;
use subsetter::GlyphRemapper;
use ttf_parser::{Face, GlyphId};

const SANS_REGULAR: &[u8] = include_bytes!("../../../assets/fonts/LiberationSans-Regular.ttf");
const SANS_BOLD: &[u8] = include_bytes!("../../../assets/fonts/LiberationSans-Bold.ttf");
const SANS_ITALIC: &[u8] = include_bytes!("../../../assets/fonts/LiberationSans-Italic.ttf");
const SANS_BOLD_ITALIC: &[u8] =
    include_bytes!("../../../assets/fonts/LiberationSans-BoldItalic.ttf");
const MONO: &[u8] = include_bytes!("../../../assets/fonts/LiberationMono-Regular.ttf");

const TAB_STOP: f32 = 36.0;
const CELL_PADDING: f32 = 4.0;
const MAX_PAGES: usize = 5000;

pub type Rgb = (f32, f32, f32);

pub fn rgb_from_hex(hex: &str) -> Option<Rgb> {
    let hex = hex.trim_start_matches('#');
    if hex.len() != 6 {
        return None;
    }
    let part = |i: usize| {
        u8::from_str_radix(&hex[i..i + 2], 16)
            .ok()
            .map(|value| value as f32 / 255.0)
    };
    Some((part(0)?, part(2)?, part(4)?))
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum FontKind {
    Regular,
    Bold,
    Italic,
    BoldItalic,
    Mono,
}

impl FontKind {
    pub fn sans(bold: bool, italic: bool) -> Self {
        match (bold, italic) {
            (false, false) => Self::Regular,
            (true, false) => Self::Bold,
            (false, true) => Self::Italic,
            (true, true) => Self::BoldItalic,
        }
    }

    fn bytes(self) -> &'static [u8] {
        match self {
            Self::Regular => SANS_REGULAR,
            Self::Bold => SANS_BOLD,
            Self::Italic => SANS_ITALIC,
            Self::BoldItalic => SANS_BOLD_ITALIC,
            Self::Mono => MONO,
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Regular => "LiberationSans",
            Self::Bold => "LiberationSans-Bold",
            Self::Italic => "LiberationSans-Italic",
            Self::BoldItalic => "LiberationSans-BoldItalic",
            Self::Mono => "LiberationMono",
        }
    }

    fn resource(self) -> &'static str {
        match self {
            Self::Regular => "F1",
            Self::Bold => "F2",
            Self::Italic => "F3",
            Self::BoldItalic => "F4",
            Self::Mono => "F5",
        }
    }
}

#[derive(Clone, Debug)]
pub struct Style {
    pub font: FontKind,
    pub size: f32,
    pub color: Rgb,
    pub underline: bool,
    pub strike: bool,
    pub background: Option<Rgb>,
}

impl Style {
    pub fn new(font: FontKind, size: f32) -> Self {
        Self {
            font,
            size,
            color: (0.0, 0.0, 0.0),
            underline: false,
            strike: false,
            background: None,
        }
    }
}

#[derive(Clone, Debug)]
pub struct Span {
    pub text: String,
    pub style: Style,
}

#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub enum Align {
    #[default]
    Left,
    Center,
    Right,
}

#[derive(Clone, Debug, Default)]
pub struct ParagraphBlock {
    pub spans: Vec<Span>,
    pub marker: Option<Span>,
    pub align: Align,
    pub indent: f32,
    pub indent_right: f32,
    pub first_line: f32,
    pub space_before: f32,
    pub space_after: f32,
    pub line_height: f32,
    pub background: Option<Rgb>,
    pub empty_size: f32,
}

#[derive(Clone, Debug)]
pub struct ImageBlock {
    pub bytes: Vec<u8>,
    pub width: f32,
    pub height: f32,
}

#[derive(Clone, Debug, Default)]
pub struct TableCellBlock {
    pub span: usize,
    pub content: Vec<Block>,
    pub fill: Option<Rgb>,
}

#[derive(Clone, Debug, Default)]
pub struct TableBlock {
    pub columns: Vec<f32>,
    pub rows: Vec<Vec<TableCellBlock>>,
    pub borders: bool,
    pub header_rows: usize,
}

#[derive(Clone, Debug)]
pub enum Block {
    Paragraph(ParagraphBlock),
    Images(Vec<ImageBlock>, Align),
    Table(TableBlock),
    PageBreak,
}

#[derive(Clone, Copy, Debug)]
pub struct PageSetup {
    pub width: f32,
    pub height: f32,
    pub margin_top: f32,
    pub margin_right: f32,
    pub margin_bottom: f32,
    pub margin_left: f32,
}

impl PageSetup {
    pub fn a4(landscape: bool) -> Self {
        let (width, height) = if landscape {
            (pdf::A4.1, pdf::A4.0)
        } else {
            pdf::A4
        };
        Self {
            width,
            height,
            margin_top: 48.0,
            margin_right: 48.0,
            margin_bottom: 48.0,
            margin_left: 48.0,
        }
    }

    fn content_width(&self) -> f32 {
        (self.width - self.margin_left - self.margin_right).max(72.0)
    }
}

struct FontState {
    face: Face<'static>,
    units: f32,
    remapper: GlyphRemapper,
    order: Vec<u16>,
    unicode: BTreeMap<u16, String>,
}

impl FontState {
    fn new(kind: FontKind) -> Self {
        let face = Face::parse(kind.bytes(), 0).expect("bundled font parses");
        let mut remapper = GlyphRemapper::new();
        remapper.remap(0);
        Self {
            units: face.units_per_em() as f32,
            face,
            remapper,
            order: vec![0],
            unicode: BTreeMap::new(),
        }
    }

    fn glyph(&self, ch: char) -> GlyphId {
        self.face
            .glyph_index(ch)
            .or_else(|| self.face.glyph_index('?'))
            .unwrap_or(GlyphId(0))
    }

    fn advance(&self, ch: char) -> f32 {
        self.face.glyph_hor_advance(self.glyph(ch)).unwrap_or(0) as f32 / self.units
    }

    fn ascent(&self) -> f32 {
        self.face.ascender() as f32 / self.units
    }

    fn descent(&self) -> f32 {
        -(self.face.descender() as f32) / self.units
    }

    fn line_gap(&self) -> f32 {
        self.face.line_gap() as f32 / self.units
    }
}

#[derive(Clone, Debug)]
enum Op {
    Text {
        x: f32,
        y: f32,
        font: FontKind,
        size: f32,
        color: Rgb,
        text: String,
    },
    Rect {
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        fill: Rgb,
    },
    Line {
        x1: f32,
        y1: f32,
        x2: f32,
        y2: f32,
        width: f32,
        color: Rgb,
    },
    Image {
        index: usize,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
    },
}

impl Op {
    fn shifted(&self, dx: f32, dy: f32) -> Op {
        match self.clone() {
            Op::Text {
                x,
                y,
                font,
                size,
                color,
                text,
            } => Op::Text {
                x: x + dx,
                y: y + dy,
                font,
                size,
                color,
                text,
            },
            Op::Rect { x, y, w, h, fill } => Op::Rect {
                x: x + dx,
                y: y + dy,
                w,
                h,
                fill,
            },
            Op::Line {
                x1,
                y1,
                x2,
                y2,
                width,
                color,
            } => Op::Line {
                x1: x1 + dx,
                y1: y1 + dy,
                x2: x2 + dx,
                y2: y2 + dy,
                width,
                color,
            },
            Op::Image { index, x, y, w, h } => Op::Image {
                index,
                x: x + dx,
                y: y + dy,
                w,
                h,
            },
        }
    }
}

struct Line {
    height: f32,
    ops: Vec<Op>,
}

struct Piece<'a> {
    text: String,
    style: &'a Style,
    width: f32,
}

pub struct Layout {
    setup: PageSetup,
    fonts: BTreeMap<FontKind, FontState>,
    images: Vec<ImageBlock>,
    pages: Vec<Vec<Op>>,
    page_sizes: Vec<(f32, f32)>,
    y: f32,
}

impl Layout {
    pub fn new(setup: PageSetup) -> Self {
        Self {
            setup,
            fonts: BTreeMap::new(),
            images: Vec::new(),
            pages: vec![Vec::new()],
            page_sizes: vec![(setup.width, setup.height)],
            y: setup.margin_top,
        }
    }

    fn font(&mut self, kind: FontKind) -> &mut FontState {
        self.fonts
            .entry(kind)
            .or_insert_with(|| FontState::new(kind))
    }

    fn text_width(&mut self, text: &str, style: &Style) -> f32 {
        let font = self.font(style.font);
        text.chars().map(|ch| font.advance(ch)).sum::<f32>() * style.size
    }

    fn line_metrics(&mut self, style: &Style) -> (f32, f32) {
        let font = self.font(style.font);
        let ascent = font.ascent() * style.size;
        let height = (font.ascent() + font.descent() + font.line_gap()) * style.size;
        (ascent, height)
    }

    fn bottom(&self) -> f32 {
        self.setup.height - self.setup.margin_bottom
    }

    fn new_page(&mut self) -> Result<(), DocError> {
        if self.pages.len() >= MAX_PAGES {
            return Err(DocError::new("The PDF would be too long."));
        }
        self.pages.push(Vec::new());
        self.page_sizes.push((self.setup.width, self.setup.height));
        self.y = self.setup.margin_top;
        Ok(())
    }

    fn at_page_top(&self) -> bool {
        (self.y - self.setup.margin_top).abs() < 0.01
    }

    fn ensure_space(&mut self, height: f32) -> Result<(), DocError> {
        if self.y + height > self.bottom() && !self.at_page_top() {
            self.new_page()?;
        }
        Ok(())
    }

    fn place(&mut self, ops: &[Op], dx: f32, dy: f32) {
        let page = self.pages.last_mut().expect("a page");
        page.extend(ops.iter().map(|op| op.shifted(dx, dy)));
    }

    fn lines(&mut self, paragraph: &ParagraphBlock, width: f32) -> Vec<Line> {
        fn flush<'a>(
            current: &mut String,
            pieces: &mut Vec<Piece<'a>>,
            style: &'a Style,
            layout: &mut Layout,
        ) {
            if !current.is_empty() {
                let text = std::mem::take(current);
                let width = layout.text_width(&text, style);
                pieces.push(Piece { text, style, width });
            }
        }
        let mut pieces: Vec<Piece> = Vec::new();
        for span in &paragraph.spans {
            let mut current = String::new();
            for ch in span.text.chars() {
                if ch == ' ' || ch == '\t' || ch == '\n' {
                    flush(&mut current, &mut pieces, &span.style, self);
                    let width = if ch == ' ' {
                        self.text_width(" ", &span.style)
                    } else {
                        0.0
                    };
                    pieces.push(Piece {
                        text: ch.to_string(),
                        style: &span.style,
                        width,
                    });
                } else {
                    current.push(ch);
                }
            }
            flush(&mut current, &mut pieces, &span.style, self);
        }

        let first_offset = paragraph.indent + paragraph.first_line;
        let mut marker_ops = Vec::new();
        let mut text_start_first = first_offset;
        if let Some(marker) = &paragraph.marker {
            let marker_width = self.text_width(&marker.text, &marker.style);
            marker_ops.push((first_offset, marker.clone()));
            text_start_first = (first_offset + marker_width + 4.0).max(paragraph.indent);
        }

        struct Placed<'a> {
            x: f32,
            piece: &'a Piece<'a>,
        }

        let mut lines_raw: Vec<Vec<Placed>> = vec![Vec::new()];
        let mut x = text_start_first;
        let limit = width - paragraph.indent_right;
        let mut first = true;
        let mut i = 0;
        while i < pieces.len() {
            let piece = &pieces[i];
            match piece.text.as_str() {
                "\n" => {
                    lines_raw.push(Vec::new());
                    first = false;
                    x = paragraph.indent;
                    i += 1;
                    continue;
                }
                " " => {
                    if !lines_raw.last().unwrap().is_empty() {
                        lines_raw.last_mut().unwrap().push(Placed { x, piece });
                        x += piece.width;
                    }
                    i += 1;
                    continue;
                }
                "\t" => {
                    let line_start = if first {
                        text_start_first
                    } else {
                        paragraph.indent
                    };
                    let relative = x - line_start;
                    x = line_start + ((relative / TAB_STOP).floor() + 1.0) * TAB_STOP;
                    i += 1;
                    continue;
                }
                _ => {}
            }
            let mut group_end = i;
            let mut group_width = 0.0;
            while group_end < pieces.len()
                && !matches!(pieces[group_end].text.as_str(), " " | "\t" | "\n")
            {
                group_width += pieces[group_end].width;
                group_end += 1;
            }
            let line_empty = lines_raw
                .last()
                .unwrap()
                .iter()
                .all(|placed| placed.piece.text == " ");
            if x + group_width > limit && !line_empty {
                while lines_raw
                    .last()
                    .unwrap()
                    .last()
                    .is_some_and(|placed| placed.piece.text == " ")
                {
                    lines_raw.last_mut().unwrap().pop();
                }
                lines_raw.push(Vec::new());
                first = false;
                x = paragraph.indent;
            }
            for piece in &pieces[i..group_end] {
                lines_raw.last_mut().unwrap().push(Placed { x, piece });
                x += piece.width;
            }
            i = group_end;
        }

        let mut lines = Vec::new();
        let multiplier = if paragraph.line_height > 0.0 {
            paragraph.line_height
        } else {
            1.0
        };
        for (index, raw) in lines_raw.iter().enumerate() {
            let mut ascent: f32 = 0.0;
            let mut height: f32 = 0.0;
            let styles: Vec<&Style> = if raw.is_empty() {
                Vec::new()
            } else {
                raw.iter().map(|placed| placed.piece.style).collect()
            };
            for style in &styles {
                let (a, h) = self.line_metrics(style);
                ascent = ascent.max(a);
                height = height.max(h);
            }
            if styles.is_empty() {
                let style = paragraph
                    .spans
                    .first()
                    .map(|span| span.style.clone())
                    .unwrap_or_else(|| {
                        Style::new(FontKind::Regular, paragraph.empty_size.max(1.0))
                    });
                let (a, h) = self.line_metrics(&style);
                ascent = a;
                height = h;
            }
            let line_height = height * multiplier;
            let baseline = ascent + (line_height - height).max(0.0) / 2.0;

            let used = raw
                .last()
                .map_or(0.0, |placed| placed.x + placed.piece.width);
            let start = raw.first().map_or(0.0, |placed| placed.x);
            let shift = match paragraph.align {
                Align::Left => 0.0,
                Align::Center => {
                    ((width - paragraph.indent_right + paragraph.indent) - (used + start)) / 2.0
                }
                Align::Right => width - paragraph.indent_right - used,
            }
            .max(-start);

            let mut ops = Vec::new();
            if index == 0 {
                for (marker_x, marker) in &marker_ops {
                    ops.push(Op::Text {
                        x: marker_x + shift,
                        y: baseline,
                        font: marker.style.font,
                        size: marker.style.size,
                        color: marker.style.color,
                        text: marker.text.clone(),
                    });
                }
            }
            let mut k = 0;
            while k < raw.len() {
                let style = raw[k].piece.style;
                let x0 = raw[k].x + shift;
                let mut text = String::new();
                let mut end_x = x0;
                while k < raw.len() && std::ptr::eq(raw[k].piece.style, style) {
                    text.push_str(&raw[k].piece.text);
                    end_x = raw[k].x + raw[k].piece.width + shift;
                    k += 1;
                }
                let run_width = end_x - x0;
                if let Some(background) = style.background {
                    let (a, h) = self.line_metrics(style);
                    ops.push(Op::Rect {
                        x: x0,
                        y: baseline - a,
                        w: run_width,
                        h,
                        fill: background,
                    });
                }
                if !text.trim().is_empty() {
                    ops.push(Op::Text {
                        x: x0,
                        y: baseline,
                        font: style.font,
                        size: style.size,
                        color: style.color,
                        text,
                    });
                }
                let thickness = (style.size * 0.06).max(0.5);
                if style.underline {
                    let y = baseline + style.size * 0.12;
                    ops.push(Op::Line {
                        x1: x0,
                        y1: y,
                        x2: end_x,
                        y2: y,
                        width: thickness,
                        color: style.color,
                    });
                }
                if style.strike {
                    let y = baseline - style.size * 0.28;
                    ops.push(Op::Line {
                        x1: x0,
                        y1: y,
                        x2: end_x,
                        y2: y,
                        width: thickness,
                        color: style.color,
                    });
                }
            }
            lines.push(Line {
                height: line_height,
                ops,
            });
        }
        lines
    }

    fn paragraph(&mut self, paragraph: &ParagraphBlock) -> Result<(), DocError> {
        let width = self.setup.content_width();
        if !self.at_page_top() {
            self.y += paragraph.space_before;
        }
        let lines = self.lines(paragraph, width);
        for line in lines {
            self.ensure_space(line.height)?;
            if let Some(background) = paragraph.background {
                let x = self.setup.margin_left + paragraph.indent;
                let page = self.pages.last_mut().unwrap();
                page.push(Op::Rect {
                    x,
                    y: self.y,
                    w: width - paragraph.indent - paragraph.indent_right,
                    h: line.height,
                    fill: background,
                });
            }
            let (dx, dy) = (self.setup.margin_left, self.y);
            self.place(&line.ops, dx, dy);
            self.y += line.height;
        }
        self.y += paragraph.space_after;
        Ok(())
    }

    fn image_size(&self, image: &ImageBlock, max_width: f32, max_height: f32) -> (f32, f32) {
        let scale = (max_width / image.width)
            .min(max_height / image.height)
            .min(1.0);
        (image.width * scale, image.height * scale)
    }

    fn add_image(&mut self, image: &ImageBlock) -> usize {
        self.images.push(image.clone());
        self.images.len() - 1
    }

    fn images(&mut self, images: &[ImageBlock], align: Align) -> Result<(), DocError> {
        let width = self.setup.content_width();
        let max_height = self.bottom() - self.setup.margin_top;
        let gap = 6.0;
        let mut rows: Vec<Vec<(usize, f32, f32)>> = vec![Vec::new()];
        let mut row_width = 0.0;
        for (index, image) in images.iter().enumerate() {
            let (w, h) = self.image_size(image, width, max_height);
            if row_width + w > width && !rows.last().unwrap().is_empty() {
                rows.push(Vec::new());
                row_width = 0.0;
            }
            rows.last_mut().unwrap().push((index, w, h));
            row_width += w + gap;
        }
        for row in rows {
            let height = row.iter().map(|(_, _, h)| *h).fold(0.0, f32::max);
            let total: f32 = row.iter().map(|(_, w, _)| *w).sum::<f32>()
                + gap * (row.len().saturating_sub(1)) as f32;
            self.ensure_space(height)?;
            let mut x = self.setup.margin_left
                + match align {
                    Align::Left => 0.0,
                    Align::Center => (width - total) / 2.0,
                    Align::Right => width - total,
                };
            for (index, w, h) in row {
                let image_index = self.add_image(&images[index]);
                let y = self.y + (height - h);
                self.pages.last_mut().unwrap().push(Op::Image {
                    index: image_index,
                    x,
                    y,
                    w,
                    h,
                });
                x += w + gap;
            }
            self.y += height + 4.0;
        }
        Ok(())
    }

    fn boxed(&mut self, blocks: &[Block], width: f32) -> (f32, Vec<Op>) {
        let mut y = 0.0;
        let mut ops = Vec::new();
        for block in blocks {
            match block {
                Block::Paragraph(paragraph) => {
                    if y > 0.0 {
                        y += paragraph.space_before;
                    }
                    for line in self.lines(paragraph, width) {
                        ops.extend(line.ops.iter().map(|op| op.shifted(0.0, y)));
                        y += line.height;
                    }
                    y += paragraph.space_after;
                }
                Block::Images(images, _) => {
                    let mut x = 0.0;
                    let mut row_height: f32 = 0.0;
                    for image in images {
                        let (w, h) = self.image_size(image, width, 400.0);
                        if x + w > width && x > 0.0 {
                            y += row_height + 4.0;
                            x = 0.0;
                            row_height = 0.0;
                        }
                        let index = self.add_image(image);
                        ops.push(Op::Image { index, x, y, w, h });
                        x += w + 4.0;
                        row_height = row_height.max(h);
                    }
                    y += row_height + 2.0;
                }
                Block::Table(table) => {
                    let (height, table_ops) = self.table_box(table, width);
                    ops.extend(table_ops.into_iter().map(|op| op.shifted(0.0, y)));
                    y += height;
                }
                Block::PageBreak => {}
            }
        }
        (y, ops)
    }

    fn column_edges(table: &TableBlock, width: f32) -> Vec<f32> {
        let count = table.columns.len().max(
            table
                .rows
                .iter()
                .map(|row| row.iter().map(|cell| cell.span.max(1)).sum())
                .max()
                .unwrap_or(1),
        );
        let mut weights: Vec<f32> = (0..count)
            .map(|i| {
                table
                    .columns
                    .get(i)
                    .copied()
                    .filter(|w| *w > 0.0)
                    .unwrap_or(1.0)
            })
            .collect();
        let total: f32 = weights.iter().sum();
        for weight in &mut weights {
            *weight = *weight / total * width;
        }
        let mut edges = vec![0.0];
        for weight in weights {
            edges.push(edges.last().unwrap() + weight);
        }
        edges
    }

    fn table_row(
        &mut self,
        table: &TableBlock,
        row: &[TableCellBlock],
        edges: &[f32],
    ) -> (f32, Vec<Op>) {
        let mut column = 0;
        let mut cells = Vec::new();
        let mut height: f32 = 0.0;
        for cell in row {
            let span = cell.span.max(1);
            let left = edges[column.min(edges.len() - 1)];
            let right = edges[(column + span).min(edges.len() - 1)];
            column += span;
            let (content_height, ops) =
                self.boxed(&cell.content, (right - left - 2.0 * CELL_PADDING).max(8.0));
            height = height.max(content_height + 2.0 * CELL_PADDING);
            cells.push((left, right, cell.fill, ops));
        }
        let mut ops = Vec::new();
        for (left, right, fill, cell_ops) in cells {
            if let Some(fill) = fill {
                ops.push(Op::Rect {
                    x: left,
                    y: 0.0,
                    w: right - left,
                    h: height,
                    fill,
                });
            }
            ops.extend(
                cell_ops
                    .into_iter()
                    .map(|op| op.shifted(left + CELL_PADDING, CELL_PADDING)),
            );
            if table.borders {
                let color = (0.55, 0.55, 0.55);
                for (x1, y1, x2, y2) in [
                    (left, 0.0, right, 0.0),
                    (left, height, right, height),
                    (left, 0.0, left, height),
                    (right, 0.0, right, height),
                ] {
                    ops.push(Op::Line {
                        x1,
                        y1,
                        x2,
                        y2,
                        width: 0.5,
                        color,
                    });
                }
            }
        }
        (height, ops)
    }

    fn table_box(&mut self, table: &TableBlock, width: f32) -> (f32, Vec<Op>) {
        let edges = Self::column_edges(table, width);
        let mut y = 0.0;
        let mut ops = Vec::new();
        for row in &table.rows {
            let (height, row_ops) = self.table_row(table, row, &edges);
            ops.extend(row_ops.into_iter().map(|op| op.shifted(0.0, y)));
            y += height;
        }
        (y + 4.0, ops)
    }

    fn table(&mut self, table: &TableBlock) -> Result<(), DocError> {
        let width = self.setup.content_width();
        let edges = Self::column_edges(table, width);
        let headers: Vec<(f32, Vec<Op>)> = table.rows[..table.header_rows.min(table.rows.len())]
            .iter()
            .map(|row| self.table_row(table, row, &edges))
            .collect();
        for (index, row) in table.rows.iter().enumerate() {
            let (height, ops) = if index < headers.len() {
                headers[index].clone()
            } else {
                self.table_row(table, row, &edges)
            };
            if self.y + height > self.bottom() && !self.at_page_top() {
                self.new_page()?;
                if index >= headers.len() {
                    for (header_height, header_ops) in headers.clone() {
                        let (dx, dy) = (self.setup.margin_left, self.y);
                        self.place(&header_ops, dx, dy);
                        self.y += header_height;
                    }
                }
            }
            let (dx, dy) = (self.setup.margin_left, self.y);
            self.place(&ops, dx, dy);
            self.y += height;
        }
        self.y += 6.0;
        Ok(())
    }

    pub fn add(&mut self, blocks: &[Block]) -> Result<(), DocError> {
        for block in blocks {
            match block {
                Block::Paragraph(paragraph) => self.paragraph(paragraph)?,
                Block::Images(images, align) => self.images(images, *align)?,
                Block::Table(table) => self.table(table)?,
                Block::PageBreak => {
                    if !self.at_page_top() || self.pages.last().is_some_and(|page| !page.is_empty())
                    {
                        self.new_page()?;
                    }
                }
            }
        }
        Ok(())
    }

    pub fn next_section(&mut self, setup: PageSetup) -> Result<(), DocError> {
        self.setup = setup;
        if self.pages.last().is_some_and(|page| !page.is_empty()) {
            self.new_page()?;
        } else if let Some(size) = self.page_sizes.last_mut() {
            *size = (setup.width, setup.height);
        }
        self.y = setup.margin_top;
        Ok(())
    }

    fn encode_text(&mut self, font: FontKind, text: &str) -> Vec<u8> {
        let state = self.font(font);
        let mut out = Vec::with_capacity(text.len() * 2);
        for ch in text.chars() {
            let glyph = state.glyph(ch);
            let new_id = state.remapper.remap(glyph.0);
            if new_id as usize == state.order.len() {
                state.order.push(glyph.0);
            }
            state
                .unicode
                .entry(new_id)
                .or_insert_with(|| ch.to_string());
            out.extend_from_slice(&new_id.to_be_bytes());
        }
        out
    }

    pub fn finish(mut self) -> Result<Vec<u8>, DocError> {
        let mut document = Document::with_version("1.7");
        let pages_id = document.new_object_id();

        let image_ids: Vec<Option<ObjectId>> = std::mem::take(&mut self.images)
            .iter()
            .map(|image| {
                pdf::embed_image(&image.bytes)
                    .ok()
                    .map(|embedded| pdf::add_image(&mut document, embedded))
            })
            .collect();

        let mut contents = Vec::new();
        let pages = std::mem::take(&mut self.pages);
        let sizes = std::mem::take(&mut self.page_sizes);
        for (index, page) in pages.iter().enumerate() {
            let height = sizes.get(index).map_or(self.setup.height, |size| size.1);
            let mut stream = String::new();
            let pdf_y = |y: f32| height - y;
            for op in page {
                match op {
                    Op::Rect { x, y, w, h, fill } => {
                        stream.push_str(&format!(
                            "{:.3} {:.3} {:.3} rg {x:.2} {:.2} {w:.2} {h:.2} re f\n",
                            fill.0,
                            fill.1,
                            fill.2,
                            pdf_y(y + h)
                        ));
                    }
                    Op::Line {
                        x1,
                        y1,
                        x2,
                        y2,
                        width,
                        color,
                    } => {
                        stream.push_str(&format!(
                            "{:.3} {:.3} {:.3} RG {width:.2} w {x1:.2} {:.2} m {x2:.2} {:.2} l S\n",
                            color.0,
                            color.1,
                            color.2,
                            pdf_y(*y1),
                            pdf_y(*y2)
                        ));
                    }
                    Op::Image { index, .. }
                        if image_ids.get(*index).copied().flatten().is_none() => {}
                    Op::Image { index, x, y, w, h } => {
                        stream.push_str(&format!(
                            "q {w:.3} 0 0 {h:.3} {x:.3} {:.3} cm /Im{index} Do Q\n",
                            pdf_y(y + h)
                        ));
                    }
                    Op::Text {
                        x,
                        y,
                        font,
                        size,
                        color,
                        text,
                    } => {
                        let glyphs = self.encode_text(*font, text);
                        let hex: String = glyphs.iter().map(|byte| format!("{byte:02X}")).collect();
                        stream.push_str(&format!(
                            "BT /{} {size:.2} Tf {:.3} {:.3} {:.3} rg {x:.2} {:.2} Td <{hex}> Tj ET\n",
                            font.resource(),
                            color.0,
                            color.1,
                            color.2,
                            pdf_y(*y)
                        ));
                    }
                }
            }
            contents.push(stream);
        }

        let mut font_resources = Dictionary::new();
        let fonts = std::mem::take(&mut self.fonts);
        for (kind, state) in fonts {
            let id = write_font(&mut document, kind, &state)?;
            font_resources.set(kind.resource(), id);
        }
        let mut xobjects = Dictionary::new();
        for (index, id) in image_ids.iter().enumerate() {
            if let Some(id) = id {
                xobjects.set(format!("Im{index}"), *id);
            }
        }
        let resources_id =
            document.add_object(dictionary! { "Font" => font_resources, "XObject" => xobjects });

        let mut kids = Vec::new();
        for (index, stream) in contents.into_iter().enumerate() {
            let (width, height) = sizes
                .get(index)
                .copied()
                .unwrap_or((self.setup.width, self.setup.height));
            let mut content = Stream::new(dictionary! {}, stream.into_bytes());
            let _ = content.compress();
            let content_id = document.add_object(content);
            let page_id = document.add_object(dictionary! {
                "Type" => "Page",
                "Parent" => pages_id,
                "MediaBox" => vec![0.into(), 0.into(), Object::Real(width), Object::Real(height)],
                "Contents" => content_id,
                "Resources" => resources_id,
            });
            kids.push(Object::Reference(page_id));
        }
        let count = kids.len() as i64;
        document.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! { "Type" => "Pages", "Kids" => kids, "Count" => count }),
        );
        let catalog_id =
            document.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        document.trailer.set("Root", catalog_id);
        pdf::save(document)
    }
}

fn write_font(
    document: &mut Document,
    kind: FontKind,
    state: &FontState,
) -> Result<ObjectId, DocError> {
    let subset = subsetter::subset(kind.bytes(), 0, &state.remapper)
        .map_err(|_| DocError::new("A font could not be embedded."))?;
    let face = &state.face;
    let scale = 1000.0 / state.units;
    let base_name = format!("FTSUBS+{}", kind.name());

    let mut font_file = Stream::new(dictionary! { "Length1" => subset.len() as i64 }, subset);
    let _ = font_file.compress();
    let font_file_id = document.add_object(font_file);

    let bbox = face.global_bounding_box();
    let mut flags = 32;
    if matches!(kind, FontKind::Italic | FontKind::BoldItalic) {
        flags |= 64;
    }
    if kind == FontKind::Mono {
        flags |= 1;
    }
    let descriptor_id = document.add_object(dictionary! {
        "Type" => "FontDescriptor",
        "FontName" => Object::Name(base_name.clone().into_bytes()),
        "Flags" => flags,
        "FontBBox" => vec![
            Object::Real(bbox.x_min as f32 * scale),
            Object::Real(bbox.y_min as f32 * scale),
            Object::Real(bbox.x_max as f32 * scale),
            Object::Real(bbox.y_max as f32 * scale),
        ],
        "ItalicAngle" => Object::Real(face.italic_angle()),
        "Ascent" => Object::Real(face.ascender() as f32 * scale),
        "Descent" => Object::Real(face.descender() as f32 * scale),
        "CapHeight" => Object::Real(face.capital_height().unwrap_or(face.ascender()) as f32 * scale),
        "StemV" => 80,
        "FontFile2" => font_file_id,
    });

    let widths: Vec<Object> = state
        .order
        .iter()
        .map(|&old| Object::Real(face.glyph_hor_advance(GlyphId(old)).unwrap_or(0) as f32 * scale))
        .collect();
    let cid_font_id = document.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "CIDFontType2",
        "BaseFont" => Object::Name(base_name.clone().into_bytes()),
        "CIDSystemInfo" => dictionary! {
            "Registry" => Object::String(b"Adobe".to_vec(), StringFormat::Literal),
            "Ordering" => Object::String(b"Identity".to_vec(), StringFormat::Literal),
            "Supplement" => 0,
        },
        "FontDescriptor" => descriptor_id,
        "W" => vec![0.into(), Object::Array(widths)],
        "CIDToGIDMap" => "Identity",
    });

    let mut cmap = String::from(
        "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n",
    );
    let entries: Vec<(&u16, &String)> = state.unicode.iter().collect();
    for chunk in entries.chunks(100) {
        cmap.push_str(&format!("{} beginbfchar\n", chunk.len()));
        for (glyph, text) in chunk {
            let utf16: String = text
                .encode_utf16()
                .map(|unit| format!("{unit:04X}"))
                .collect();
            cmap.push_str(&format!("<{glyph:04X}> <{utf16}>\n"));
        }
        cmap.push_str("endbfchar\n");
    }
    cmap.push_str("endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n");
    let mut to_unicode = Stream::new(dictionary! {}, cmap.into_bytes());
    let _ = to_unicode.compress();
    let to_unicode_id = document.add_object(to_unicode);

    Ok(document.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type0",
        "BaseFont" => Object::Name(base_name.into_bytes()),
        "Encoding" => "Identity-H",
        "DescendantFonts" => vec![Object::Reference(cid_font_id)],
        "ToUnicode" => to_unicode_id,
    }))
}
