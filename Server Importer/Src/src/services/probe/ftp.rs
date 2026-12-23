use super::{
    CONNECT_TIMEOUT, Failure, ListEntry, browse_item, connect_tcp, failed_outcome, friendly_error,
    io_message,
};
use crate::{
    models::types::{BrowseItem, TestResponse},
    services::{connection::Resolved, validation},
};
use chrono::{DateTime, Datelike, NaiveDate, NaiveDateTime, Utc};
use std::net::{IpAddr, SocketAddr};
use suppaftp::{FtpError, Mode, tokio::AsyncFtpStream};
use tokio::net::TcpStream;

fn ftp_failure(error: &FtpError) -> Failure {
    match error {
        FtpError::ConnectionError(error) => Failure(io_message(error)),
        FtpError::UnexpectedResponse(response) => Failure(friendly_error(&format!(
            "{} {}",
            response.status.code(),
            String::from_utf8_lossy(&response.body)
        ))),
        other => Failure(friendly_error(&other.to_string())),
    }
}

async fn ftp_open(conn: &Resolved, ip: IpAddr) -> Result<AsyncFtpStream, Failure> {
    let stream = connect_tcp(ip, conn.port).await?;
    let mut ftp = AsyncFtpStream::connect_with_stream(stream)
        .await
        .map_err(|error| ftp_failure(&error))?
        .passive_stream_builder(move |addr| {
            Box::pin(async move {
                tokio::time::timeout(
                    CONNECT_TIMEOUT,
                    TcpStream::connect(SocketAddr::new(ip, addr.port())),
                )
                .await
                .map_err(|_| {
                    FtpError::ConnectionError(std::io::Error::from(std::io::ErrorKind::TimedOut))
                })?
                .map_err(FtpError::ConnectionError)
            })
        });
    ftp.set_mode(Mode::Passive);
    let password = conn.password.clone().unwrap_or_default();
    ftp.login(conn.username.clone(), password)
        .await
        .map_err(|error| ftp_failure(&error))?;
    Ok(ftp)
}

pub(super) async fn test_ftp(conn: &Resolved, ip: IpAddr) -> TestResponse {
    let result = async {
        let mut ftp = ftp_open(conn, ip).await?;
        let pwd = ftp.pwd().await.map_err(|error| ftp_failure(&error))?;
        ftp.quit().await.ok();
        Ok::<_, Failure>(pwd)
    }
    .await;
    match result {
        Ok(pwd) => TestResponse {
            ok: true,
            message: format!(
                "Connected to {}:{} (home: {})",
                conn.host,
                conn.port,
                validation::clean_text(&pwd, 300)
            ),
            fingerprint: None,
        },
        Err(failure) => failed_outcome(failure.0, None),
    }
}

fn list_time(month: &str, day: &str, last: &str, now: i64) -> Option<i64> {
    if !last.contains(':') {
        let date = NaiveDate::parse_from_str(&format!("{month} {day} {last}"), "%b %d %Y").ok()?;
        return Some(date.and_hms_opt(0, 0, 0)?.and_utc().timestamp());
    }

    // LIST omits the year for recent files, including those from last December.
    let year = DateTime::from_timestamp(now, 0)?.year();
    [year, year - 1].into_iter().find_map(|year| {
        let text = format!("{year} {month} {day} {last}");
        let date = NaiveDateTime::parse_from_str(&text, "%Y %b %d %H:%M").ok()?;
        let timestamp = date.and_utc().timestamp();
        (timestamp <= now + 86_400).then_some(timestamp)
    })
}

pub fn parse_list_line(line: &str, now: i64) -> Option<ListEntry> {
    let line = line.trim_end_matches(['\r', '\n']);
    let kind = match line.chars().next()? {
        'd' => "directory",
        'l' => "symlink",
        '-' => "file",
        _ => return None,
    };
    let mut rest = line;
    let mut fields = Vec::with_capacity(8);
    for _ in 0..8 {
        rest = rest.trim_start();
        let end = rest.find(char::is_whitespace)?;
        fields.push(&rest[..end]);
        rest = &rest[end..];
    }
    let name = rest.strip_prefix(' ').unwrap_or(rest.trim_start());
    let name = if kind == "symlink" {
        name.split_once(" -> ").map_or(name, |(name, _)| name)
    } else {
        name
    };
    if name.is_empty() {
        return None;
    }
    let size = fields[4].parse::<i64>().ok()?;
    let modified = list_time(fields[5], fields[6], fields[7], now);
    Some((name.to_string(), kind, size, modified))
}

fn parse_mlsd_time(value: &str) -> Option<i64> {
    let digits = value.split('.').next()?;
    if digits.len() != 14 || !digits.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let date = NaiveDateTime::parse_from_str(digits, "%Y%m%d%H%M%S").ok()?;
    Some(date.and_utc().timestamp())
}

pub fn parse_mlsd_line(line: &str) -> Option<ListEntry> {
    let line = line.trim_end_matches(['\r', '\n']);
    let (facts, name) = line.split_once(' ')?;
    let mut kind = None;
    let mut size = 0;
    let mut modified = None;
    for fact in facts.split(';').filter(|fact| !fact.is_empty()) {
        let (key, value) = fact.split_once('=')?;
        let value = value.to_ascii_lowercase();
        match key.to_ascii_lowercase().as_str() {
            "type" => {
                kind = match value.as_str() {
                    "file" => Some("file"),
                    "dir" => Some("directory"),
                    value if value.starts_with("os.unix=slink") => Some("symlink"),
                    _ => None,
                }
            }
            "size" => size = value.parse().unwrap_or(0),
            "modify" => modified = parse_mlsd_time(&value),
            _ => {}
        }
    }
    Some((name.to_string(), kind?, size, modified))
}

fn ftp_items(
    path: &str,
    lines: &[String],
    parse: impl Fn(&str) -> Option<ListEntry>,
) -> Vec<BrowseItem> {
    lines
        .iter()
        .filter_map(|line| parse(line))
        .filter_map(|(name, kind, size, modified)| browse_item(path, &name, kind, size, modified))
        .collect()
}

async fn ftp_listing(
    ftp: &mut AsyncFtpStream,
    path: &str,
    target: Option<&str>,
) -> Result<Vec<BrowseItem>, Failure> {
    if let Ok(lines) = ftp.mlsd(target).await {
        return Ok(ftp_items(path, &lines, parse_mlsd_line));
    }

    let list_failure = match ftp.list(target).await {
        Ok(lines) => {
            let now = Utc::now().timestamp();
            return Ok(ftp_items(path, &lines, |line| parse_list_line(line, now)));
        }
        Err(error) => ftp_failure(&error),
    };

    let names = ftp.nlst(target).await.map_err(|_| list_failure)?;
    Ok(names
        .iter()
        .filter_map(|name| {
            let basename = name.rsplit('/').next().unwrap_or(name);
            browse_item(path, basename, "file", 0, None)
        })
        .collect())
}

pub(super) async fn browse_ftp(
    conn: &Resolved,
    ip: IpAddr,
    path: &str,
) -> Result<Vec<BrowseItem>, Failure> {
    let mut ftp = ftp_open(conn, ip).await?;
    let target = if path == "/" { None } else { Some(path) };
    let result = ftp_listing(&mut ftp, path, target).await;
    ftp.quit().await.ok();
    result
}
