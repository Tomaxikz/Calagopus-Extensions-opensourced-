use super::{
    DocError,
    sheet::{Book, Cell, CellEdit, CellStyle, Sheet},
};

const MAX_CELLS: usize = 2_000_000;

#[derive(Clone, Copy)]
struct Dialect {
    delimiter: char,
    crlf: bool,
}

fn detect(text: &str, extension: &str) -> Dialect {
    let crlf = text.contains("\r\n");
    if extension == "tsv" || extension == "tab" {
        return Dialect {
            delimiter: '\t',
            crlf,
        };
    }
    let sample: Vec<&str> = text
        .lines()
        .take(20)
        .filter(|line| !line.is_empty())
        .collect();
    let mut best = (',', 0usize);
    for delimiter in [',', ';', '\t', '|'] {
        let counts: Vec<usize> = sample
            .iter()
            .map(|line| split_line(line, delimiter).len())
            .collect();
        let Some(&first) = counts.first() else {
            continue;
        };
        let consistent = counts.iter().filter(|&&count| count == first).count();
        let score = if first > 1 { consistent * first } else { 0 };
        if score > best.1 {
            best = (delimiter, score);
        }
    }
    Dialect {
        delimiter: best.0,
        crlf,
    }
}

fn split_line(line: &str, delimiter: char) -> Vec<String> {
    parse(line, delimiter)
        .into_iter()
        .next()
        .unwrap_or_default()
}

fn parse(text: &str, delimiter: char) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    let mut any = false;
    while let Some(ch) = chars.next() {
        any = true;
        if quoted {
            if ch == '"' {
                if chars.peek() == Some(&'"') {
                    field.push('"');
                    chars.next();
                } else {
                    quoted = false;
                }
            } else {
                field.push(ch);
            }
            continue;
        }
        match ch {
            '"' if field.is_empty() => quoted = true,
            '\r' if chars.peek() == Some(&'\n') => {}
            '\n' | '\r' => {
                row.push(std::mem::take(&mut field));
                rows.push(std::mem::take(&mut row));
                any = false;
            }
            _ if ch == delimiter => row.push(std::mem::take(&mut field)),
            _ => field.push(ch),
        }
    }
    if any || !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    rows
}

fn looks_numeric(text: &str) -> bool {
    let text = text.trim();
    !text.is_empty() && text.parse::<f64>().is_ok_and(f64::is_finite)
}

fn decode(bytes: &[u8]) -> String {
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    match std::str::from_utf8(bytes) {
        Ok(text) => text.to_string(),
        Err(_) => bytes.iter().map(|&byte| byte as char).collect(),
    }
}

pub fn read(bytes: &[u8], name: &str, extension: &str) -> Result<Book, DocError> {
    let text = decode(bytes);
    let dialect = detect(&text, extension);
    let rows = parse(&text, dialect.delimiter);
    let mut sheet = Sheet {
        name: name.to_string(),
        default_col_width: 100.0,
        default_row_height: 22.0,
        ..Sheet::default()
    };
    let mut count = 0;
    for (r, row) in rows.iter().enumerate() {
        for (c, value) in row.iter().enumerate() {
            if value.is_empty() {
                continue;
            }
            count += 1;
            if count > MAX_CELLS {
                return Err(DocError::new("This file has too many cells to open here."));
            }
            sheet.cells.push(Cell {
                r: r as u32,
                c: c as u32,
                d: value.clone(),
                v: None,
                f: None,
                s: 0,
                k: if looks_numeric(value) { "n" } else { "s" },
            });
        }
        sheet.cols = sheet.cols.max(row.len() as u32);
    }
    sheet.rows = rows.len() as u32;
    Ok(Book {
        format: "csv",
        sheets: vec![sheet],
        styles: vec![CellStyle::default()],
    })
}

fn quote(field: &str, delimiter: char) -> String {
    if field.contains(delimiter)
        || field.contains('"')
        || field.contains('\n')
        || field.contains('\r')
    {
        format!("\"{}\"", field.replace('"', "\"\""))
    } else {
        field.to_string()
    }
}

pub fn patch(bytes: &[u8], extension: &str, edits: &[CellEdit]) -> Result<Vec<u8>, DocError> {
    let text = decode(bytes);
    let had_bom = bytes.starts_with(b"\xEF\xBB\xBF");
    let dialect = detect(&text, extension);
    let mut rows = parse(&text, dialect.delimiter);
    let trailing_newline = text.ends_with('\n') || text.ends_with('\r');
    for edit in edits {
        if edit.sheet != 0 || edit.row as usize > rows.len() + 100_000 || edit.col > 16_384 {
            return Err(DocError::new("An edit points outside the file."));
        }
        let (r, c) = (edit.row as usize, edit.col as usize);
        if rows.len() <= r {
            rows.resize(r + 1, Vec::new());
        }
        if rows[r].len() <= c {
            rows[r].resize(c + 1, String::new());
        }
        rows[r][c] = edit.value.clone();
    }
    let newline = if dialect.crlf { "\r\n" } else { "\n" };
    let mut out = String::new();
    for (i, row) in rows.iter().enumerate() {
        if i > 0 {
            out.push_str(newline);
        }
        let fields: Vec<String> = row
            .iter()
            .map(|field| quote(field, dialect.delimiter))
            .collect();
        out.push_str(&fields.join(&dialect.delimiter.to_string()));
    }
    if trailing_newline {
        out.push_str(newline);
    }
    let mut bytes = Vec::with_capacity(out.len() + 3);
    if had_bom {
        bytes.extend_from_slice(b"\xEF\xBB\xBF");
    }
    bytes.extend_from_slice(out.as_bytes());
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_quoted_fields_and_detects_delimiters() {
        let book = read(
            b"name;price\r\n\"Milk; fresh\";1.5\r\n\"Say \"\"hi\"\"\";2\r\n",
            "list.csv",
            "csv",
        )
        .unwrap();
        let sheet = &book.sheets[0];
        assert_eq!((sheet.rows, sheet.cols), (3, 2));
        assert_eq!(sheet.cells[2].d, "Milk; fresh");
        assert_eq!(sheet.cells[3].k, "n");
        assert_eq!(sheet.cells[4].d, "Say \"hi\"");
    }

    #[test]
    fn saves_with_the_same_dialect() {
        let original = b"a;b\r\n1;2\r\n";
        let saved = patch(
            original,
            "csv",
            &[
                CellEdit {
                    sheet: 0,
                    row: 1,
                    col: 1,
                    value: "x;y".into(),
                },
                CellEdit {
                    sheet: 0,
                    row: 2,
                    col: 0,
                    value: "new".into(),
                },
            ],
        )
        .unwrap();
        assert_eq!(
            String::from_utf8(saved).unwrap(),
            "a;b\r\n1;\"x;y\"\r\nnew\r\n"
        );
    }
}
