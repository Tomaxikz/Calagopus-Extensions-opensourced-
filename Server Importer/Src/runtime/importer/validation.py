import ipaddress
import posixpath
import socket

from .constants import (
    AUTH_METHODS,
    CHUNK_SIZES,
    MAX_RETRY_PATHS,
    MAX_SELECTED,
    PROGRESS_MODES,
    PROTOCOLS,
    SYMLINK_MODES,
    VERIFICATION_MODES,
)
from .errors import ImporterError
from .hostkeys import normalize_fingerprint
from .paths import has_control_chars, normalize_path


def is_public_address(address):
    ip = ipaddress.ip_address(address.split("%")[0])
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return ip.is_global


def resolve_addresses(host):
    infos = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    return list(dict.fromkeys(info[4][0] for info in infos))


def assert_host_allowed(host, allow_private, resolver=resolve_addresses):
    try:
        addresses = resolver(host)
    except OSError as exc:
        raise ImporterError(f"Could not resolve host: {exc}")
    if not addresses:
        raise ImporterError("Host did not resolve to any address")
    if not allow_private:
        for address in addresses:
            if not is_public_address(address):
                raise ImporterError("Host resolves to a private or reserved address")
    return addresses


def require_choice(value, choices, name):
    if value not in choices:
        raise ValueError(f"invalid {name}")
    return value


def require_int(value, name, low, high):
    if isinstance(value, bool):
        raise ValueError(f"invalid {name}")
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise ValueError(f"invalid {name}")
    if number < low or number > high:
        raise ValueError(f"{name} out of range")
    return number


def require_text(value, name, limit, multiline=False, required=True):
    if value is None or value == "":
        if required:
            raise ValueError(f"{name} is required")
        return None
    if not isinstance(value, str):
        raise ValueError(f"invalid {name}")
    if len(value) > limit:
        raise ValueError(f"{name} is too long")
    check = value.replace("\n", "").replace("\r", "") if multiline else value
    if "\x00" in value or has_control_chars(check):
        raise ValueError(f"{name} contains control characters")
    return value


def clamp(value, low, high, default):
    try:
        number = int(value)
    except (TypeError, ValueError):
        return default
    return max(low, min(high, number))


def validate_connection(raw):
    protocol = require_choice(raw.get("protocol"), PROTOCOLS, "protocol")
    auth = require_choice(raw.get("auth_method") or "password", AUTH_METHODS, "auth method")
    if protocol == "ftp":
        auth = "password"
    host = require_text(raw.get("host"), "host", 255)
    host_name = require_text(raw.get("host_name") or host, "host name", 255)
    port = require_int(raw.get("port"), "port", 1, 65535)
    username = require_text(raw.get("username"), "username", 255)
    if username.startswith("-"):
        raise ValueError("invalid username")
    password = require_text(raw.get("password"), "password", 4096, required=False)
    ssh_key = require_text(raw.get("ssh_key"), "SSH key", 65536, multiline=True, required=False)
    passphrase = require_text(
        raw.get("ssh_key_passphrase"), "SSH key passphrase", 4096, required=False
    )
    if auth == "ssh_key" and not ssh_key:
        raise ValueError("an SSH key is required")
    fingerprint = raw.get("host_key_fingerprint")
    fingerprint = normalize_fingerprint(fingerprint) if fingerprint and protocol != "ftp" else None
    return {
        "protocol": protocol,
        "auth_method": auth,
        "host": host,
        "host_name": host_name,
        "port": port,
        "username": username,
        "password": password,
        "ssh_key": ssh_key,
        "ssh_key_passphrase": passphrase,
        "fingerprint": fingerprint,
    }


def connection_from_env(env):
    def read(name):
        value = env.get("IMPORTER_" + name)
        return value if value not in (None, "") else None

    return {
        "protocol": read("PROTOCOL"),
        "auth_method": read("AUTH"),
        "host": read("HOST"),
        "host_name": read("HOST_NAME"),
        "port": read("PORT"),
        "username": read("USER"),
        "password": read("PASSWORD"),
        "ssh_key": read("SSH_KEY"),
        "ssh_key_passphrase": read("SSH_KEY_PASSPHRASE"),
        "host_key_fingerprint": read("FINGERPRINT"),
    }


def validate_path_list(value, name, limit):
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > limit:
        raise ValueError(f"invalid {name}")
    return list(dict.fromkeys(normalize_path(item) for item in value))


def prune_nested(paths):
    chosen = set(paths)
    kept = []
    for path in paths:
        parent = posixpath.dirname(path)
        nested = False
        while parent != path:
            if parent in chosen:
                nested = True
                break
            if parent == "/" or not parent:
                break
            parent = posixpath.dirname(parent)
        if not nested:
            kept.append(path)
    return kept


def validate_transfer_settings(raw):
    raw = raw if isinstance(raw, dict) else {}
    chunk = raw.get("sftp_chunk_size")
    return {
        "transfers": clamp(raw.get("transfers"), 1, 32, 16),
        "checkers": clamp(raw.get("checkers"), 1, 64, 16),
        "sftp_concurrency": clamp(raw.get("sftp_concurrency"), 1, 128, 64),
        "sftp_connections": clamp(raw.get("sftp_connections"), 2, 64, 8),
        "sftp_chunk_size": chunk if chunk in CHUNK_SIZES else "32Ki",
        "multi_thread_streams": clamp(raw.get("multi_thread_streams"), 0, 16, 4),
    }


def validate_payload(raw):
    if not isinstance(raw, dict):
        raise ValueError("payload must be an object")
    conn = validate_connection(raw)
    notes = []
    source_path = normalize_path(raw.get("source_path") or "/")
    destination_path = normalize_path(raw.get("destination_path") or "/")
    selected = prune_nested(
        validate_path_list(raw.get("selected_items"), "selected items", MAX_SELECTED)
    )
    retry_paths = validate_path_list(raw.get("retry_paths"), "retry paths", MAX_RETRY_PATHS)
    progress_mode = require_choice(raw.get("progress_mode") or "scan", PROGRESS_MODES, "progress mode")
    symlink_mode = require_choice(raw.get("symlink_mode") or "safe", SYMLINK_MODES, "symlink mode")
    verification = require_choice(
        raw.get("verification") or "size", VERIFICATION_MODES, "verification"
    )
    wipe = bool(raw.get("wipe"))
    if conn["protocol"] == "ftp":
        if symlink_mode != "skip":
            symlink_mode = "skip"
            notes.append("FTP: symlinks are always skipped")
        if verification != "size":
            verification = "size"
            notes.append("FTP: verification is limited to file sizes")
        if wipe:
            wipe = False
            notes.append("FTP: wiping the server directory is disabled")
    if retry_paths and wipe:
        wipe = False
        notes.append("Retry: wiping the server directory is disabled")
    if wipe and destination_path != "/":
        raise ValueError("Wiping requires the destination to be the server root")
    return {
        "conn": conn,
        "source_path": source_path,
        "destination_path": destination_path,
        "selected_items": selected,
        "retry_paths": retry_paths,
        "wipe": wipe,
        "progress_mode": progress_mode,
        "disk_limit_bytes": clamp(raw.get("disk_limit_bytes"), 0, 1 << 62, 0),
        "symlink_mode": symlink_mode,
        "verification": verification,
        "allow_private": bool(raw.get("allow_private_hosts")),
        "transfer": validate_transfer_settings(raw.get("transfer_settings")),
        "notes": notes,
    }
