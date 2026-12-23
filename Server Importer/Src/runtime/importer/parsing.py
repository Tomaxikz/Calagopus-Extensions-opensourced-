import json
import re
from datetime import datetime, timezone

from .constants import FIND_ERROR_RE
from .paths import join_abs, relative_to_root, safe_rel


def parse_rclone_time(value):
    if not value or not isinstance(value, str):
        return None
    text = value.strip()
    match = re.match(r"^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})?$", text)
    if not match:
        return None
    base, _, zone = match.groups()
    zone = "+00:00" if zone in (None, "Z") else zone
    try:
        parsed = datetime.fromisoformat(base + zone)
    except ValueError:
        return None
    return int(parsed.astimezone(timezone.utc).timestamp())


def parse_rclone_log(line):
    line = line.strip()
    if not line.startswith("{"):
        return None, None
    try:
        data = json.loads(line)
    except ValueError:
        return None, None
    if not isinstance(data, dict):
        return None, None

    stats = data.get("stats")
    if not isinstance(stats, dict):
        if data.get("level") in ("error", "critical"):
            return None, (data.get("object"), str(data.get("msg") or ""))
        return None, None

    transferring = stats.get("transferring")
    current = None
    if isinstance(transferring, list) and transferring and isinstance(transferring[0], dict):
        current = transferring[0].get("name")
    return (int(stats.get("bytes") or 0), int(stats.get("transfers") or 0), current), None


def parse_find_output(data, root):
    fields = data.split(b"\0")
    entries = []
    bad_names = []
    usable = len(fields) - (len(fields) % 6)
    for index in range(0, usable, 6):
        kind, size, mtime, mode, raw_path, raw_target = fields[index:index + 6]
        try:
            path = raw_path.decode("utf-8")
            target = raw_target.decode("utf-8")
        except UnicodeDecodeError:
            bad_names.append(raw_path.decode("utf-8", "replace"))
            continue
        try:
            rel = relative_to_root(root, path)
            if rel:
                safe_rel(rel)
        except ValueError:
            bad_names.append(path)
            continue
        kind = kind.decode("ascii", "replace")
        entry_type = {"f": "file", "d": "directory", "l": "symlink"}.get(kind, "other")
        try:
            entry_size = int(size or 0)
            entry_mtime = int(float(mtime)) if mtime else None
            entry_mode = int(mode, 8) if mode else None
        except ValueError:
            bad_names.append(path)
            continue
        entry = {
            "src": path,
            "rel": rel,
            "type": entry_type,
            "size": entry_size if entry_type == "file" else 0,
            "mtime": entry_mtime,
            "target": target if entry_type == "symlink" else None,
            "mode": entry_mode,
        }
        entries.append(entry)
    return entries, bad_names


def parse_find_errors(stderr):
    errors = []
    for line in stderr.splitlines():
        line = line.strip()
        if not line:
            continue
        match = FIND_ERROR_RE.match(line)
        if match:
            errors.append((match.group(1), match.group(2)))
        else:
            errors.append((None, line))
    return errors


def parse_hashsum_output(out, base, length):
    result = {}
    for line in out.splitlines():
        if len(line) > length + 2 and line[length:length + 2] == "  ":
            digest = line[:length].lower()
            if re.fullmatch(r"[0-9a-f]+", digest):
                result[join_abs(base, line[length + 2:])] = digest
    return result


def sort_browse_items(items):
    return sorted(items, key=lambda item: (item["type"] != "directory", item["name"].lower(), item["name"]))
