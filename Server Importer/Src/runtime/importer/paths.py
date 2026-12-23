import posixpath

from .constants import MAX_PATH


def has_control_chars(value):
    return any(ord(char) < 32 or ord(char) == 127 for char in value)


def normalize_path(value):
    if not isinstance(value, str):
        raise ValueError("path must be a string")
    if "\x00" in value or has_control_chars(value):
        raise ValueError("path contains control characters")
    if len(value) > MAX_PATH:
        raise ValueError("path is too long")
    parts = []
    for part in value.split("/"):
        if part in ("", "."):
            continue
        if part == "..":
            raise ValueError("path must not contain '..'")
        parts.append(part)
    return "/" + "/".join(parts)


def safe_rel(value):
    if not isinstance(value, str) or not value or "\x00" in value:
        raise ValueError("invalid relative path")
    parts = value.split("/")
    for part in parts:
        if part in ("", ".", ".."):
            raise ValueError("invalid relative path")
    return "/".join(parts)


def join_rel(*parts):
    pieces = [part.strip("/") for part in parts if part and part.strip("/")]
    return "/".join(pieces)


def join_abs(base, rel):
    if not rel:
        return base
    if base == "/":
        return "/" + rel
    return base + "/" + rel


def relative_to_root(root, path):
    if path == root:
        return ""
    if root == "/":
        return path[1:]
    return path[len(root) + 1:]


def resolve_link_target(src, target):
    joined = target if target.startswith("/") else posixpath.join(posixpath.dirname(src), target)
    resolved = posixpath.normpath(joined)
    if resolved.startswith("//"):
        resolved = "/" + resolved.lstrip("/")
    return resolved


def locate_destination(path, root_map):
    best = None
    for root, base in root_map:
        if contains_path(root, path) and (best is None or len(root) > len(best[0])):
            best = (root, base)
    if best is None:
        return None
    root, base = best
    return join_rel(base, relative_to_root(root, path))


def contains_path(parent, child):
    return parent == child or parent == "/" or child.startswith(parent.rstrip("/") + "/")
