use crate::{
    models::types::{BrowseItem, Protocol, TestResponse},
    services::{connection::Resolved, validation},
};
use base64::{Engine, engine::general_purpose::STANDARD_NO_PAD};
use regex::Regex;
use sha2::{Digest, Sha256};
use std::{
    net::{IpAddr, SocketAddr},
    sync::OnceLock,
    time::Duration,
};
use tokio::net::TcpStream;

mod ftp;
mod ssh;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
const OVERALL_TIMEOUT: Duration = Duration::from_secs(20);
const MISMATCH: &str = "The host key does not match the pinned fingerprint";

type ListEntry = (String, &'static str, i64, Option<i64>);

const FRIENDLY_ERRORS: [(&str, &str); 8] = [
    (
        r"unable to authenticate|authentication failed|login incorrect|\b530\b|not logged in",
        "Authentication failed: check the username, password or SSH key",
    ),
    (
        r"connection refused|actively refused",
        "Connection refused: nothing is listening on that host and port",
    ),
    (
        r"i/o timeout|timed out|deadline exceeded|\btimeout\b",
        "Connection timed out: the host did not answer from the panel",
    ),
    (
        r"no route to host|network is unreachable|unreachable",
        "The host is unreachable from the panel",
    ),
    (
        r"no such host|name resolution|lookup .* on",
        "The host name could not be resolved",
    ),
    (
        r"host key mismatch|knownhosts: key mismatch|key is unknown",
        MISMATCH,
    ),
    (r"permission denied", "Permission denied on the remote host"),
    (
        r"directory not found|no such file|not found",
        "The remote path does not exist",
    ),
];

fn patterns() -> &'static Vec<(Regex, &'static str)> {
    static PATTERNS: OnceLock<Vec<(Regex, &'static str)>> = OnceLock::new();
    PATTERNS.get_or_init(|| {
        FRIENDLY_ERRORS
            .iter()
            .filter_map(|(pattern, message)| {
                Regex::new(&format!("(?i){pattern}"))
                    .ok()
                    .map(|regex| (regex, *message))
            })
            .collect()
    })
}

pub fn friendly_error(text: &str) -> String {
    for (regex, message) in patterns() {
        if regex.is_match(text) {
            return (*message).to_string();
        }
    }
    validation::clean_text(text, 500)
}

fn io_message(error: &std::io::Error) -> String {
    match error.kind() {
        std::io::ErrorKind::ConnectionRefused => friendly_error("connection refused"),
        std::io::ErrorKind::TimedOut => friendly_error("timed out"),
        _ => friendly_error(&error.to_string()),
    }
}

pub fn fingerprints(blob: &[u8]) -> (String, String) {
    let sha = format!("SHA256:{}", STANDARD_NO_PAD.encode(Sha256::digest(blob)));
    let digest = md5::compute(blob);
    let md5 = format!(
        "MD5:{}",
        digest
            .0
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<Vec<_>>()
            .join(":")
    );
    (sha, md5)
}

pub fn pin_matches(pin: &str, sha: &str, md5: &str) -> bool {
    if let Some(value) = pin.strip_prefix("SHA256:") {
        value.trim_end_matches('=') == sha.trim_start_matches("SHA256:")
    } else {
        pin.eq_ignore_ascii_case(md5)
    }
}

struct Failure(String);

impl From<std::io::Error> for Failure {
    fn from(error: std::io::Error) -> Self {
        Self(io_message(&error))
    }
}

async fn connect_tcp(ip: IpAddr, port: u16) -> Result<TcpStream, Failure> {
    let stream = tokio::time::timeout(
        CONNECT_TIMEOUT,
        TcpStream::connect(SocketAddr::new(ip, port)),
    )
    .await
    .map_err(|_| Failure(friendly_error("timed out")))??;
    stream.set_nodelay(true).ok();
    Ok(stream)
}

fn join(parent: &str, name: &str) -> String {
    if parent.ends_with('/') {
        format!("{parent}{name}")
    } else {
        format!("{parent}/{name}")
    }
}

pub fn mode_kind(permissions: Option<u32>) -> &'static str {
    match permissions.map(|mode| mode & 0o170000) {
        Some(0o040000) => "directory",
        Some(0o120000) => "symlink",
        _ => "file",
    }
}

fn browse_item(
    parent: &str,
    name: &str,
    kind: &str,
    size: i64,
    modified: Option<i64>,
) -> Option<BrowseItem> {
    if name.is_empty() || name == "." || name == ".." || name.contains('/') || name.len() > 1024 {
        return None;
    }
    let path = validation::normalize_path(&join(parent, name)).ok()?;
    Some(BrowseItem {
        name: validation::clean_text(name, 1024),
        path,
        kind: kind.to_string(),
        size: if kind == "directory" { 0 } else { size.max(0) },
        modified,
    })
}

fn failed_outcome(message: String, fingerprint: Option<String>) -> TestResponse {
    TestResponse {
        ok: false,
        message,
        fingerprint,
    }
}

pub async fn test(conn: &Resolved, ip: IpAddr) -> TestResponse {
    let run = async {
        match conn.protocol {
            Protocol::Ftp => ftp::test_ftp(conn, ip).await,
            Protocol::Sftp | Protocol::Scp => ssh::test_ssh(conn, ip).await,
        }
    };
    match tokio::time::timeout(OVERALL_TIMEOUT, run).await {
        Ok(outcome) => outcome,
        Err(_) => failed_outcome(friendly_error("timed out"), None),
    }
}

pub async fn browse(conn: &Resolved, ip: IpAddr, path: &str) -> Result<Vec<BrowseItem>, String> {
    let run = async {
        match conn.protocol {
            Protocol::Ftp => ftp::browse_ftp(conn, ip, path).await,
            Protocol::Sftp | Protocol::Scp => ssh::browse_ssh(conn, ip, path).await,
        }
    };
    match tokio::time::timeout(OVERALL_TIMEOUT, run).await {
        Ok(result) => result.map_err(|failure| failure.0),
        Err(_) => Err(friendly_error("timed out")),
    }
}

#[cfg(test)]
mod tests {
    use super::ftp::{parse_list_line, parse_mlsd_line};
    use super::*;
    use crate::models::types::AuthMethod;

    const ED25519_BLOB: &str =
        "AAAAC3NzaC1lZDI1NTE5AAAAIBxb6ZBhdqruJb7cKtdYub+55j8eDqD2psCVHf17w9JK";

    #[test]
    fn fingerprints_match_known_key() {
        let blob = base64::engine::general_purpose::STANDARD
            .decode(ED25519_BLOB)
            .unwrap();
        let (sha, md5) = fingerprints(&blob);
        assert_eq!(sha, "SHA256:NXyBoWpk+w0WH6w4xMqN6+sLRSC2HMWNgXkDcvp52lE");
        assert_eq!(md5, "MD5:39:01:95:4b:89:72:cf:4f:94:4a:ad:04:2d:74:70:51");
        assert!(pin_matches(&sha, &sha, &md5));
        assert!(pin_matches(&md5, &sha, &md5));
        assert!(!pin_matches("SHA256:other", &sha, &md5));
    }

    #[test]
    fn list_lines_are_parsed() {
        let now = 1_700_000_000;
        let (name, kind, size, modified) =
            parse_list_line("drwxr-xr-x   2 ftp ftp   4096 Jan  5  2021 my dir", now).unwrap();
        assert_eq!((name.as_str(), kind, size), ("my dir", "directory", 4096));
        assert_eq!(modified, Some(1_609_804_800));
        let (name, kind, size, modified) =
            parse_list_line("-rw-r--r-- 1 u g 1234 Nov 14 22:00 file.txt", now).unwrap();
        assert_eq!((name.as_str(), kind, size), ("file.txt", "file", 1234));
        assert_eq!(modified, Some(1_699_999_200));
        let (name, kind, _, _) =
            parse_list_line("lrwxrwxrwx 1 u g 4 Jan 1 2020 link -> target", now).unwrap();
        assert_eq!((name.as_str(), kind), ("link", "symlink"));
        assert!(parse_list_line("total 12", now).is_none());
    }

    #[test]
    fn mlsd_facts_are_parsed() {
        let (name, kind, size, modified) =
            parse_mlsd_line("type=file;size=12;modify=20200102030405; a b.txt").unwrap();
        assert_eq!((name.as_str(), kind, size), ("a b.txt", "file", 12));
        assert_eq!(modified, Some(1_577_934_245));
        let (_, kind, _, modified) = parse_mlsd_line("type=dir;perm=el; sub").unwrap();
        assert_eq!(kind, "directory");
        assert_eq!(modified, None);
        assert!(parse_mlsd_line("type=cdir; .").is_none());
    }

    #[test]
    fn ftp_timestamps_handle_rollover_and_invalid_dates() {
        let new_year = 1_704_067_200; // 2024-01-01 UTC
        let dec = parse_list_line("-rw-r--r-- 1 u g 1 Dec 31 23:59 file", new_year).unwrap();
        assert_eq!(dec.3, Some(new_year - 60));
        for date in ["Feb 31 2024", "Jan 1 32:00", "Jan 1 9223372036854775807"] {
            let line = format!("-rw-r--r-- 1 u g 1 {date} file");
            assert_eq!(parse_list_line(&line, new_year).unwrap().3, None);
        }
        let line = "type=file;modify=20240231010000; file";
        assert_eq!(parse_mlsd_line(line).unwrap().3, None);
    }

    #[test]
    fn errors_are_mapped() {
        assert!(friendly_error("530 Login incorrect").starts_with("Authentication failed"));
        assert!(
            friendly_error("Connection refused (os error 111)").starts_with("Connection refused")
        );
        assert!(friendly_error("operation timed out").starts_with("Connection timed out"));
        assert!(friendly_error("No route to host").contains("unreachable"));
        assert_eq!(
            friendly_error("No such file"),
            "The remote path does not exist"
        );
        assert_eq!(
            friendly_error("Permission denied"),
            "Permission denied on the remote host"
        );
        assert_eq!(friendly_error("weird"), "weird");
    }

    #[test]
    fn permission_bits_map_to_kinds() {
        assert_eq!(mode_kind(Some(0o040755)), "directory");
        assert_eq!(mode_kind(Some(0o120777)), "symlink");
        assert_eq!(mode_kind(Some(0o100644)), "file");
        assert_eq!(mode_kind(None), "file");
    }

    #[tokio::test]
    #[ignore = "requires a local SSH test server on SERVER_IMPORTER_TEST_SSH_PORT"]
    async fn live_wrong_password_fails_fast() {
        let ip = IpAddr::from([127, 0, 0, 1]);
        let port = std::env::var("SERVER_IMPORTER_TEST_SSH_PORT")
            .expect("set SERVER_IMPORTER_TEST_SSH_PORT to a local SSH test server port")
            .parse()
            .expect("SSH test port must be a number");
        let conn = Resolved {
            protocol: Protocol::Sftp,
            auth: AuthMethod::Password,
            host: ip.to_string(),
            port,
            username: "nobody".into(),
            password: Some("wrong".into()),
            ssh_key: None,
            passphrase: None,
            fingerprint: None,
        };
        let started = std::time::Instant::now();
        let outcome = test(&conn, ip).await;
        let elapsed = started.elapsed();
        assert!(!outcome.ok);
        assert!(outcome.message.starts_with("Authentication failed"));
        assert!(elapsed < Duration::from_secs(3));
    }
}
