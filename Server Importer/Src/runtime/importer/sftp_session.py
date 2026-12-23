import posixpath
import queue
import stat
import threading
from concurrent.futures import ThreadPoolExecutor

from .constants import LINK_HOPS, MAX_DEPTH, MAX_ENTRIES, SFTP_TIMEOUT, SFTP_WALKERS
from .errors import ImporterError
from .paths import relative_to_root, resolve_link_target, safe_rel
from .process import summarize_error


try:
    import paramiko
except ImportError:
    paramiko = None


def sftp_kind(attr):
    mode = attr.st_mode
    if mode is None:
        kind = (getattr(attr, "longname", None) or "")[:1]
        if kind not in ("d", "l", "-"):
            raise ImporterError("The source server does not report file types")
        return {"d": "directory", "l": "symlink", "-": "file"}[kind]
    if stat.S_ISLNK(mode):
        return "symlink"
    if stat.S_ISDIR(mode):
        return "directory"
    if stat.S_ISREG(mode):
        return "file"
    return "other"


def sftp_entry(attr, path, rel):
    kind = sftp_kind(attr)
    return {
        "src": path,
        "rel": rel,
        "type": kind,
        "size": max(0, int(attr.st_size or 0)) if kind == "file" else 0,
        "mtime": int(attr.st_mtime) if attr.st_mtime is not None else None,
        "target": None,
        "mode": stat.S_IMODE(attr.st_mode) if attr.st_mode is not None else None,
    }


class SftpSession:
    def __init__(self, creds):
        self.creds = creds
        self.client = None
        self.idle = queue.Queue()
        self.size = 0
        self.lock = threading.Lock()

    def failures(self):
        return (paramiko.SSHException, EOFError, OSError)

    def connect(self):
        conn = self.creds.conn
        client = paramiko.SSHClient()
        options = {
            "hostname": conn["host"],
            "port": conn["port"],
            "username": conn["username"],
            "look_for_keys": False,
            "allow_agent": False,
            "timeout": 30,
            "banner_timeout": 30,
            "auth_timeout": 30,
        }
        if conn["auth_method"] == "ssh_key":
            options["key_filename"] = self.creds.key_path
            options["passphrase"] = conn["ssh_key_passphrase"] or None
        else:
            options["password"] = conn["password"]
        channels = []
        try:
            client.load_host_keys(self.creds.known_hosts)
            client.set_missing_host_key_policy(paramiko.RejectPolicy())
            client.connect(**options)
            client.get_transport().set_keepalive(15)
            for _ in range(SFTP_WALKERS):
                try:
                    channel = client.open_sftp()
                except self.failures():
                    if not channels:
                        raise
                    break
                channel.get_channel().settimeout(SFTP_TIMEOUT)
                channels.append(channel)
        except self.failures() as exc:
            client.close()
            raise ImporterError("Could not open an SFTP session: " + summarize_error(str(exc), "connection failed"))
        self.client = client
        self.idle = queue.Queue()
        for channel in channels:
            self.idle.put(channel)
        self.size = len(channels)

    def ensure(self):
        with self.lock:
            if self.client is None:
                self.connect()

    def close(self):
        with self.lock:
            if self.client is not None:
                try:
                    self.client.close()
                except self.failures():
                    pass
            self.client = None
            self.size = 0

    def use(self, action):
        self.ensure()
        channel = self.idle.get()
        try:
            return action(channel)
        finally:
            self.idle.put(channel)

    def guarded(self, action, what):
        try:
            return self.use(action)
        except ImporterError:
            raise
        except self.failures() as exc:
            raise ImporterError(f"{what}: " + summarize_error(str(exc), "the SFTP session failed"))

    def stat(self, path):
        def action(sftp):
            try:
                return sftp_entry(sftp.stat(path), path, "")
            except FileNotFoundError:
                return None

        return self.guarded(action, "Could not read the source path")

    def scan_dir(self, root, path):
        def action(sftp):
            found = []
            subdirs = []
            problems = []
            try:
                listing = sftp.listdir_attr(path)
            except PermissionError:
                return [], [], [(path, "Permission denied")]
            except FileNotFoundError:
                return [], [], [(path, "Removed while scanning")]
            for attr in listing:
                name = attr.filename
                if name in (".", ".."):
                    continue
                child = posixpath.join(path, name)
                try:
                    rel = relative_to_root(root, child)
                    safe_rel(rel)
                    child.encode("utf-8")
                except ValueError:
                    problems.append((child.encode("utf-8", "replace").decode("utf-8"), "File name is not valid UTF-8 or is unsupported"))
                    continue
                entry = sftp_entry(attr, child, rel)
                if entry["type"] == "symlink":
                    try:
                        entry["target"] = sftp.readlink(child) or None
                    except self.failures():
                        entry["target"] = None
                elif entry["type"] == "directory":
                    subdirs.append(child)
                found.append(entry)
            return found, subdirs, problems

        return self.guarded(action, "Could not scan the source directory")

    def walk(self, root, progress):
        def scan(path):
            progress.check_abort()
            return self.scan_dir(root, path)

        self.ensure()
        entries = []
        issues = []
        level = [root]
        depth = 0
        with ThreadPoolExecutor(max_workers=max(1, self.size)) as pool:
            while level:
                depth += 1
                if depth > MAX_DEPTH:
                    raise ImporterError("The source is nested too deeply or contains a directory loop")
                deeper = []
                for found, subdirs, problems in pool.map(scan, level):
                    entries += found
                    deeper += subdirs
                    issues += problems
                    if len(entries) > MAX_ENTRIES:
                        raise ImporterError("The source contains too many entries")
                level = deeper
        return entries, issues

    def resolve(self, path):
        def action(sftp):
            current = path
            for _ in range(LINK_HOPS):
                try:
                    attr = sftp.lstat(current)
                except self.failures():
                    return None
                if sftp_kind(attr) != "symlink":
                    break
                try:
                    target = sftp.readlink(current)
                except self.failures():
                    return None
                if not target:
                    return None
                current = resolve_link_target(current, target)
            else:
                return None
            try:
                canonical = sftp.normalize(current)
                if canonical.startswith("/") and sftp_kind(sftp.lstat(canonical)) != "symlink":
                    return posixpath.normpath(canonical)
            except self.failures():
                pass
            return current

        return self.guarded(action, "Could not read a symlink")
