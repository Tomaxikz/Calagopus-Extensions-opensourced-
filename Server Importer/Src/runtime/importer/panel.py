import json
import os
import threading
import time
import urllib.error
import urllib.request

from .console import DIM, redact, say_detail, YELLOW
from .constants import (
    API_PREFIX,
    CONSOLE_INTERVAL,
    HEARTBEAT_CHECK,
    HEARTBEAT_INTERVAL,
    PROGRESS_INTERVAL,
    STALL_NOTICE,
)
from .errors import JobAborted, PanelError
from .formatting import format_bytes, format_duration, format_progress_line, format_transfer_line
from .process import terminate_active_processes


class PanelClient:
    def __init__(self, base, job, token):
        self.base = base.rstrip("/")
        self.job = job
        self.token = token

    def request(self, method, suffix, body=None, attempts=3):
        url = f"{self.base}{API_PREFIX}{self.job}{suffix}"
        data = None if body is None else json.dumps(body, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        last = None
        for attempt in range(attempts):
            request = urllib.request.Request(
                url,
                data=data,
                method=method,
                headers={
                    "Authorization": "Bearer " + self.token,
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                    "User-Agent": "server-importer-runtime",
                },
            )
            try:
                with urllib.request.urlopen(request, timeout=30) as response:
                    raw = response.read()
                return json.loads(raw) if raw else {}
            except urllib.error.HTTPError as exc:
                detail = exc.read().decode("utf-8", "replace")[:300]
                last = PanelError(exc.code, f"panel responded with HTTP {exc.code}: {detail}")
                if exc.code < 500 and exc.code != 429:
                    raise last
            except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
                last = PanelError(0, f"could not reach the panel: {exc}")
            if attempt < attempts - 1:
                time.sleep(2 * (attempt + 1))
        raise last

    def fetch_job(self):
        return self.request("GET", "")

    def post_progress(self, body):
        return self.request("POST", "/progress", body, attempts=1)

    def post_complete(self, body):
        return self.request("POST", "/complete", body, attempts=5)


class Progress:
    def __init__(self, client):
        self.client = client
        self.lock = threading.Lock()
        self.post_lock = threading.Lock()
        self.state = {
            "status": "installing",
            "current_file": None,
            "processed_files": 0,
            "total_files": -1,
            "processed_bytes": 0,
            "total_bytes": -1,
        }
        self.last_flush = 0.0
        self.last_sent = None
        self.stop = threading.Event()
        self.aborted = threading.Event()
        self.progress_file = os.environ.get("INSTALL_PROGRESS_FILE")
        self.warned = False

    def update(self, **fields):
        with self.lock:
            self.state.update(fields)

    def set_phase(self, status, current=None):
        self.update(status=status, current_file=current)
        self.flush(force=True)
        self.check_abort()

    def flush(self, force=False, require_ack=False):
        # A heartbeat must never send an older snapshot after a phase change.
        with self.post_lock:
            if self.stop.is_set() or self.aborted.is_set():
                return
            now = time.monotonic()
            with self.lock:
                if not force and now - self.last_flush < PROGRESS_INTERVAL:
                    return
                state = dict(self.state)
                if not force and state == self.last_sent:
                    return
                self.last_flush = now
            self.write_native(state)
            try:
                response = self.client.post_progress(self.progress_body(state))
            except PanelError as exc:
                if exc.code in (401, 403):
                    self.abort()
                elif require_ack:
                    raise
                elif not self.warned:
                    self.warned = True
                    say_detail(f"Progress update failed: {redact(exc)}", YELLOW)
                return

            if isinstance(response, dict) and response.get("ignored"):
                self.abort()
            elif require_ack and (not isinstance(response, dict) or not response.get("ok")):
                raise PanelError(0, "The panel did not confirm the job is still active")
            self.last_sent = state

    def write_native(self, state):
        if not self.progress_file:
            return
        line = format_progress_line(
            state["status"],
            state["current_file"],
            state["processed_bytes"],
            state["total_bytes"],
            state["processed_files"],
            state["total_files"],
        )
        try:
            with open(self.progress_file, "w") as handle:
                handle.write(line)
        except OSError:
            pass

    @staticmethod
    def progress_body(state):
        body = {"status": state["status"]}
        body["current_file"] = str(state["current_file"] or "")[:2048]
        for key in ("processed_files", "processed_bytes"):
            body[key] = max(0, int(state[key]))
        for key in ("total_files", "total_bytes"):
            if state[key] is not None and state[key] >= 0:
                body[key] = int(state[key])
        return body

    def abort(self):
        self.aborted.set()
        terminate_active_processes()

    def check_abort(self):
        if self.aborted.is_set():
            raise JobAborted()

    def heartbeat_loop(self):
        while not self.stop.wait(HEARTBEAT_CHECK):
            with self.lock:
                quiet = time.monotonic() - self.last_flush
            if quiet >= HEARTBEAT_INTERVAL:
                self.flush(force=True)


class TransferMeter:
    def __init__(self, progress, total_bytes, total_files):
        self.progress = progress
        self.total_bytes = total_bytes
        self.total_files = total_files
        self.base_bytes = 0
        self.base_files = 0
        self.unit_bytes = 0
        self.unit_files = 0
        self.started = time.monotonic()
        self.last_console = 0.0
        self.last_sample = (self.started, 0)
        self.last_shown = (0, 0)
        self.last_change = self.started
        self.stalled = False

    def end_unit(self):
        self.base_bytes += self.unit_bytes
        self.base_files += self.unit_files
        self.unit_bytes = 0
        self.unit_files = 0

    def update_unit(self, bytes_done, files_done, current):
        self.unit_bytes = max(self.unit_bytes, bytes_done)
        self.unit_files = max(self.unit_files, files_done)
        processed = min(self.total_bytes, self.base_bytes + self.unit_bytes)
        files = min(self.total_files, self.base_files + self.unit_files)
        self.progress.update(
            processed_bytes=processed, processed_files=files, current_file=current
        )
        self.progress.check_abort()
        self.progress.flush()
        now = time.monotonic()
        if now - self.last_console >= CONSOLE_INTERVAL:
            self.last_console = now
            self.show(processed, files, now)

    def show(self, processed, files, now):
        if (processed, files) == self.last_shown:
            if not self.stalled and now - self.last_change >= STALL_NOTICE:
                self.stalled = True
                say_detail("Waiting for the source server", DIM)
            return
        sample_time, sample_bytes = self.last_sample
        elapsed = now - sample_time
        speed = (processed - sample_bytes) / elapsed if elapsed > 0 else 0
        self.last_sample = (now, processed)
        self.last_shown = (processed, files)
        self.last_change = now
        self.stalled = False
        say_detail(format_transfer_line(processed, self.total_bytes, speed, files, self.total_files))

    def finish(self):
        now = time.monotonic()
        elapsed = max(now - self.started, 0.001)
        processed = min(self.base_bytes, self.total_bytes)
        self.show(processed, min(self.base_files, self.total_files), now)
        say_detail(
            f"Finished in {format_duration(elapsed)} at {format_bytes(processed / elapsed)}/s on average"
        )
