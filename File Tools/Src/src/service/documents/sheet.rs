use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

fn is_false(value: &bool) -> bool {
    !*value
}

fn is_zero(value: &u32) -> bool {
    *value == 0
}

#[derive(Serialize, ToSchema, Clone, Default, PartialEq, Debug)]
pub struct Border {
    pub style: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

#[derive(Serialize, ToSchema, Clone, Default, PartialEq, Debug)]
pub struct CellStyle {
    #[serde(skip_serializing_if = "is_false")]
    pub bold: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub italic: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub underline: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub strike: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub align: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub valign: Option<String>,
    #[serde(skip_serializing_if = "is_false")]
    pub wrap: bool,
    #[serde(skip_serializing_if = "is_zero")]
    pub indent: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub border_top: Option<Border>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub border_right: Option<Border>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub border_bottom: Option<Border>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub border_left: Option<Border>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub num_format: Option<String>,
}

#[derive(Serialize, ToSchema, Clone, Debug, PartialEq)]
pub struct Cell {
    pub r: u32,
    pub c: u32,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub d: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub v: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub f: Option<String>,
    #[serde(skip_serializing_if = "is_zero")]
    pub s: u32,
    pub k: &'static str,
}

#[derive(Serialize, ToSchema, Clone, Debug, Default)]
pub struct Sheet {
    pub name: String,
    #[serde(skip_serializing_if = "is_false")]
    pub hidden: bool,
    pub rows: u32,
    pub cols: u32,
    pub cells: Vec<Cell>,
    pub merges: Vec<[u32; 4]>,
    pub col_widths: Vec<(u32, f32)>,
    pub row_heights: Vec<(u32, f32)>,
    pub hidden_cols: Vec<u32>,
    pub hidden_rows: Vec<u32>,
    pub default_col_width: f32,
    pub default_row_height: f32,
    pub frozen_rows: u32,
    pub frozen_cols: u32,
}

#[derive(Serialize, ToSchema, Clone, Debug, Default)]
pub struct Book {
    pub format: &'static str,
    pub sheets: Vec<Sheet>,
    pub styles: Vec<CellStyle>,
}

#[derive(Deserialize, ToSchema, Clone, Debug)]
pub struct CellEdit {
    pub sheet: usize,
    pub row: u32,
    pub col: u32,
    pub value: String,
}

pub fn column_name(mut col: u32) -> String {
    let mut out = Vec::new();
    loop {
        out.push(b'A' + (col % 26) as u8);
        if col < 26 {
            break;
        }
        col = col / 26 - 1;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

pub fn cell_name(row: u32, col: u32) -> String {
    format!("{}{}", column_name(col), row + 1)
}

pub fn parse_cell_name(name: &str) -> Option<(u32, u32)> {
    let name = name.replace('$', "");
    let split = name.find(|c: char| c.is_ascii_digit())?;
    let (letters, digits) = name.split_at(split);
    if letters.is_empty() || letters.len() > 3 || !letters.chars().all(|c| c.is_ascii_alphabetic())
    {
        return None;
    }
    let mut col: u32 = 0;
    for ch in letters.chars() {
        col = col * 26 + (ch.to_ascii_uppercase() as u32 - 'A' as u32 + 1);
    }
    let row: u32 = digits.parse().ok()?;
    if row == 0 {
        return None;
    }
    Some((row - 1, col - 1))
}

pub fn parse_range(range: &str) -> Option<[u32; 4]> {
    let (start, end) = range.split_once(':').unwrap_or((range, range));
    let (r1, c1) = parse_cell_name(start)?;
    let (r2, c2) = parse_cell_name(end)?;
    Some([r1.min(r2), c1.min(c2), r1.max(r2), c1.max(c2)])
}

pub fn shift_formula(formula: &str, rows: i64, cols: i64) -> String {
    let chars: Vec<char> = formula.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if ch == '"' {
            out.push(ch);
            i += 1;
            while i < chars.len() {
                out.push(chars[i]);
                i += 1;
                if chars[i - 1] == '"' {
                    break;
                }
            }
            continue;
        }
        if ch == '\'' {
            out.push(ch);
            i += 1;
            while i < chars.len() {
                out.push(chars[i]);
                i += 1;
                if chars[i - 1] == '\'' {
                    break;
                }
            }
            continue;
        }
        let previous = if i > 0 { chars[i - 1] } else { ' ' };
        let starts_token =
            !(previous.is_ascii_alphanumeric() || previous == '_' || previous == '.');
        if starts_token && (ch == '$' || ch.is_ascii_alphabetic()) {
            let mut j = i;
            let col_abs = chars[j] == '$';
            if col_abs {
                j += 1;
            }
            let letters_start = j;
            while j < chars.len() && chars[j].is_ascii_alphabetic() {
                j += 1;
            }
            let letters: String = chars[letters_start..j].iter().collect();
            let row_abs = j < chars.len() && chars[j] == '$';
            let digits_start = if row_abs { j + 1 } else { j };
            let mut k = digits_start;
            while k < chars.len() && chars[k].is_ascii_digit() {
                k += 1;
            }
            let digits: String = chars[digits_start..k].iter().collect();
            let next = chars.get(k).copied().unwrap_or(' ');
            let is_reference = !letters.is_empty()
                && letters.len() <= 3
                && !digits.is_empty()
                && !(next.is_ascii_alphanumeric() || next == '(' || next == '_' || next == '!');
            if is_reference && let Some((row, col)) = parse_cell_name(&format!("{letters}{digits}"))
            {
                let new_col = if col_abs {
                    col as i64
                } else {
                    col as i64 + cols
                };
                let new_row = if row_abs {
                    row as i64
                } else {
                    row as i64 + rows
                };
                if new_col >= 0 && new_row >= 0 {
                    if col_abs {
                        out.push('$');
                    }
                    out.push_str(&column_name(new_col as u32));
                    if row_abs {
                        out.push('$');
                    }
                    out.push_str(&(new_row + 1).to_string());
                    i = k;
                    continue;
                }
            }
            let word_end = (i + 1..chars.len())
                .find(|&n| {
                    !(chars[n].is_ascii_alphanumeric() || chars[n] == '_' || chars[n] == '.')
                })
                .unwrap_or(chars.len());
            out.extend(&chars[i..word_end]);
            i = word_end;
            continue;
        }
        out.push(ch);
        i += 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cell_names() {
        assert_eq!(column_name(0), "A");
        assert_eq!(column_name(25), "Z");
        assert_eq!(column_name(26), "AA");
        assert_eq!(column_name(701), "ZZ");
        assert_eq!(column_name(702), "AAA");
        assert_eq!(parse_cell_name("BC12"), Some((11, 54)));
        assert_eq!(parse_cell_name("$A$1"), Some((0, 0)));
        assert_eq!(parse_cell_name("A0"), None);
        assert_eq!(parse_range("B2:A1"), Some([0, 0, 1, 1]));
    }

    #[test]
    fn shared_formulas_shift() {
        assert_eq!(shift_formula("A1+B$1*$C2", 2, 1), "B3+C$1*$C4");
        assert_eq!(shift_formula("SUM(A1:A10)", 1, 0), "SUM(A2:A11)");
        assert_eq!(shift_formula("LOG10(A1)&\"A1\"", 1, 0), "LOG10(A2)&\"A1\"");
        assert_eq!(
            shift_formula("'My Sheet'!A1+Sheet2!B2", 0, 1),
            "'My Sheet'!B1+Sheet2!C2"
        );
    }
}
