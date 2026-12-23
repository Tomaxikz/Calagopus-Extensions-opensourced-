import os
import tempfile

from .console import emit_result, redact
from .credentials import Credentials
from .errors import ImporterError
from .formatting import clean_label
from .localfs import remove_tree
from .paths import normalize_path
from .rclone_remote import RcloneRemote
from .scp_remote import ScpRemote
from .validation import (
    assert_host_allowed,
    connection_from_env,
    validate_connection,
    validate_transfer_settings,
)


def build_remote(conn, work, settings, allow_private):
    assert_host_allowed(conn["host"], allow_private)
    creds = Credentials(conn, work)
    creds.prepare()
    if conn["protocol"] == "scp":
        return ScpRemote(creds, work), creds
    return RcloneRemote(creds, settings, work), creds


def run_probe(op, env=None):
    env = env if env is not None else os.environ
    work = tempfile.mkdtemp(prefix="importer-")
    try:
        conn = validate_connection(connection_from_env(env))
        allow_private = env.get("IMPORTER_ALLOW_PRIVATE") == "1"
        remote, creds = build_remote(conn, work, validate_transfer_settings({}), allow_private)
        if op == "test":
            message = remote.probe()
            emit_result({"ok": True, "fingerprint": creds.fingerprint, "message": message})
            return
        path = normalize_path(env.get("IMPORTER_PATH") or "/")
        items = remote.list_dir(path)
        emit_result({"ok": True, "path": path, "items": items})
    except (ImporterError, ValueError, OSError) as exc:
        emit_result({"ok": False, "error": redact(clean_label(str(exc), 500)) or "Unknown error"})
    finally:
        remove_tree(work)
