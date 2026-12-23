import hashlib
import os
import stat

from .constants import CHUNK
from .errors import ImporterError
from .localfs import verify_destination_item


def missing_file_reason(item, failures):
    for key in (item["src"], item["dst"], ""):
        if key in failures:
            return failures[key]
    return "file was not transferred"


def staged_checksum(path, progress):
    digest = hashlib.md5(usedforsecurity=False)
    with open(path, "rb") as handle:
        while chunk := handle.read(CHUNK):
            progress.check_abort()
            digest.update(chunk)
    return digest.hexdigest()


def verify_checksums(remote, units, stage, files, state, progress):
    destinations = {item["dst"] for item in files}
    to_check = []
    for unit in units:
        entries = [(rel, item) for rel, item in unit["files"] if item["dst"] in destinations]
        if entries:
            to_check.append(dict(unit, files=entries))
    progress.set_phase("verifying", "reading source checksums")
    try:
        hashes = remote.checksums(to_check, progress)
    except ImporterError as exc:
        progress.check_abort()
        for item in files:
            state.add_issue(item["src"], f"could not read source checksums: {exc}", retryable=True)
        return []

    checked = []
    for item in files:
        progress.check_abort()
        progress.update(current_file=item["src"])
        progress.flush()
        expected = hashes.get(item["src"])
        if not expected:
            state.add_issue(item["src"], "no source checksum available", retryable=True)
            continue

        try:
            actual = staged_checksum(os.path.join(stage, item["dst"]), progress)
        except OSError as exc:
            state.add_issue(item["src"], f"could not read the transferred file: {exc}", retryable=True)
            continue
        if actual != expected.lower():
            state.add_issue(item["src"], "checksum mismatch", retryable=True)
            continue
        item["md5"] = actual
        checked.append(item)
    return checked


def verify_stage(remote, units, items, stage, state, progress, failures):
    size_matches = []
    files = (item for item in items if item["type"] == "file")
    for checked, item in enumerate(files, start=1):
        progress.check_abort()
        path = os.path.join(stage, item["dst"])
        reason = None
        try:
            info = os.lstat(path)
            if not stat.S_ISREG(info.st_mode):
                reason = "transferred entry is not a regular file"
            elif info.st_size != item["size"]:
                reason = f"size mismatch (expected {item['size']}, received {info.st_size})"
        except FileNotFoundError:
            reason = missing_file_reason(item, failures)
        except OSError as exc:
            reason = f"could not check the transferred file: {exc}"
        if reason:
            state.add_issue(item["src"], reason, retryable=True)
        else:
            size_matches.append(item)
        progress.update(processed_files=checked, current_file=item["src"])
        progress.flush()
    if state.verification == "checksum" and size_matches:
        return verify_checksums(remote, units, stage, size_matches, state, progress)
    return size_matches


def verify_destination(promoted, state, progress):
    verified = []
    for item in promoted:
        progress.check_abort()
        try:
            reason = verify_destination_item(item)
        except OSError as exc:
            reason = f"could not check the destination: {exc}"
        if reason:
            state.add_issue(item["src"], reason, retryable=True)
        else:
            state.verified_files += 1
            verified.append(item)
        progress.update(processed_files=state.verified_files, current_file=item["src"])
        progress.flush()
    return verified
