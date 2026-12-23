use serde::Serialize;
use utoipa::ToSchema;

#[derive(Debug, Default, Clone, PartialEq, Serialize, ToSchema)]
pub struct StatusEntry {
    pub path: String,
    pub original_path: Option<String>,
    pub code: String,
    pub index: String,
    pub worktree: String,
    pub conflicted: bool,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize, ToSchema)]
pub struct StatusSummary {
    pub branch: Option<String>,
    pub detached: bool,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub entries: Vec<StatusEntry>,
}

fn state_char(value: char) -> String {
    if value == '.' {
        String::new()
    } else {
        value.to_string()
    }
}

fn display_code(index: char, worktree: char) -> String {
    let pick = if worktree != '.' { worktree } else { index };
    match pick {
        'M' | 'A' | 'D' | 'R' | 'C' | 'T' => pick.to_string(),
        _ => "M".into(),
    }
}

fn split_fields(record: &str, count: usize) -> Option<(Vec<&str>, &str)> {
    let mut fields = Vec::with_capacity(count);
    let mut rest = record;
    for _ in 0..count {
        let (head, tail) = rest.split_once(' ')?;
        fields.push(head);
        rest = tail;
    }
    Some((fields, rest))
}

pub fn parse_status(raw: &[u8]) -> StatusSummary {
    let text = String::from_utf8_lossy(raw);
    let mut summary = StatusSummary::default();
    let mut records = text.split('\0');
    while let Some(record) = records.next() {
        if record.is_empty() {
            continue;
        }
        if let Some(header) = record.strip_prefix("# ") {
            if let Some(value) = header.strip_prefix("branch.head ") {
                if value == "(detached)" {
                    summary.detached = true;
                } else {
                    summary.branch = Some(value.to_string());
                }
            } else if let Some(value) = header.strip_prefix("branch.upstream ") {
                summary.upstream = Some(value.to_string());
            } else if let Some(value) = header.strip_prefix("branch.ab ") {
                let mut parts = value.split_whitespace();
                summary.ahead = parts
                    .next()
                    .and_then(|v| v.trim_start_matches('+').parse().ok())
                    .unwrap_or(0);
                summary.behind = parts
                    .next()
                    .and_then(|v| v.trim_start_matches('-').parse().ok())
                    .unwrap_or(0);
            }
            continue;
        }
        let kind = record.as_bytes()[0];
        match kind {
            b'1' => {
                if let Some((fields, path)) = split_fields(record, 8) {
                    let mut xy = fields[1].chars();
                    let (x, y) = (xy.next().unwrap_or('.'), xy.next().unwrap_or('.'));
                    summary.entries.push(StatusEntry {
                        path: path.to_string(),
                        original_path: None,
                        code: display_code(x, y),
                        index: state_char(x),
                        worktree: state_char(y),
                        conflicted: false,
                    });
                }
            }
            b'2' => {
                if let Some((fields, path)) = split_fields(record, 9) {
                    let mut xy = fields[1].chars();
                    let (x, y) = (xy.next().unwrap_or('.'), xy.next().unwrap_or('.'));
                    let original = records.next().unwrap_or("").to_string();
                    summary.entries.push(StatusEntry {
                        path: path.to_string(),
                        original_path: Some(original).filter(|value| !value.is_empty()),
                        code: display_code(x, y),
                        index: state_char(x),
                        worktree: state_char(y),
                        conflicted: false,
                    });
                }
            }
            b'u' => {
                if let Some((fields, path)) = split_fields(record, 10) {
                    let mut xy = fields[1].chars();
                    let (x, y) = (xy.next().unwrap_or('U'), xy.next().unwrap_or('U'));
                    summary.entries.push(StatusEntry {
                        path: path.to_string(),
                        original_path: None,
                        code: "U".into(),
                        index: x.to_string(),
                        worktree: y.to_string(),
                        conflicted: true,
                    });
                }
            }
            b'?' => {
                if let Some(path) = record.strip_prefix("? ") {
                    summary.entries.push(StatusEntry {
                        path: path.to_string(),
                        original_path: None,
                        code: "?".into(),
                        index: String::new(),
                        worktree: "?".into(),
                        conflicted: false,
                    });
                }
            }
            _ => {}
        }
    }
    summary.entries.sort_by(|a, b| a.path.cmp(&b.path));
    summary
}

#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct BranchInfo {
    pub name: String,
    pub current: bool,
    pub remote: bool,
    pub upstream: Option<String>,
    pub commit: String,
}

pub fn parse_branches(raw: &str) -> Vec<BranchInfo> {
    let mut branches: Vec<BranchInfo> = raw
        .lines()
        .filter_map(|line| {
            let mut parts = line.split('\t');
            let head = parts.next()?;
            let name = parts.next()?;
            let upstream = parts.next()?;
            let commit = parts.next()?;
            let full = parts.next()?;
            if name.is_empty() || full.ends_with("/HEAD") {
                return None;
            }
            Some(BranchInfo {
                name: name.to_string(),
                current: head == "*",
                remote: full.starts_with("refs/remotes/"),
                upstream: Some(upstream.to_string()).filter(|value| !value.is_empty()),
                commit: commit.to_string(),
            })
        })
        .collect();
    branches.sort_by(|a, b| {
        (a.remote, !a.current, a.name.to_lowercase()).cmp(&(
            b.remote,
            !b.current,
            b.name.to_lowercase(),
        ))
    });
    branches
}

#[derive(Debug, Clone, PartialEq, Serialize, ToSchema)]
pub struct LastCommit {
    pub hash: String,
    pub author: String,
    pub timestamp: i64,
    pub subject: String,
}

pub fn parse_last(raw: &str) -> Option<LastCommit> {
    let mut parts = raw.trim_end_matches('\n').splitn(4, '\t');
    let hash = parts.next()?.to_string();
    let author = parts.next()?.to_string();
    let timestamp = parts.next()?.parse().ok()?;
    let subject = parts.next().unwrap_or("").to_string();
    if hash.is_empty() {
        return None;
    }
    Some(LastCommit {
        hash,
        author,
        timestamp,
        subject,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Vec<u8> {
        let records = [
            "# branch.oid 1234567890abcdef",
            "# branch.head main",
            "# branch.upstream origin/main",
            "# branch.ab +2 -1",
            "1 .M N... 100644 100644 100644 aaa bbb src/lib.rs",
            "1 A. N... 000000 100644 100644 000 ccc new file.txt",
            "1 .D N... 100644 100644 000000 ddd eee gone.txt",
            "2 R. N... 100644 100644 100644 fff ggg R100 renamed.txt",
            "old name.txt",
            "u UU N... 100644 100644 100644 100644 h1 h2 h3 conflict.txt",
            "? untracked/",
            "! ignored.log",
        ];
        let mut raw = Vec::new();
        for record in records {
            raw.extend_from_slice(record.as_bytes());
            raw.push(0);
        }
        raw
    }

    #[test]
    fn parses_branch_headers() {
        let summary = parse_status(&sample());
        assert_eq!(summary.branch.as_deref(), Some("main"));
        assert_eq!(summary.upstream.as_deref(), Some("origin/main"));
        assert_eq!((summary.ahead, summary.behind), (2, 1));
        assert!(!summary.detached);
    }

    #[test]
    fn parses_every_entry_kind() {
        let summary = parse_status(&sample());
        let codes: Vec<(&str, &str)> = summary
            .entries
            .iter()
            .map(|entry| (entry.path.as_str(), entry.code.as_str()))
            .collect();
        assert_eq!(
            codes,
            vec![
                ("conflict.txt", "U"),
                ("gone.txt", "D"),
                ("new file.txt", "A"),
                ("renamed.txt", "R"),
                ("src/lib.rs", "M"),
                ("untracked/", "?"),
            ]
        );
        let renamed = summary
            .entries
            .iter()
            .find(|entry| entry.code == "R")
            .unwrap();
        assert_eq!(renamed.original_path.as_deref(), Some("old name.txt"));
        assert!(
            summary
                .entries
                .iter()
                .find(|entry| entry.code == "U")
                .unwrap()
                .conflicted
        );
    }

    #[test]
    fn detached_head_has_no_branch() {
        let summary = parse_status(b"# branch.oid abc\0# branch.head (detached)\0");
        assert!(summary.detached);
        assert!(summary.branch.is_none());
        assert!(summary.entries.is_empty());
    }

    #[test]
    fn empty_output_is_an_empty_summary() {
        assert_eq!(parse_status(b""), StatusSummary::default());
    }

    #[test]
    fn parses_branch_list() {
        let raw = "*\tmain\torigin/main\tabc1234\trefs/heads/main\n \tdev\t\tdef5678\trefs/heads/dev\n \torigin/main\t\tabc1234\trefs/remotes/origin/main\n \torigin/HEAD\t\tabc1234\trefs/remotes/origin/HEAD\n";
        let branches = parse_branches(raw);
        assert_eq!(branches.len(), 3);
        assert_eq!(branches[0].name, "main");
        assert!(branches[0].current);
        assert_eq!(branches[0].upstream.as_deref(), Some("origin/main"));
        assert_eq!(branches[1].name, "dev");
        assert!(branches[2].remote);
    }

    #[test]
    fn parses_last_commit() {
        let commit = parse_last("abc1234\tJane\t1700000000\tFix: a\tb\n").unwrap();
        assert_eq!(commit.subject, "Fix: a\tb");
        assert_eq!(commit.timestamp, 1_700_000_000);
        assert!(parse_last("").is_none());
    }
}
