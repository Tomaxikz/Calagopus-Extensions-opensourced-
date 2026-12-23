import json
import os
import posixpath
import subprocess

from .console import redact, say_detail, YELLOW
from .constants import MAX_DEPTH, MAX_ENTRIES
from .errors import ImporterError
from .formatting import clean_label
from .parsing import (
    parse_hashsum_output,
    parse_rclone_log,
    parse_rclone_time,
    sort_browse_items,
)
from .paths import join_abs, safe_rel
from .process import (
    FAST_FAIL,
    run_tool,
    summarize_error,
    track_process,
    untrack_process,
    write_private_file,
)
from .sftp_session import paramiko, SftpSession


def lsjson_entry(raw, base):
    path = raw.get("Path") or raw.get("Name")
    rel = safe_rel(path)
    is_dir = bool(raw.get("IsDir"))
    return {
        "src": join_abs(base, rel),
        "rel": rel,
        "type": "directory" if is_dir else "file",
        "size": 0 if is_dir else max(0, int(raw.get("Size") or 0)),
        "mtime": parse_rclone_time(raw.get("ModTime")),
        "target": None,
        "mode": None,
    }


def browse_item(raw, parent):
    name = raw.get("Name") or raw.get("Path")
    return {
        "name": name,
        "path": join_abs(parent, name),
        "type": "directory" if raw.get("IsDir") else "file",
        "size": 0 if raw.get("IsDir") else max(0, int(raw.get("Size") or 0)),
        "modified": parse_rclone_time(raw.get("ModTime")),
    }


class RcloneRemote:
    def __init__(self, creds, settings, work):
        self.creds = creds
        self.settings = settings
        self.work = work
        self.counter = 0
        self.env = self.build_env()
        self.session = SftpSession(creds) if paramiko and creds.conn["protocol"] == "sftp" else None
        self.session_ready = False
        self.session_error = None if paramiko else "the SFTP reader is not installed in the import image"

    def inspector(self):
        if self.session is None:
            return None
        if not self.session_ready:
            try:
                self.session.ensure()
            except ImporterError as exc:
                self.session_error = str(exc)
                self.session = None
                return None
            self.session_ready = True
        return self.session

    def features(self):
        return ["symlinks", "permissions"] if self.inspector() else []

    def resolve(self, path):
        session = self.inspector()
        return session.resolve(path) if session else None

    def build_env(self):
        conn = self.creds.conn
        env = dict(os.environ)
        config = os.path.join(self.work, "rclone.conf")
        if not os.path.exists(config):
            write_private_file(config, "")
        env["RCLONE_CONFIG"] = config
        env["RCLONE_CACHE_DIR"] = os.path.join(self.work, "rclone-cache")
        for key in [name for name in env if name.startswith("RCLONE_CONFIG_SRC_")]:
            del env[key]
        prefix = "RCLONE_CONFIG_SRC_"
        env[prefix + "TYPE"] = conn["protocol"]
        env[prefix + "HOST"] = conn["host"]
        env[prefix + "PORT"] = str(conn["port"])
        env[prefix + "USER"] = conn["username"]
        if self.creds.obscured_password:
            env[prefix + "PASS"] = self.creds.obscured_password
        if conn["protocol"] == "sftp":
            env[prefix + "KNOWN_HOSTS_FILE"] = self.creds.known_hosts
            env[prefix + "DISABLE_HASHCHECK"] = "true"
            env[prefix + "SHELL_TYPE"] = "none"
            env[prefix + "SKIP_LINKS"] = "true"
            env[prefix + "CONCURRENCY"] = str(self.settings["sftp_concurrency"])
            env[prefix + "CHUNK_SIZE"] = self.settings["sftp_chunk_size"]
            env[prefix + "CONNECTIONS"] = str(self.settings["sftp_connections"])
            env["RCLONE_CHECKERS"] = str(self.parallel(self.settings["checkers"]))
            if conn["auth_method"] == "ssh_key":
                env[prefix + "KEY_FILE"] = self.creds.key_path
                if self.creds.obscured_passphrase:
                    env[prefix + "KEY_FILE_PASS"] = self.creds.obscured_passphrase
        else:
            env[prefix + "CONCURRENCY"] = str(self.settings["transfers"])
        return env

    def location(self, path):
        return "SRC:" + path

    def is_sftp(self):
        return self.creds.conn["protocol"] == "sftp"

    def parallel(self, wanted):
        if not self.is_sftp():
            return wanted
        return max(1, min(wanted, self.settings["sftp_connections"] - 1))

    def run(self, args, timeout=None):
        code, out, err = run_tool(["rclone"] + args, env=self.env, timeout=timeout)
        if code != 0:
            raise ImporterError(summarize_error(err or out))
        return out

    def listing(self, path):
        out = self.run(["lsjson", "--no-mimetype"] + FAST_FAIL + [self.location(path)], timeout=60)
        return json.loads(out or "[]")

    def probe(self):
        count = len(self.listing("/"))
        return f"Connected to {self.creds.conn['host_name']}:{self.creds.conn['port']} ({count} entries in /)"

    def list_dir(self, path):
        return sort_browse_items([browse_item(raw, path) for raw in self.listing(path)])

    def stat(self, path):
        session = self.inspector()
        if session:
            return session.stat(path)
        if path == "/":
            return {
                "src": "/",
                "rel": "",
                "type": "directory",
                "size": 0,
                "mtime": None,
                "target": None,
                "mode": None,
            }
        code, out, err = run_tool(
            ["rclone", "lsjson", "--stat", "--no-mimetype", self.location(path)], env=self.env, timeout=120
        )
        if code != 0:
            text = (err or out).lower()
            if "not found" in text or "doesn't exist" in text or "no such" in text:
                return None
            raise ImporterError(summarize_error(err or out))
        raw = json.loads(out)
        entry = lsjson_entry(dict(raw, Path=posixpath.basename(path)), posixpath.dirname(path) or "/")
        entry["rel"] = ""
        entry["src"] = path
        return entry

    def walk(self, root, progress):
        session = self.inspector()
        if session:
            return session.walk(root, progress)
        out = self.run(
            ["lsjson", "-R", "--no-mimetype", "--max-depth", str(MAX_DEPTH), self.location(root)]
        )
        entries = []
        for raw in json.loads(out or "[]"):
            progress.check_abort()
            entry = lsjson_entry(raw, root)
            if entry["rel"].count("/") >= MAX_DEPTH - 1:
                raise ImporterError("The source is nested too deeply or contains a directory loop")
            entries.append(entry)
            if len(entries) > MAX_ENTRIES:
                raise ImporterError("The source contains too many entries")
        return entries, []

    def transfer_flags(self):
        settings = self.settings
        sftp = self.is_sftp()
        return (["--check-first"] if sftp else []) + [
            "--transfers",
            str(self.parallel(settings["transfers"])),
            "--checkers",
            str(self.parallel(settings["checkers"])),
            "--multi-thread-streams",
            "0" if sftp else str(settings["multi_thread_streams"]),
            "--retries",
            "5",
            "--low-level-retries",
            "10",
            "--contimeout",
            "30s",
            "--timeout",
            "2m",
            "--use-json-log",
            "--log-level",
            "INFO",
            "--stats",
            "1s",
            "--stats-log-level",
            "NOTICE",
        ]

    def write_file_list(self, rels):
        self.counter += 1
        path = os.path.join(self.work, f"files-{self.counter}.txt")
        write_private_file(path, "\n".join(rels) + "\n")
        return path

    def transfer(self, units, stage, meter, failures):
        if self.session:
            self.session.close()
        for unit in units:
            meter.progress.check_abort()
            local = os.path.join(stage, unit["local"]) if unit["local"] else stage
            os.makedirs(local, mode=0o700, exist_ok=True)
            if unit.get("rename"):
                item = unit["files"][0][1]
                args = ["rclone", "copyto", self.location(item["src"]), os.path.join(stage, item["dst"])]
            else:
                args = ["rclone", "copy", self.location(unit["base"]), local]
                if unit["wholesale"]:
                    args.append("--create-empty-src-dirs")
                else:
                    listing = self.write_file_list([rel for rel, _ in unit["files"]])
                    args += ["--files-from-raw", listing]
            args += self.transfer_flags()
            self.run_transfer(args, unit, meter, failures)

    def run_transfer(self, args, unit, meter, failures):
        proc = subprocess.Popen(
            args,
            env=self.env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            text=True,
            errors="replace",
        )
        track_process(proc)
        try:
            for line in proc.stderr:
                stats, error = parse_rclone_log(line)
                if stats is not None:
                    meter.update_unit(*stats)
                elif error:
                    name, message = error
                    key = join_abs(unit["base"], name) if name else None
                    failures[key or unit["base"]] = redact(clean_label(message, 300))
            code = proc.wait()
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()
            proc.stderr.close()
            untrack_process(proc)
        meter.end_unit()
        meter.progress.check_abort()
        if code != 0:
            failures.setdefault("", f"rclone exited with code {code}")
            say_detail(f"rclone finished with errors (exit {code}), affected files will be reported", YELLOW)

    def checksums(self, units, progress):
        if self.session:
            self.session.close()
        result = {}
        for unit in units:
            progress.check_abort()
            listing = self.write_file_list([rel for rel, _ in unit["files"]])
            # SFTP shell access is disabled, so the remote cannot run md5sum.
            out = self.run([
                "hashsum", "md5", self.location(unit["base"]), "--download",
                "--files-from-raw", listing, "--contimeout", "30s", "--timeout", "2m",
            ])
            result.update(parse_hashsum_output(out, unit["base"], 32))
        return result
