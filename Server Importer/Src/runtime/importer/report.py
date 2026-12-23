from .console import redact
from .constants import MAX_CHECKSUMS, MAX_ISSUES, MAX_RETRY_PATHS, MAX_STORED_ISSUES


def entry_signature(entry):
    if entry["type"] == "file":
        return (entry["type"], entry["size"], entry["mtime"], None)
    if entry["type"] == "symlink":
        return (entry["type"], None, None, entry["target"])
    return (entry["type"], None, None, None)


def compare_inventory(old_entries, new_entries, detect_additions):
    old_map = {entry["src"]: entry for entry in old_entries}
    new_map = {entry["src"]: entry for entry in new_entries}
    changes = []
    for src, old in old_map.items():
        new = new_map.get(src)
        if new is None:
            changes.append((src, old["type"], "removed from the source during the import"))
        elif entry_signature(new) != entry_signature(old):
            changes.append((src, old["type"], "changed on the source during the import"))
    if detect_additions:
        for src, new in new_map.items():
            if src not in old_map and new["type"] != "directory":
                changes.append((src, new["type"], "added to the source during the import"))
    return changes


def make_issue(path, reason, retryable=False, kind="failed", root_idx=None):
    return {
        "path": path,
        "reason": reason,
        "retryable": bool(retryable),
        "kind": kind,
        "root_idx": root_idx,
    }


def public_issue(issue):
    return {
        "path": str(issue["path"])[:2048],
        "reason": str(issue["reason"])[:500],
        "retryable": bool(issue["retryable"]),
    }


def build_report(
    total_files,
    verified_files,
    issues,
    retry_paths,
    source_changed,
    verification,
    capability_gap,
    dropped=0,
    checksums=None,
    checksum_truncated=False,
):
    unique_retry = list(dict.fromkeys(retry_paths))
    skipped = sum(1 for issue in issues if issue.get("kind") == "skipped")
    failed = len(issues) - skipped + dropped
    truncated = (
        dropped > 0
        or checksum_truncated
        or len(issues) > MAX_ISSUES
        or len(unique_retry) > MAX_RETRY_PATHS
    )
    verified = (
        not capability_gap
        and not source_changed
        and not issues
        and dropped == 0
        and verified_files == total_files
    )
    return {
        "verified": verified,
        "verification": verification,
        "source_changed": bool(source_changed),
        "total_files": total_files,
        "verified_files": verified_files,
        "failed_count": failed,
        "skipped_count": skipped,
        "issues": [public_issue(issue) for issue in issues[:MAX_ISSUES]],
        "retry_paths": unique_retry[:MAX_RETRY_PATHS],
        "truncated": truncated,
        "checksums": list(checksums or []),
    }


def failure_report(message, total_files, verification, source_changed=False):
    issue = make_issue("/", message)
    return build_report(
        max(total_files, 0), 0, [issue], [], source_changed, verification, False
    )


def summarize_outcome(report, capability_gap):
    if report["verified"]:
        return None
    parts = []
    if report["failed_count"]:
        parts.append(f"{report['failed_count']} failed")
    if report["skipped_count"]:
        parts.append(f"{report['skipped_count']} skipped")
    if report["source_changed"]:
        parts.append("source changed during the import")
    if report["verified_files"] != report["total_files"] and not parts:
        parts.append("some files could not be verified")
    if not parts and capability_gap:
        return "Import finished, but FTP transfers cannot be fully verified"
    return "Import finished with issues: " + ", ".join(parts)


class ImportState:
    def __init__(self, verification):
        self.issues = []
        self.dropped = 0
        self.retry_paths = []
        self.source_changed = False
        self.total_files = 0
        self.verified_files = 0
        self.verification = verification
        self.checksums = []
        self.checksum_truncated = False

    def record_checksums(self, entries):
        self.checksums = entries[:MAX_CHECKSUMS]
        for entry in entries[MAX_CHECKSUMS:]:
            self.checksum_truncated = True
            self.add_issue(entry["source"], "checksum list truncated")

    def _store_issue(self, issue):
        if len(self.issues) >= MAX_STORED_ISSUES:
            self.dropped += 1
            return
        self.issues.append(dict(issue, reason=redact(issue["reason"])))

    def add_issue(self, path, reason, *, retryable=False):
        self._store_issue(make_issue(path, reason, retryable))
        if retryable and path:
            self.retry_paths.append(path)

    def extend(self, issues):
        for issue in issues:
            self._store_issue(issue)

    def report(self, capability_gap):
        return build_report(
            self.total_files,
            self.verified_files,
            self.issues,
            self.retry_paths,
            self.source_changed,
            self.verification,
            capability_gap,
            self.dropped,
            self.checksums,
            self.checksum_truncated,
        )
