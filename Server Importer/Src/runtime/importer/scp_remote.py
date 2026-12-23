import os
import posixpath
import shlex
import shutil
import subprocess
import tarfile
import threading

from .console import redact, say_detail, YELLOW
from .constants import CHUNK, FIND_FORMAT, MAX_ENTRIES, TAR_ERROR_RE
from .errors import ImporterError
from .formatting import clean_label
from .parsing import parse_find_errors, parse_find_output, sort_browse_items
from .process import run_tool, summarize_error, track_process, untrack_process


class ScpRemote:
    def __init__(self, creds, work):
        self.creds = creds
        self.work = work

    def command(self, remote_command):
        conn = self.creds.conn
        args = []
        if self.creds.password_path and conn["auth_method"] == "password":
            args += ["sshpass", "-f", self.creds.password_path]
        args += [
            "ssh",
            "-p",
            str(conn["port"]),
            "-l",
            conn["username"],
            "-o",
            "StrictHostKeyChecking=yes",
            "-o",
            "UserKnownHostsFile=" + self.creds.known_hosts,
            "-o",
            "GlobalKnownHostsFile=/dev/null",
            "-o",
            "HashKnownHosts=no",
            "-o",
            "ConnectTimeout=30",
            "-o",
            "ServerAliveInterval=15",
            "-o",
            "ServerAliveCountMax=8",
            "-o",
            "LogLevel=ERROR",
            "-o",
            "ForwardAgent=no",
            "-o",
            "ClearAllForwardings=yes",
        ]
        if conn["auth_method"] == "ssh_key":
            args += [
                "-i",
                self.creds.key_path,
                "-o",
                "IdentitiesOnly=yes",
                "-o",
                "PreferredAuthentications=publickey",
                "-o",
                "BatchMode=yes",
            ]
        else:
            args += [
                "-o",
                "PreferredAuthentications=password,keyboard-interactive",
                "-o",
                "PubkeyAuthentication=no",
                "-o",
                "NumberOfPasswordPrompts=1",
            ]
        args += [conn["host"], remote_command]
        return args

    def run(self, remote_command, input_data=None, timeout=None):
        return run_tool(
            self.command(remote_command), input_data=input_data, timeout=timeout, binary=True
        )

    def features(self):
        code, _, err = self.run("LC_ALL=C find / -maxdepth 0 -printf '' && tar --version >/dev/null", timeout=60)
        if code == 255:
            raise ImporterError(summarize_error(err, "SSH connection failed"))
        if code != 0:
            raise ImporterError(
                "This server's shell does not have the tools an SCP import needs (GNU find and tar). "
                "Use SFTP for this server instead"
            )
        return ["symlinks", "permissions"]

    def resolve(self, path):
        quoted = shlex.quote(path)
        command = f"p=$(readlink -f -- {quoted}) && test -e \"$p\" && printf '%s' \"$p\""
        code, out, _ = self.run(command, timeout=120)
        if code != 0:
            return None
        try:
            real = out.decode("utf-8")
        except UnicodeDecodeError:
            return None
        return posixpath.normpath(real) if real.startswith("/") else None

    def probe(self):
        code, _, err = self.run("true", timeout=60)
        if code != 0:
            raise ImporterError(summarize_error(err, "SSH connection failed"))
        conn = self.creds.conn
        return f"Connected to {conn['host_name']}:{conn['port']} over SSH as {conn['username']}"

    def find(self, path, extra, timeout):
        command = "LC_ALL=C find -H {} {} -printf '{}'".format(shlex.quote(path), extra, FIND_FORMAT)
        return self.run(command, timeout=timeout)

    def list_dir(self, path):
        code, out, err = self.find(path, "-mindepth 1 -maxdepth 1", 120)
        if code != 0 and not out:
            raise ImporterError(summarize_error(err, "Could not list the directory"))
        entries, _ = parse_find_output(out, path)
        items = []
        for entry in entries:
            items.append(
                {
                    "name": posixpath.basename(entry["src"]),
                    "path": entry["src"],
                    "type": entry["type"] if entry["type"] in ("file", "directory", "symlink") else "file",
                    "size": entry["size"],
                    "modified": entry["mtime"],
                }
            )
        return sort_browse_items(items)

    def stat(self, path):
        code, out, err = self.find(path, "-maxdepth 0", 120)
        if code != 0 and not out:
            if "no such file" in err.lower():
                return None
            raise ImporterError(summarize_error(err, "Could not read the source path"))
        entries, _ = parse_find_output(out, path)
        if not entries:
            return None
        entry = entries[0]
        entry["rel"] = ""
        entry["src"] = path
        return entry

    def walk(self, root, progress):
        code, out, err = self.find(root, "-mindepth 1", 6 * 3600)
        progress.check_abort()
        entries, bad_names = parse_find_output(out, root)
        if len(entries) > MAX_ENTRIES:
            raise ImporterError("The source contains too many entries")
        issues = []
        for name in bad_names:
            issues.append((name, "File name is not valid UTF-8 or is unsupported"))
        if code != 0:
            parsed = parse_find_errors(err)
            if not parsed:
                raise ImporterError("Could not scan the source directory")
            for path, reason in parsed:
                issues.append((path or root, reason))
        return entries, issues

    def transfer(self, units, stage, meter, failures):
        items = [item for unit in units for _, item in unit["files"]]
        by_name = {item["src"].lstrip("/"): item for item in items}
        names = b"".join(name.encode("utf-8") + b"\0" for name in by_name)
        errfile = os.path.join(self.work, "tar.err")
        with open(errfile, "wb") as err_handle:
            proc = subprocess.Popen(
                self.command("tar -C / --hard-dereference -cf - --null -T -"),
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=err_handle,
            )
            track_process(proc)
            writer = threading.Thread(target=feed_stdin, args=(proc.stdin, names), daemon=True)
            writer.start()
            written = 0
            files_done = 0
            try:
                with tarfile.open(fileobj=proc.stdout, mode="r|") as archive:
                    for member in archive:
                        key = member.name
                        while key.startswith("./"):
                            key = key[2:]
                        item = by_name.get(key.lstrip("/"))
                        if item is None or not member.isreg():
                            continue
                        written, files_done = self.extract_member(
                            archive, member, item, stage, meter, written, files_done
                        )
                        meter.update_unit(written, files_done, item["src"])
                # Consume the tar record padding so SSH can finish without a broken pipe.
                with open(os.devnull, "wb") as sink:
                    shutil.copyfileobj(proc.stdout, sink)
            except (tarfile.TarError, OSError) as exc:
                failures[""] = "transfer stream failed: " + summarize_error(str(exc))
            finally:
                proc.stdout.close()
                code = proc.wait()
                untrack_process(proc)
            writer.join(timeout=5)
            meter.end_unit()
        meter.progress.check_abort()
        with open(errfile, "rb") as handle:
            stderr = handle.read().decode("utf-8", "replace")
        for line in stderr.splitlines():
            match = TAR_ERROR_RE.match(line.strip())
            if match:
                failures["/" + match.group(1).lstrip("/")] = redact(clean_label(match.group(2), 300))
        if code != 0:
            say_detail(f"Remote tar finished with errors (exit {code}), affected files will be reported", YELLOW)
            failures.setdefault("", summarize_error(stderr, "The remote transfer failed"))

    def extract_member(self, archive, member, item, stage, meter, written, files_done):
        target = os.path.join(stage, item["dst"])
        os.makedirs(os.path.dirname(target), mode=0o700, exist_ok=True)
        source = archive.extractfile(member)
        with open(target, "wb") as out:
            while True:
                block = source.read(CHUNK)
                if not block:
                    break
                out.write(block)
                written += len(block)
                meter.update_unit(written, files_done, item["src"])
        return written, files_done + 1

    def checksums(self, units, progress):
        items = [item for unit in units for _, item in unit["files"]]
        names = b"".join(item["src"].encode("utf-8") + b"\0" for item in items)
        code, out, err = self.run("xargs -0 md5sum -z --", input_data=names, timeout=6 * 3600)
        progress.check_abort()
        if code != 0 and not out:
            raise ImporterError("Remote checksum failed: " + summarize_error(err))
        result = {}
        for record in out.split(b"\0"):
            if len(record) > 34 and record[32:34] == b"  ":
                result[record[34:].decode("utf-8", "replace")] = record[:32].decode("ascii", "replace").lower()
        return result


def feed_stdin(handle, data):
    try:
        handle.write(data)
        handle.close()
    except OSError:
        pass
