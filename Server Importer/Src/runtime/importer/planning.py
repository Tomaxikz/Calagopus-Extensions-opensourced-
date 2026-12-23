import posixpath

from .constants import MAX_LINK_ROOTS, STAGE_PREFIX
from .errors import ImporterError
from .paths import (
    contains_path,
    join_rel,
    locate_destination,
    relative_to_root,
    resolve_link_target,
)
from .report import make_issue


def root_prefix(root, selected, root_type, source_path=None):
    if root_type == "directory" and not selected:
        return ""
    if selected and source_path and root != source_path:
        if contains_path(source_path, root):
            return relative_to_root(source_path, root)
    return posixpath.basename(root.rstrip("/"))


def build_roots(source_path, selected_items):
    if selected_items:
        return [(item, True) for item in selected_items]
    return [(source_path, False)]


def plan_destinations(infos, destination_path, source_path=None):
    dest = destination_path.strip("/")
    items = []
    issues = []
    used = {}
    bases = {}
    root_map = []
    for idx, info in enumerate(infos):
        prefix = root_prefix(info["root"], info["selected"], info["root_entry"]["type"], source_path)
        base = info["base"] if "base" in info else join_rel(dest, prefix)
        if base in bases:
            raise ImporterError(
                f"Selected items collide at the destination: {bases[base]} and {info['root']}"
            )
        bases[base] = info["root"]
        root_map.append((info["root"], base))
        for entry in [info["root_entry"]] + list(info["entries"]):
            dst = join_rel(base, entry["rel"])
            if not dst or entry.get("replaced"):
                continue
            if entry["type"] == "other":
                issues.append(
                    make_issue(entry["src"], "Sockets, pipes and devices are not copied", False, "ignored", idx)
                )
                continue
            if dst.split("/")[0].startswith(STAGE_PREFIX):
                issues.append(
                    make_issue(entry["src"], "Reserved destination name", False, "skipped", idx)
                )
                continue
            if "\n" in entry["src"] or "\r" in entry["src"]:
                issues.append(
                    make_issue(entry["src"], "File names with line breaks are not supported", False, "skipped", idx)
                )
                continue
            prior = used.get(dst)
            if prior is not None:
                if prior["type"] == "directory" and entry["type"] == "directory":
                    continue
                issues.append(
                    make_issue(
                        entry["src"],
                        f"Destination collides with {prior['src']}",
                        False,
                        "skipped",
                        idx,
                    )
                )
                continue
            item = dict(entry)
            item["dst"] = dst
            item["root_idx"] = idx
            item["link"] = None
            used[dst] = item
            items.append(item)
    return items, issues, root_map


def expand_external_links(remote, infos, destination_path, source_path, state, progress):
    reasons = {}
    seen = set()
    first = len(infos)
    _, _, root_map = plan_destinations(infos, destination_path, source_path)
    cursor = 0
    while cursor < len(infos):
        entries = infos[cursor]["entries"]
        cursor += 1
        for entry in entries:
            src = entry["src"]
            if entry["type"] != "symlink" or src in seen:
                continue
            seen.add(src)
            progress.check_abort()
            if entry["target"]:
                lexical = resolve_link_target(src, entry["target"])
                if locate_destination(lexical, root_map) is not None:
                    continue
            real = remote.resolve(src)
            if not real:
                reasons[src] = "Symlink is broken or its target cannot be read"
                continue
            if locate_destination(real, root_map) is not None:
                entry["resolved"] = real
                continue
            if any(contains_path(real, root) for root, _ in root_map):
                reasons[src] = "Symlink points to a folder that contains the import"
                continue
            base = locate_destination(src, root_map)
            if not base:
                continue
            if len(infos) - first >= MAX_LINK_ROOTS:
                reasons[src] = "Too many external symlinks to copy"
                continue
            progress.update(current_file=real)
            target = remote.stat(real)
            if target is None or target["type"] not in ("file", "directory"):
                reasons[src] = "Symlink target is not a file or folder"
                continue
            found = []
            if target["type"] == "directory":
                found, scan_issues = remote.walk(real, progress)
                for path, reason in scan_issues:
                    state.add_issue(path, reason)
            entry["replaced"] = True
            infos.append({"root": real, "selected": True, "root_entry": target, "entries": found, "base": base})
            root_map.append((real, base))
    return reasons


def apply_symlink_policy(items, mode, root_map, reasons=None):
    reasons = reasons or {}
    issues = []
    links = [item for item in items if item["type"] == "symlink"]
    others = [item for item in items if item["type"] != "symlink"]
    if mode == "skip":
        for link in links:
            issues.append(
                make_issue(link["src"], "Symlink skipped by policy", False, "skipped", link["root_idx"])
            )
        return others, issues
    pending = {}
    for link in links:
        if link.get("resolved"):
            resolved = link["resolved"]
        elif link["target"]:
            resolved = resolve_link_target(link["src"], link["target"])
        else:
            resolved = None
        target_dst = locate_destination(resolved, root_map) if resolved else None
        if not target_dst:
            fallback = "Symlink target is outside the imported files"
            if not resolved:
                fallback = "The source server does not say where this symlink points"
            issues.append(
                make_issue(link["src"], reasons.get(link["src"], fallback), False, "skipped", link["root_idx"])
            )
            continue
        pending[link["dst"]] = (link, target_dst)
    present = {item["dst"] for item in others}
    changed = True
    while changed:
        changed = False
        for dst in list(pending):
            link, target_dst = pending[dst]
            if target_dst not in present and target_dst not in pending:
                issues.append(
                    make_issue(
                        link["src"],
                        "Symlink target is not part of the import",
                        False,
                        "skipped",
                        link["root_idx"],
                    )
                )
                del pending[dst]
                changed = True
    kept_links = []
    for dst, (link, target_dst) in pending.items():
        link["link"] = posixpath.relpath("/" + target_dst, posixpath.dirname("/" + dst))
        kept_links.append(link)
    return others + kept_links, issues


def filter_retry(items, retry_paths, state):
    wanted = set(retry_paths)
    kept = [item for item in items if item["src"] in wanted]
    found = {item["src"] for item in kept}
    for path in retry_paths:
        if path not in found:
            state.add_issue(path, "The retry path is missing or cannot be imported", retryable=True)

    ancestors = set()
    for item in kept:
        parent = posixpath.dirname(item["dst"])
        while parent:
            ancestors.add(parent)
            parent = posixpath.dirname(parent)
    directories = [
        item for item in items
        if item["type"] == "directory" and item["dst"] in ancestors and item["src"] not in wanted
    ]
    return directories + kept


def build_units(infos, items, retry_mode, issue_roots, root_map):
    by_root = {}
    for item in items:
        if item["type"] == "file":
            by_root.setdefault(item["root_idx"], []).append(item)
    units = []
    for idx in sorted(by_root):
        info = infos[idx]
        files = by_root[idx]
        if info["root_entry"]["type"] == "directory":
            units.append(
                {
                    "root_idx": idx,
                    "base": info["root"],
                    "local": root_map[idx][1],
                    "wholesale": not retry_mode and idx not in issue_roots,
                    "files": [(item["rel"], item) for item in files],
                }
            )
        else:
            item = files[0]
            name = posixpath.basename(info["root"])
            units.append(
                {
                    "root_idx": idx,
                    "base": posixpath.dirname(info["root"]) or "/",
                    "local": posixpath.dirname(item["dst"]),
                    "wholesale": False,
                    "rename": posixpath.basename(item["dst"]) != name,
                    "files": [(name, item)],
                }
            )
    return units
