use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime, Timelike};

pub fn builtin_format(id: u32) -> Option<&'static str> {
    Some(match id {
        0 => "General",
        1 => "0",
        2 => "0.00",
        3 => "#,##0",
        4 => "#,##0.00",
        9 => "0%",
        10 => "0.00%",
        11 => "0.00E+00",
        12 => "# ?/?",
        13 => "# ??/??",
        14 => "m/d/yyyy",
        15 => "d-mmm-yy",
        16 => "d-mmm",
        17 => "mmm-yy",
        18 => "h:mm AM/PM",
        19 => "h:mm:ss AM/PM",
        20 => "h:mm",
        21 => "h:mm:ss",
        22 => "m/d/yyyy h:mm",
        37 => "#,##0 ;(#,##0)",
        38 => "#,##0 ;[Red](#,##0)",
        39 => "#,##0.00;(#,##0.00)",
        40 => "#,##0.00;[Red](#,##0.00)",
        45 => "mm:ss",
        46 => "[h]:mm:ss",
        47 => "mm:ss.0",
        48 => "##0.0E+0",
        49 => "@",
        _ => return None,
    })
}

fn sections(code: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0;
    let mut quoted = false;
    let mut escaped = false;
    for (i, ch) in code.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        match ch {
            '\\' => escaped = true,
            '"' => quoted = !quoted,
            ';' if !quoted => {
                out.push(&code[start..i]);
                start = i + 1;
            }
            _ => {}
        }
    }
    out.push(&code[start..]);
    out
}

fn bare(section: &str) -> String {
    let mut out = String::new();
    let mut chars = section.chars();
    while let Some(ch) = chars.next() {
        match ch {
            '"' => {
                for next in chars.by_ref() {
                    if next == '"' {
                        break;
                    }
                }
            }
            '\\' | '_' | '*' => {
                chars.next();
            }
            '[' => {
                let inner: String = chars.by_ref().take_while(|&c| c != ']').collect();
                let lower = inner.to_ascii_lowercase();
                if matches!(lower.as_str(), "h" | "hh" | "m" | "mm" | "s" | "ss") {
                    out.push_str(&lower);
                }
            }
            _ => out.push(ch.to_ascii_lowercase()),
        }
    }
    out
}

pub fn is_date_format(code: &str) -> bool {
    let first = sections(code)[0];
    let bare = bare(first);
    if bare.contains("general") {
        return false;
    }
    bare.chars().any(|ch| matches!(ch, 'y' | 'd' | 'h' | 's'))
        || (bare.contains('m') && !bare.contains('0') && !bare.contains('#'))
}

pub fn serial_to_datetime(serial: f64, date1904: bool) -> Option<NaiveDateTime> {
    if !serial.is_finite() || serial < 0.0 || serial > 2_958_466.0 {
        return None;
    }
    let base = if date1904 {
        NaiveDate::from_ymd_opt(1904, 1, 1)?
    } else {
        NaiveDate::from_ymd_opt(1899, 12, if serial >= 61.0 { 30 } else { 31 })?
    };
    let days = serial.floor();
    let millis = ((serial - days) * 86_400_000.0).round() as i64;
    Some(base.and_hms_opt(0, 0, 0)? + Duration::days(days as i64) + Duration::milliseconds(millis))
}

pub fn datetime_to_serial(value: NaiveDateTime, date1904: bool) -> f64 {
    let base = if date1904 {
        NaiveDate::from_ymd_opt(1904, 1, 1).unwrap()
    } else {
        NaiveDate::from_ymd_opt(1899, 12, 30).unwrap()
    };
    let delta = value - base.and_hms_opt(0, 0, 0).unwrap();
    let mut serial = delta.num_milliseconds() as f64 / 86_400_000.0;
    if !date1904 && serial < 61.0 {
        serial -= 1.0;
    }
    serial
}

pub fn general(value: f64) -> String {
    if value == 0.0 {
        return "0".into();
    }
    if !value.is_finite() {
        return "#NUM!".into();
    }
    let magnitude = value.abs().log10().floor() as i32;
    if (-9..11).contains(&magnitude) {
        let integer_digits = if value.abs() < 1.0 { 1 } else { magnitude + 1 };
        let decimals = (10 - integer_digits).max(0) as usize;
        let text = format!("{value:.decimals$}");
        let text = if text.contains('.') {
            text.trim_end_matches('0').trim_end_matches('.').to_string()
        } else {
            text
        };
        if text != "0" && text != "-0" {
            return text;
        }
    }
    {
        let text = format!("{value:.5E}");
        let (mantissa, exponent) = text.split_once('E').unwrap_or((&text, "0"));
        let mantissa = mantissa.trim_end_matches('0').trim_end_matches('.');
        let exponent: i32 = exponent.parse().unwrap_or(0);
        format!(
            "{mantissa}E{}{:02}",
            if exponent < 0 { '-' } else { '+' },
            exponent.abs()
        )
    }
}

fn with_thousands(digits: &str) -> String {
    let mut out = String::new();
    for (i, ch) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(ch);
    }
    out
}

#[derive(Default)]
struct NumberPattern {
    prefix: String,
    suffix: String,
    min_integer: usize,
    min_decimals: usize,
    max_decimals: usize,
    thousands: bool,
    percent: usize,
    scientific: bool,
}

fn number_pattern(section: &str) -> NumberPattern {
    let mut pattern = NumberPattern::default();
    let mut chars = section.chars().peekable();
    let mut seen_number = false;
    let mut in_decimals = false;
    let mut literal = String::new();

    while let Some(ch) = chars.next() {
        match ch {
            '"' => {
                for next in chars.by_ref() {
                    if next == '"' {
                        break;
                    }
                    literal.push(next);
                }
            }
            '\\' => {
                if let Some(next) = chars.next() {
                    literal.push(next);
                }
            }
            '_' => {
                chars.next();
                literal.push(' ');
            }
            '*' => {
                chars.next();
            }
            '[' => {
                let inner: String = chars.by_ref().take_while(|&c| c != ']').collect();
                if let Some(currency) = inner.strip_prefix('$') {
                    literal.push_str(currency.split('-').next().unwrap_or_default());
                }
            }
            '0' | '#' | '?' => {
                if !seen_number {
                    pattern.prefix = std::mem::take(&mut literal);
                    seen_number = true;
                } else if !literal.is_empty() && !pattern.scientific {
                    literal.clear();
                }
                if in_decimals {
                    pattern.max_decimals += 1;
                    if ch == '0' {
                        pattern.min_decimals = pattern.max_decimals;
                    }
                } else if ch == '0' {
                    pattern.min_integer += 1;
                }
            }
            '.' if seen_number || chars.peek().is_some_and(|c| matches!(c, '0' | '#' | '?')) => {
                if !seen_number {
                    pattern.prefix = std::mem::take(&mut literal);
                    seen_number = true;
                }
                in_decimals = true;
            }
            ',' if seen_number && !in_decimals => pattern.thousands = true,
            '%' => {
                pattern.percent += 1;
                literal.push('%');
            }
            'E' | 'e' if seen_number && chars.peek().is_some_and(|c| matches!(c, '+' | '-')) => {
                chars.next();
                pattern.scientific = true;
                while chars.peek().is_some_and(|c| matches!(c, '0' | '#')) {
                    chars.next();
                }
            }
            _ => literal.push(ch),
        }
    }
    if seen_number {
        pattern.suffix = literal;
    } else {
        pattern.prefix = literal;
    }
    pattern
}

fn format_number(value: f64, section: &str, signed: bool) -> String {
    let pattern = number_pattern(section);
    if pattern.min_integer == 0
        && pattern.max_decimals == 0
        && !section.contains('#')
        && !section.contains('?')
    {
        return format!("{}{}", pattern.prefix, pattern.suffix);
    }
    let mut value = value * 100f64.powi(pattern.percent as i32);
    let negative = value < 0.0 && signed;
    value = value.abs();

    let body = if pattern.scientific {
        let decimals = pattern.max_decimals;
        let text = format!("{value:.decimals$E}");
        let (mantissa, exponent) = text.split_once('E').unwrap_or((&text, "0"));
        let exponent: i32 = exponent.parse().unwrap_or(0);
        format!(
            "{mantissa}E{}{:02}",
            if exponent < 0 { '-' } else { '+' },
            exponent.abs()
        )
    } else {
        let decimals = pattern.max_decimals;
        let text = format!("{value:.decimals$}");
        let (integer, fraction) = text.split_once('.').unwrap_or((&text, ""));
        let mut fraction = fraction.to_string();
        while fraction.len() > pattern.min_decimals && fraction.ends_with('0') {
            fraction.pop();
        }
        let mut integer = integer.trim_start_matches('0').to_string();
        while integer.len() < pattern.min_integer {
            integer.insert(0, '0');
        }
        if pattern.thousands {
            integer = with_thousands(&integer);
        }
        if fraction.is_empty() {
            if integer.is_empty() {
                "0".into()
            } else {
                integer
            }
        } else {
            format!("{integer}.{fraction}")
        }
    };

    let sign = if negative && body.chars().any(|c| c.is_ascii_digit() && c != '0') {
        "-"
    } else {
        ""
    };
    format!("{sign}{}{body}{}", pattern.prefix, pattern.suffix)
}

const MONTHS: [&str; 12] = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];
const DAYS: [&str; 7] = [
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
];

#[derive(Debug, Clone, PartialEq)]
enum DateToken {
    Literal(String),
    Year(usize),
    Month(usize),
    Minute(usize),
    Day(usize),
    Hour(usize),
    Second(usize),
    Fraction(usize),
    AmPm(bool),
    Elapsed(char),
}

fn date_tokens(section: &str) -> Vec<DateToken> {
    let chars: Vec<char> = section.chars().collect();
    let mut tokens = Vec::new();
    let mut i = 0;
    let run = |i: usize, ch: char| {
        chars[i..]
            .iter()
            .take_while(|c| c.eq_ignore_ascii_case(&ch))
            .count()
    };
    while i < chars.len() {
        let ch = chars[i];
        let lower = ch.to_ascii_lowercase();
        match lower {
            '"' => {
                let literal: String = chars[i + 1..].iter().take_while(|&&c| c != '"').collect();
                i += literal.chars().count() + 2;
                tokens.push(DateToken::Literal(literal));
            }
            '\\' => {
                if let Some(next) = chars.get(i + 1) {
                    tokens.push(DateToken::Literal(next.to_string()));
                }
                i += 2;
            }
            '_' => {
                tokens.push(DateToken::Literal(" ".into()));
                i += 2;
            }
            '*' => i += 2,
            '[' => {
                let inner: String = chars[i + 1..].iter().take_while(|&&c| c != ']').collect();
                i += inner.chars().count() + 2;
                let first = inner.chars().next().map(|c| c.to_ascii_lowercase());
                if let Some(unit @ ('h' | 'm' | 's')) = first {
                    tokens.push(DateToken::Elapsed(unit));
                }
            }
            'y' => {
                let n = run(i, 'y');
                tokens.push(DateToken::Year(n));
                i += n;
            }
            'm' => {
                let n = run(i, 'm');
                tokens.push(DateToken::Month(n));
                i += n;
            }
            'd' => {
                let n = run(i, 'd');
                tokens.push(DateToken::Day(n));
                i += n;
            }
            'h' => {
                let n = run(i, 'h');
                tokens.push(DateToken::Hour(n));
                i += n;
            }
            's' => {
                let n = run(i, 's');
                tokens.push(DateToken::Second(n));
                i += n;
            }
            '.' if chars.get(i + 1) == Some(&'0') => {
                let n = run(i + 1, '0');
                tokens.push(DateToken::Fraction(n));
                i += n + 1;
            }
            'a' if chars[i..]
                .iter()
                .collect::<String>()
                .to_ascii_lowercase()
                .starts_with("am/pm") =>
            {
                tokens.push(DateToken::AmPm(true));
                i += 5;
            }
            'a' if chars[i..]
                .iter()
                .collect::<String>()
                .to_ascii_lowercase()
                .starts_with("a/p") =>
            {
                tokens.push(DateToken::AmPm(false));
                i += 3;
            }
            _ => {
                tokens.push(DateToken::Literal(ch.to_string()));
                i += 1;
            }
        }
    }

    let significant: Vec<usize> = (0..tokens.len())
        .filter(|&i| !matches!(tokens[i], DateToken::Literal(_)))
        .collect();
    for (position, &index) in significant.iter().enumerate() {
        if let DateToken::Month(n) = tokens[index] {
            let after_hour = position > 0
                && matches!(
                    tokens[significant[position - 1]],
                    DateToken::Hour(_) | DateToken::Elapsed('h')
                );
            let before_second = significant.get(position + 1).is_some_and(|&next| {
                matches!(tokens[next], DateToken::Second(_) | DateToken::Elapsed('s'))
            });
            if n <= 2 && (after_hour || before_second) {
                tokens[index] = DateToken::Minute(n);
            }
        }
    }
    tokens
}

fn format_date(serial: f64, section: &str, date1904: bool) -> String {
    let Some(value) = serial_to_datetime(serial, date1904) else {
        return "#".repeat(8);
    };
    let tokens = date_tokens(section);
    let twelve_hour = tokens
        .iter()
        .any(|token| matches!(token, DateToken::AmPm(_)));
    let mut out = String::new();
    for token in tokens {
        match token {
            DateToken::Literal(text) => out.push_str(&text),
            DateToken::Year(n) if n <= 2 => out.push_str(&format!("{:02}", value.year() % 100)),
            DateToken::Year(_) => out.push_str(&value.year().to_string()),
            DateToken::Month(1) => out.push_str(&value.month().to_string()),
            DateToken::Month(2) => out.push_str(&format!("{:02}", value.month())),
            DateToken::Month(3) => out.push_str(&MONTHS[value.month0() as usize][..3]),
            DateToken::Month(5) => out.push_str(&MONTHS[value.month0() as usize][..1]),
            DateToken::Month(_) => out.push_str(MONTHS[value.month0() as usize]),
            DateToken::Day(1) => out.push_str(&value.day().to_string()),
            DateToken::Day(2) => out.push_str(&format!("{:02}", value.day())),
            DateToken::Day(3) => {
                out.push_str(&DAYS[value.weekday().num_days_from_monday() as usize][..3])
            }
            DateToken::Day(_) => {
                out.push_str(DAYS[value.weekday().num_days_from_monday() as usize])
            }
            DateToken::Hour(n) => {
                let mut hour = value.hour();
                if twelve_hour {
                    hour %= 12;
                    if hour == 0 {
                        hour = 12;
                    }
                }
                out.push_str(&if n >= 2 {
                    format!("{hour:02}")
                } else {
                    hour.to_string()
                });
            }
            DateToken::Minute(n) => out.push_str(&if n >= 2 {
                format!("{:02}", value.minute())
            } else {
                value.minute().to_string()
            }),
            DateToken::Second(n) => out.push_str(&if n >= 2 {
                format!("{:02}", value.second())
            } else {
                value.second().to_string()
            }),
            DateToken::Fraction(n) => {
                let fraction = value.nanosecond() as f64 / 1e9;
                let digits = format!("{fraction:.n$}");
                out.push_str(digits.trim_start_matches('0'));
            }
            DateToken::AmPm(full) => {
                let pm = value.hour() >= 12;
                out.push_str(match (full, pm) {
                    (true, false) => "AM",
                    (true, true) => "PM",
                    (false, false) => "A",
                    (false, true) => "P",
                });
            }
            DateToken::Elapsed(unit) => {
                let total = (serial * 86_400.0).round() as i64;
                out.push_str(&match unit {
                    'h' => (total / 3600).to_string(),
                    'm' => (total / 60).to_string(),
                    _ => total.to_string(),
                });
            }
        }
    }
    out
}

pub fn format_value(value: f64, code: &str, date1904: bool) -> String {
    let code = code.trim();
    if code.is_empty() || code.eq_ignore_ascii_case("general") {
        return general(value);
    }
    let parts = sections(code);
    let (section, signed) = if value < 0.0 && parts.len() >= 2 {
        (parts[1], false)
    } else if value == 0.0 && parts.len() >= 3 {
        (parts[2], true)
    } else {
        (parts[0], true)
    };
    let bare_section = bare(section);
    if bare_section.contains("general") {
        let text = general(if signed { value } else { value.abs() });
        return section
            .replace("General", &text)
            .replace("general", &text)
            .replace('"', "");
    }
    if is_date_format(section) {
        return format_date(value, section, date1904);
    }
    if bare_section.contains('/') && bare_section.contains('?') {
        return general(value);
    }
    format_number(value, section, signed)
}

pub fn iso_datetime(serial: f64, date1904: bool) -> Option<String> {
    let value = serial_to_datetime(serial, date1904)?;
    Some(if value.time() == chrono::NaiveTime::MIN {
        value.format("%Y-%m-%d").to_string()
    } else if value.second() == 0 {
        value.format("%Y-%m-%d %H:%M").to_string()
    } else {
        value.format("%Y-%m-%d %H:%M:%S").to_string()
    })
}

pub fn parse_iso_datetime(text: &str) -> Option<NaiveDateTime> {
    let text = text.trim();
    for format in [
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%dT%H:%M",
    ] {
        if let Ok(value) = NaiveDateTime::parse_from_str(text, format) {
            return Some(value);
        }
    }
    NaiveDate::parse_from_str(text, "%Y-%m-%d")
        .ok()?
        .and_hms_opt(0, 0, 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn general_matches_excel() {
        assert_eq!(general(42.0), "42");
        assert_eq!(general(0.1 + 0.2), "0.3");
        assert_eq!(general(-3.5), "-3.5");
        assert_eq!(general(123456789012.0), "1.23457E+11");
        assert_eq!(general(1.0 / 3.0), "0.333333333");
        assert_eq!(general(1234.567890123), "1234.56789");
        assert_eq!(general(12345678901.0), "12345678901");
        assert_eq!(general(0.000123456789), "0.000123457");
        assert_eq!(general(1.234e-10), "1.234E-10");
    }

    #[test]
    fn number_formats() {
        assert_eq!(format_value(1234.5, "#,##0.00", false), "1,234.50");
        assert_eq!(format_value(0.256, "0.0%", false), "25.6%");
        assert_eq!(format_value(-1234.0, "#,##0 ;(#,##0)", false), "(1,234)");
        assert_eq!(format_value(5.0, "0.00", false), "5.00");
        assert_eq!(format_value(12345.678, "0.00E+00", false), "1.23E+04");
        assert_eq!(format_value(9.5, "\"€\"#,##0.00", false), "€9.50");
        assert_eq!(format_value(1500.0, "#,##0 \"Kč\"", false), "1,500 Kč");
        assert_eq!(format_value(3.0, "[$$-409]#,##0.00", false), "$3.00");
        assert_eq!(format_value(0.0, "#,##0;-#,##0;\"-\"", false), "-");
        assert_eq!(format_value(7.0, "00000", false), "00007");
        assert_eq!(format_value(2.5, "#.##", false), "2.5");
    }

    #[test]
    fn dates_and_times() {
        assert_eq!(format_value(45000.0, "yyyy-mm-dd", false), "2023-03-15");
        assert_eq!(format_value(45000.0, "m/d/yyyy", false), "3/15/2023");
        assert_eq!(format_value(45000.0, "d-mmm-yy", false), "15-Mar-23");
        assert_eq!(format_value(45000.75, "h:mm AM/PM", false), "6:00 PM");
        assert_eq!(
            format_value(45000.5, "dd.mm.yyyy hh:mm", false),
            "15.03.2023 12:00"
        );
        assert_eq!(format_value(1.5, "[h]:mm:ss", false), "36:00:00");
        assert_eq!(format_value(45000.0, "dddd", false), "Wednesday");
        assert_eq!(
            iso_datetime(45000.25, false).as_deref(),
            Some("2023-03-15 06:00")
        );
        let serial = datetime_to_serial(parse_iso_datetime("2023-03-15").unwrap(), false);
        assert_eq!(serial, 45000.0);
        assert!(is_date_format("mm/dd/yy"));
        assert!(!is_date_format("0.00"));
        assert!(!is_date_format("General"));
    }
}
