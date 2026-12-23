import json
import os
import re
import subprocess
import threading

from .console import redact
from .errors import ImporterError
from .formatting import clean_label


ACTIVE_PROCS = set()
PROCS_LOCK = threading.Lock()


def track_process(proc):
    with PROCS_LOCK:
        ACTIVE_PROCS.add(proc)


def untrack_process(proc):
    with PROCS_LOCK:
        ACTIVE_PROCS.discard(proc)


def terminate_active_processes():
    with PROCS_LOCK:
        procs = list(ACTIVE_PROCS)
    for proc in procs:
        try:
            proc.terminate()
        except OSError:
            pass


def run_tool(args, env=None, input_data=None, timeout=None, binary=False):
    proc = subprocess.Popen(
        args,
        env=env,
        stdin=subprocess.PIPE if input_data is not None else subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    track_process(proc)
    try:
        out, err = proc.communicate(input=input_data, timeout=timeout)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.communicate()
        raise ImporterError(f"{os.path.basename(args[0])} timed out")
    finally:
        untrack_process(proc)
    if binary:
        return proc.returncode, out, err.decode("utf-8", "replace")
    return proc.returncode, out.decode("utf-8", "replace"), err.decode("utf-8", "replace")


def summarize_error(text, fallback="command failed"):
    lines = [line.strip() for line in str(text).splitlines() if line.strip()]
    if not lines:
        return fallback
    priority = [
        line
        for line in lines
        if re.search(r"error|failed|denied|refused|timed out|unable|cannot|no such|not found", line, re.I)
    ]
    chosen = (priority or lines)[-1]
    try:
        data = json.loads(chosen)
        if isinstance(data, dict) and data.get("msg"):
            chosen = str(data["msg"])
    except ValueError:
        pass
    return redact(clean_label(friendly_error(chosen), 300))


FAST_FAIL = ["--low-level-retries", "1", "--retries", "1", "--contimeout", "10s", "--timeout", "30s"]


FRIENDLY_ERRORS = [
    (r"unable to authenticate|authentication failed|login incorrect|530 ", "Authentication failed: check the username, password or SSH key"),
    (r"connection refused", "Connection refused: nothing is listening on that host and port"),
    (r"i/o timeout|timed out|deadline exceeded", "Connection timed out: the host did not answer from this node"),
    (r"no route to host|network is unreachable", "The host is unreachable from this node"),
    (r"no such host|name resolution|lookup .* on", "The host name could not be resolved"),
    (r"host key mismatch|knownhosts: key mismatch|key is unknown", "The host key does not match the pinned fingerprint"),
    (r"permission denied", "Permission denied on the remote host"),
    (r"directory not found|no such file|not found", "The remote path does not exist"),
]


def friendly_error(text):
    for pattern, message in FRIENDLY_ERRORS:
        if re.search(pattern, text, re.I):
            return message
    return re.sub(r"^\d{4}/\d{2}/\d{2} \d{2}:\d{2}:\d{2} (CRITICAL|ERROR|NOTICE): ", "", text)


def write_private_file(path, content):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", newline="\n") as handle:
        handle.write(content)
