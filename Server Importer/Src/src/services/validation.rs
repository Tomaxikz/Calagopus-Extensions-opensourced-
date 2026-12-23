use regex::Regex;
use std::{
    net::{IpAddr, Ipv4Addr, Ipv6Addr},
    sync::LazyLock,
};

static FINGERPRINT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^(sha256:[A-Za-z0-9+/=]{16,}|md5:([a-f0-9]{2}:){15}[a-f0-9]{2})$").unwrap()
});

pub fn has_control(value: &str) -> bool {
    value.chars().any(char::is_control)
}

pub fn normalize_path(value: &str) -> Result<String, String> {
    let value = value.trim();
    if value.len() > 1024 || has_control(value) {
        return Err("Path is too long or contains control characters".into());
    }
    let mut parts = Vec::new();
    for part in value.split('/') {
        match part {
            "" | "." => {}
            ".." => return Err("Path must not contain '..'".into()),
            part => parts.push(part),
        }
    }
    let joined = format!("/{}", parts.join("/"));
    if joined.len() > 1024 {
        return Err("Path is too long".into());
    }
    Ok(joined)
}

pub fn inside(parent: &str, child: &str) -> bool {
    parent == "/"
        || child
            .strip_prefix(parent)
            .is_some_and(|rest| rest.starts_with('/'))
}

pub fn normalize_fingerprint(value: &str) -> Result<Option<String>, String> {
    let value = value.trim();
    if value.is_empty() {
        return Ok(None);
    }
    if value.len() > 255 || !FINGERPRINT.is_match(value) {
        return Err("Host key fingerprint must look like SHA256:... or MD5:aa:bb:...".into());
    }
    let (prefix, rest) = value.split_once(':').unwrap_or((value, ""));
    if prefix.eq_ignore_ascii_case("sha256") {
        Ok(Some(format!("SHA256:{rest}")))
    } else {
        Ok(Some(format!("MD5:{}", rest.to_ascii_lowercase())))
    }
}

pub fn normalize_username(value: &str) -> Result<String, String> {
    let value = value.trim();
    if value.is_empty() || value.len() > 255 || has_control(value) {
        return Err("Username must be 1-255 characters without control characters".into());
    }
    Ok(value.to_string())
}

pub fn normalize_port(value: i64) -> Result<u16, String> {
    u16::try_from(value)
        .ok()
        .filter(|port| *port != 0)
        .ok_or_else(|| "Port must be between 1 and 65535".to_string())
}

pub fn normalize_host(raw: &str) -> Result<(String, Option<u16>), String> {
    let mut rest = raw.trim();
    if let Some(index) = rest.find("://") {
        rest = &rest[index + 3..];
    }
    if let Some(index) = rest.find(['/', '?', '#']) {
        rest = &rest[..index];
    }
    if rest.contains('@') {
        return Err("Host must not contain credentials".into());
    }
    let (host, port) = if let Some(inner) = rest.strip_prefix('[') {
        let (host, tail) = inner.split_once(']').ok_or("Invalid IPv6 host")?;
        let port = match tail.strip_prefix(':') {
            Some(port) => Some(port),
            None if tail.is_empty() => None,
            None => return Err("Invalid host".into()),
        };
        (host, port)
    } else if rest.matches(':').count() == 1 {
        let (host, port) = rest.split_once(':').unwrap_or((rest, ""));
        (host, Some(port))
    } else {
        (rest, None)
    };
    let port = match port {
        Some(port) => Some(normalize_port(
            port.parse::<i64>().map_err(|_| "Invalid port in host")?,
        )?),
        None => None,
    };
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    if host.is_empty() || host.len() > 255 || has_control(&host) {
        return Err("Host must be 1-255 characters without control characters".into());
    }
    if host.parse::<IpAddr>().is_err()
        && !host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_')
    {
        return Err("Host contains invalid characters".into());
    }
    if host == "localhost" || host.ends_with(".localhost") || host.ends_with(".local") {
        return Err("Local host names are not allowed".into());
    }
    Ok((host, port))
}

fn global_v4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    !(ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_unspecified()
        || ip.is_documentation()
        || ip.is_multicast()
        || o[0] == 0
        || (o[0] == 100 && o[1] & 0xc0 == 64)
        || (o[0] == 192 && o[1] == 0 && o[2] == 0)
        || (o[0] == 198 && (o[1] == 18 || o[1] == 19))
        || o[0] >= 240)
}

fn global_v6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return global_v4(v4);
    }
    let s = ip.segments();
    if ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || s[..6].iter().all(|part| *part == 0)
        || s[0] & 0xfe00 == 0xfc00
        || s[0] & 0xffc0 == 0xfe80
        || (s[0] == 0x2001 && s[1] == 0x0db8)
        || (s[0] == 0x0100 && s[1..4].iter().all(|part| *part == 0))
    {
        return false;
    }
    if s[0] == 0x0064 && s[1] == 0xff9b {
        return global_v4(Ipv4Addr::new(
            (s[6] >> 8) as u8,
            s[6] as u8,
            (s[7] >> 8) as u8,
            s[7] as u8,
        ));
    }
    if s[0] == 0x2002 {
        return global_v4(Ipv4Addr::new(
            (s[1] >> 8) as u8,
            s[1] as u8,
            (s[2] >> 8) as u8,
            s[2] as u8,
        ));
    }
    true
}

pub fn is_global(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => global_v4(ip),
        IpAddr::V6(ip) => global_v6(ip),
    }
}

pub fn clean_text(value: &str, max: usize) -> String {
    value
        .chars()
        .filter(|c| !c.is_control() || *c == '\n')
        .take(max)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_are_normalized_and_traversal_rejected() {
        assert_eq!(normalize_path("a//b/./c/").unwrap(), "/a/b/c");
        assert_eq!(normalize_path("").unwrap(), "/");
        assert!(normalize_path("/a/../b").is_err());
        assert!(normalize_path("/a\0b").is_err());
    }

    #[test]
    fn hosts_are_stripped_and_validated() {
        assert_eq!(
            normalize_host("sftp://Example.com:2222/x").unwrap(),
            ("example.com".to_string(), Some(2222))
        );
        assert_eq!(normalize_host("[2001:db8::1]:22").unwrap().1, Some(22));
        assert!(normalize_host("localhost").is_err());
        assert!(normalize_host("a.local").is_err());
        assert!(normalize_host("user@host").is_err());
        assert!(normalize_host("bad host").is_err());
    }

    #[test]
    fn private_addresses_are_not_global() {
        assert!(!is_global("10.0.0.1".parse().unwrap()));
        assert!(!is_global("127.0.0.1".parse().unwrap()));
        assert!(!is_global("::1".parse().unwrap()));
        assert!(!is_global("fd00::1".parse().unwrap()));
        assert!(!is_global("::ffff:192.168.1.1".parse().unwrap()));
        assert!(is_global("8.8.8.8".parse().unwrap()));
    }

    #[test]
    fn fingerprints_are_normalized() {
        assert_eq!(
            normalize_fingerprint("sha256:abcdefghijklmnop").unwrap(),
            Some("SHA256:abcdefghijklmnop".to_string())
        );
        assert!(normalize_fingerprint("nope").is_err());
    }
}
