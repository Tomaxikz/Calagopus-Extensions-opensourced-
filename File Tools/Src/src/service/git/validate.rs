use std::net::{Ipv4Addr, Ipv6Addr};

pub const MAX_PATH: usize = 1024;
pub const MAX_URL: usize = 2048;
pub const MAX_MESSAGE: usize = 10_000;

fn has_control(value: &str) -> bool {
    value.chars().any(|c| c.is_control())
}

pub fn relative_path(path: &str, allow_empty: bool) -> Result<String, String> {
    if path.len() > MAX_PATH || path.contains('\0') || has_control(path) || path.contains('\\') {
        return Err("The path is not valid".into());
    }
    let mut parts: Vec<&str> = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." => return Err("The path may not contain '..'".into()),
            part if part.eq_ignore_ascii_case(".git") => {
                return Err("The path may not point into the .git folder".into());
            }
            part => parts.push(part),
        }
    }
    if parts.is_empty() && !allow_empty {
        return Err("A path is required".into());
    }
    Ok(parts.join("/"))
}

fn ipv4_blocked(ip: Ipv4Addr) -> bool {
    let [a, b, ..] = ip.octets();
    ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_broadcast()
        || ip.is_multicast()
        || a == 0
        || (a == 100 && (64..128).contains(&b))
        || (a == 192 && b == 0)
        || (a == 198 && (18..20).contains(&b))
        || a >= 240
}

fn ipv6_blocked(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return ipv4_blocked(v4);
    }
    let first = ip.segments()[0];
    ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || (first & 0xfe00) == 0xfc00
        || (first & 0xffc0) == 0xfe80
}

fn host_blocked(host: &url::Host<&str>) -> bool {
    match host {
        url::Host::Ipv4(ip) => ipv4_blocked(*ip),
        url::Host::Ipv6(ip) => ipv6_blocked(*ip),
        url::Host::Domain(domain) => {
            let domain = domain.trim_end_matches('.').to_ascii_lowercase();
            domain == "localhost"
                || !domain.contains('.')
                || [
                    ".localhost",
                    ".local",
                    ".internal",
                    ".lan",
                    ".home",
                    ".corp",
                ]
                .iter()
                .any(|suffix| domain.ends_with(suffix))
        }
    }
}

pub fn remote_url(input: &str) -> Result<url::Url, String> {
    let input = input.trim();
    if input.is_empty() || input.len() > MAX_URL {
        return Err("Enter a repository URL".into());
    }
    if input
        .chars()
        .any(|c| c.is_control() || c.is_whitespace() || c == '\\')
    {
        return Err("The repository URL contains invalid characters".into());
    }
    let url = url::Url::parse(input).map_err(|_| "The repository URL is not valid".to_string())?;
    if url.scheme() != "https" {
        return Err("Only https repository URLs are supported".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("Do not put credentials in the repository URL".into());
    }
    if url.query().is_some() || url.fragment().is_some() {
        return Err("The repository URL may not contain a query or fragment".into());
    }
    let host = url
        .host()
        .ok_or_else(|| "The repository URL has no host".to_string())?;
    if host_blocked(&host) {
        return Err("That host is not allowed".into());
    }
    let path = url.path();
    if path.len() < 3 || path.split('/').any(|part| part == "..") {
        return Err("The repository URL has no repository path".into());
    }
    Ok(url)
}

pub fn token_host(url: &url::Url) -> Option<&'static str> {
    match url.host_str().map(str::to_ascii_lowercase).as_deref() {
        Some("github.com") | Some("www.github.com") => Some("github.com"),
        _ => None,
    }
}

pub fn branch_name(name: &str) -> Result<String, String> {
    let name = name.trim();
    let invalid = name.is_empty()
        || name.len() > 255
        || name.starts_with('-')
        || name.starts_with('/')
        || name.ends_with('/')
        || name.ends_with('.')
        || name.ends_with(".lock")
        || name == "@"
        || name.contains("..")
        || name.contains("@{")
        || name.contains("//")
        || name
            .split('/')
            .any(|part| part.starts_with('.') || part.ends_with(".lock"))
        || name
            .chars()
            .any(|c| c.is_control() || c.is_whitespace() || "~^:?*[\\".contains(c));
    if invalid {
        return Err("The branch name is not valid".into());
    }
    Ok(name.to_string())
}

pub fn commit_message(message: &str) -> Result<String, String> {
    let message = message.trim();
    if message.is_empty() {
        return Err("Enter a commit message".into());
    }
    if message.len() > MAX_MESSAGE || message.contains('\0') {
        return Err("The commit message is too long".into());
    }
    Ok(message.replace("\r\n", "\n"))
}

pub fn identity_part(value: &str, fallback: &str) -> String {
    let cleaned: String = value
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '<' | '>'))
        .collect();
    let cleaned = cleaned.trim();
    if cleaned.is_empty() {
        fallback.to_string()
    } else {
        cleaned.chars().take(128).collect()
    }
}

pub fn scrub(text: &str, secrets: &[&str]) -> String {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let mut out = text.to_string();
    for secret in secrets.iter().filter(|secret| secret.len() >= 4) {
        let needles = [
            STANDARD.encode(format!("x-access-token:{secret}")),
            STANDARD.encode(secret),
            (*secret).to_string(),
        ];
        for needle in &needles {
            out = out.replace(needle, "***");
        }
    }
    strip_userinfo(&out)
}

pub fn strip_userinfo(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(index) = rest.find("https://") {
        let (head, tail) = rest.split_at(index + "https://".len());
        out.push_str(head);
        let authority_end = tail
            .find(|c: char| c == '/' || c.is_whitespace())
            .unwrap_or(tail.len());
        match tail[..authority_end].rfind('@') {
            Some(at) => rest = &tail[at + 1..],
            None => rest = tail,
        }
    }
    out.push_str(rest);
    out
}

pub fn clean_text(text: &str, max: usize) -> String {
    let cleaned: String = text
        .chars()
        .filter(|c| !c.is_control() || matches!(c, '\n' | '\t'))
        .collect();
    let cleaned = cleaned.trim();
    if cleaned.chars().count() > max {
        let tail: String = cleaned
            .chars()
            .rev()
            .take(max)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        format!("...{tail}")
    } else {
        cleaned.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_are_normalized_and_confined() {
        assert_eq!(
            relative_path("/plugins//foo/./bar/", false).unwrap(),
            "plugins/foo/bar"
        );
        assert_eq!(relative_path("/", true).unwrap(), "");
        assert!(relative_path("/", false).is_err());
        assert!(relative_path("a/../b", true).is_err());
        assert!(relative_path("../etc", true).is_err());
        assert!(relative_path("a/.git/hooks", true).is_err());
        assert!(relative_path("a/.GIT", true).is_err());
        assert!(relative_path("a\\b", true).is_err());
        assert!(relative_path("a\nb", true).is_err());
        assert!(relative_path(&"a/".repeat(600), true).is_err());
        assert_eq!(relative_path("a/.gitignore", true).unwrap(), "a/.gitignore");
    }

    #[test]
    fn remote_urls_must_be_plain_https() {
        assert!(remote_url("https://github.com/octo/repo.git").is_ok());
        assert!(remote_url("https://gitlab.example.com/group/sub/repo").is_ok());
        for bad in [
            "http://github.com/octo/repo",
            "git://github.com/octo/repo",
            "ssh://git@github.com/octo/repo",
            "file:///etc/passwd",
            "ext::sh -c id",
            "git@github.com:octo/repo.git",
            "https://user:pw@github.com/octo/repo",
            "https://user@github.com/octo/repo",
            "https://localhost/octo/repo",
            "https://127.0.0.1/octo/repo",
            "https://10.0.0.5/octo/repo",
            "https://169.254.169.254/latest",
            "https://[::1]/octo/repo",
            "https://intranet/octo/repo",
            "https://github.com",
            "https://github.com/octo/repo?x=1",
            "https://github.com/octo/repo name",
            "-https://github.com/octo/repo",
            "",
        ] {
            assert!(remote_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn tokens_go_only_to_github() {
        let github = remote_url("https://GitHub.com/octo/repo").unwrap();
        assert_eq!(token_host(&github), Some("github.com"));
        let other = remote_url("https://github.com.evil.example/octo/repo").unwrap();
        assert_eq!(token_host(&other), None);
        let gitlab = remote_url("https://gitlab.com/octo/repo").unwrap();
        assert_eq!(token_host(&gitlab), None);
    }

    #[test]
    fn branch_names_follow_ref_rules() {
        for ok in ["main", "feature/new-thing", "release-1.2", "user/fix_3"] {
            assert!(branch_name(ok).is_ok(), "{ok}");
        }
        for bad in [
            "",
            "-x",
            "a..b",
            "a b",
            "a~1",
            "a^",
            "a:b",
            "a?b",
            "a*b",
            "a[b",
            "a\\b",
            "a@{b",
            "@",
            "a/",
            "/a",
            "a//b",
            "a.lock",
            ".hidden",
            "a/.b",
            "a.",
            "--upload-pack=x",
        ] {
            assert!(branch_name(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn scrub_removes_tokens_and_userinfo() {
        use base64::{Engine, engine::general_purpose::STANDARD};
        let token = concat!("ghp_", "000000000000000000000000000000000000");
        let basic = STANDARD.encode(format!("x-access-token:{token}"));
        let text = format!(
            "fatal: auth failed for https://oauth:{token}@github.com/o/r\nAuthorization: Basic {basic}\nplain {token}"
        );
        let cleaned = scrub(&text, &[token]);
        assert!(!cleaned.contains(token));
        assert!(!cleaned.contains(&basic));
        assert!(cleaned.contains("https://github.com/o/r"));
        assert_eq!(scrub("nothing here", &[token]), "nothing here");
        assert_eq!(
            strip_userinfo("see https://a:b@host/x and https://h/y"),
            "see https://host/x and https://h/y"
        );
    }

    #[test]
    fn messages_and_identities_are_cleaned() {
        assert_eq!(commit_message("  hi\r\nthere  ").unwrap(), "hi\nthere");
        assert!(commit_message("   ").is_err());
        assert!(commit_message("a\0b").is_err());
        assert_eq!(identity_part("  Jane <Doe>\n", "x"), "Jane Doe");
        assert_eq!(identity_part("<>", "fallback"), "fallback");
    }

    #[test]
    fn clean_text_keeps_the_tail() {
        assert_eq!(clean_text("abc", 10), "abc");
        assert_eq!(clean_text("0123456789", 4), "...6789");
    }
}
