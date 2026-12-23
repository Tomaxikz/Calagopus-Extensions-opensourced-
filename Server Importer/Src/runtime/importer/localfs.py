import errno
import os
import posixpath
import stat
import tempfile
from contextlib import contextmanager

from .constants import MIN_FREE_MARGIN, MOUNT_ESCAPE_RE, SERVER_DIR, STAGE_PREFIX
from .errors import ImporterError
from .formatting import format_bytes


def required_free_space(required):
    return required + max(MIN_FREE_MARGIN, required // 20)


def directory_usage(path):
    total = 0
    stack = [path]
    while stack:
        current = stack.pop()
        try:
            with os.scandir(current) as entries:
                children = list(entries)
        except OSError:
            continue
        for entry in children:
            try:
                info = entry.stat(follow_symlinks=False)
            except OSError:
                continue
            if stat.S_ISDIR(info.st_mode):
                stack.append(entry.path)
            else:
                total += info.st_size
    return total


def check_quota(limit, used, required):
    if limit <= 0:
        return
    needed = required_free_space(required)
    available = max(0, limit - used)
    if needed > available:
        raise ImporterError(
            f"Not enough disk quota: need {format_bytes(needed)}, available {format_bytes(available)}"
        )


def mount_points_under(base, source="/proc/self/mountinfo"):
    found = set()
    try:
        with open(source, encoding="utf-8", errors="surrogateescape") as handle:
            lines = handle.readlines()
    except OSError:
        return found
    prefix = base.rstrip("/") + "/"
    for line in lines:
        fields = line.split(" ")
        if len(fields) < 5:
            continue
        path = MOUNT_ESCAPE_RE.sub(lambda match: chr(int(match.group(1), 8)), fields[4])
        if path.startswith(prefix):
            found.add(path)
    return found


def remove_tree(path, keep=()):
    if path in keep:
        return
    try:
        info = os.lstat(path)
    except FileNotFoundError:
        return
    if not stat.S_ISDIR(info.st_mode):
        os.unlink(path)
        return
    guarded = set()
    for kept in keep:
        parent = os.path.dirname(kept)
        while len(parent) >= len(path):
            guarded.add(parent)
            parent = os.path.dirname(parent)
    stack = [path]
    directories = []
    while stack:
        current = stack.pop()
        if current in keep:
            continue
        try:
            details = os.lstat(current)
        except FileNotFoundError:
            continue
        if not stat.S_ISDIR(details.st_mode):
            os.unlink(current)
            continue
        directories.append(current)
        try:
            os.chmod(current, 0o700)
        except OSError:
            pass
        with os.scandir(current) as entries:
            stack.extend(entry.path for entry in entries)
    for directory in reversed(directories):
        if directory not in guarded:
            os.rmdir(directory)


def ensure_real_dirs(base, rel):
    current = base
    for part in rel.split("/") if rel else []:
        current = os.path.join(current, part)
        try:
            info = os.lstat(current)
        except FileNotFoundError:
            os.mkdir(current, 0o755)
            continue
        if not stat.S_ISDIR(info.st_mode):
            raise ImporterError(f"{rel}: a path component is not a real directory")
    return current


def promote_file(stage, dst, mode):
    source = os.path.join(stage, dst)
    ensure_real_dirs(SERVER_DIR, posixpath.dirname(dst))
    target = os.path.join(SERVER_DIR, dst)
    try:
        existing = os.lstat(target)
    except FileNotFoundError:
        existing = None
    if existing is not None and stat.S_ISDIR(existing.st_mode):
        raise ImporterError("a directory already exists at the destination")
    if mode is not None:
        os.chmod(source, (mode & 0o777) | 0o600)
    os.replace(source, target)


def promote_symlink(stage, dst, link):
    ensure_real_dirs(stage, posixpath.dirname(dst))
    ensure_real_dirs(SERVER_DIR, posixpath.dirname(dst))
    staged = os.path.join(stage, dst)
    os.symlink(link, staged)
    os.replace(staged, os.path.join(SERVER_DIR, dst))


def verify_destination_item(item):
    target = os.path.join(SERVER_DIR, item["dst"])
    try:
        info = os.lstat(target)
    except FileNotFoundError:
        return "missing from the destination"
    if item["type"] == "symlink":
        if not stat.S_ISLNK(info.st_mode) or os.readlink(target) != item["link"]:
            return "symlink does not match"
        return None
    if not stat.S_ISREG(info.st_mode):
        return "destination is not a regular file"
    if info.st_size != item["size"]:
        return f"size mismatch (expected {item['size']}, found {info.st_size})"
    return None


def wipe_server_dir(keep_names, base=None, mounts=None, check_abort=None):
    base = base or SERVER_DIR
    mounts = mount_points_under(base) if mounts is None else mounts
    failures = []
    kept = sorted(os.path.relpath(path, base) for path in mounts)
    with os.scandir(base) as entries:
        children = [entry.name for entry in entries]
    for name in children:
        if name in keep_names:
            continue
        if check_abort:
            check_abort()
        try:
            remove_tree(os.path.join(base, name), mounts)
        except OSError as exc:
            if exc.errno == errno.EBUSY:
                kept.append(name)
            else:
                failures.append((name, str(exc)))
    return failures, sorted(set(kept))


def preflight(required_bytes, disk_limit):
    if not os.path.isdir(SERVER_DIR) or os.path.islink(SERVER_DIR):
        raise ImporterError("The server directory is missing or is a symlink")
    cleanup_stale_stages()
    info = os.statvfs(SERVER_DIR)
    free = info.f_bavail * info.f_frsize
    needed = required_free_space(required_bytes)
    if free < needed:
        raise ImporterError(
            f"Not enough free disk space: {format_bytes(needed)} required, {format_bytes(free)} available"
        )
    if disk_limit > 0:
        check_quota(disk_limit, directory_usage(SERVER_DIR), required_bytes)


def cleanup_stale_stages():
    mounts = mount_points_under(SERVER_DIR)
    with os.scandir(SERVER_DIR) as entries:
        for entry in entries:
            if not entry.name.startswith(STAGE_PREFIX) or not entry.is_dir(follow_symlinks=False):
                continue
            if any(path == entry.path or path.startswith(entry.path + "/") for path in mounts):
                continue
            try:
                marker = os.lstat(os.path.join(entry.path, ".importer-stage"))
                if not stat.S_ISREG(marker.st_mode) or marker.st_size:
                    continue
                if set(os.listdir(entry.path)) <= {".importer-stage", "files"}:
                    remove_tree(entry.path)
            except OSError:
                pass


@contextmanager
def staging_directory():
    # Keep the ownership marker outside the downloaded tree. A name prefix alone can match user data.
    stage = tempfile.mkdtemp(prefix=STAGE_PREFIX, dir=SERVER_DIR)
    try:
        with open(os.path.join(stage, ".importer-stage"), "x"):
            pass
        files = os.path.join(stage, "files")
        os.mkdir(files, 0o700)
        yield files, os.path.basename(stage)
    finally:
        remove_tree(stage)


def keep_names_for_wipe(stage_name):
    keep = {stage_name}
    progress_file = os.environ.get("INSTALL_PROGRESS_FILE")
    if progress_file and os.path.dirname(os.path.abspath(progress_file)) == SERVER_DIR:
        keep.add(os.path.basename(progress_file))
    return keep
