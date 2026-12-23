import os
import tarfile
import tempfile
import threading
import time

from .console import (
    DIM,
    GREEN,
    paint,
    RED,
    redact,
    register_secret,
    say_detail,
    say_end,
    say_pair,
    say_step,
    YELLOW,
)
from .constants import ISSUES_PREFIX, JOB_RE, MAX_CHECKSUMS, SERVER_DIR
from .errors import ImporterError, JobAborted, PanelError
from .formatting import clean_label, count_of, format_bytes, format_duration
from .localfs import (
    ensure_real_dirs,
    keep_names_for_wipe,
    preflight,
    promote_file,
    promote_symlink,
    remove_tree,
    staging_directory,
    wipe_server_dir,
)
from .panel import PanelClient, Progress, TransferMeter
from .planning import (
    apply_symlink_policy,
    build_roots,
    build_units,
    expand_external_links,
    filter_retry,
    plan_destinations,
)
from .remote import build_remote
from .report import compare_inventory, failure_report, ImportState, summarize_outcome
from .validation import validate_payload
from .verification import verify_destination, verify_stage


def scan_roots(remote, roots, state, progress, *, retry=False, recheck=False):
    infos = []
    scanned = 0
    for root, selected in roots:
        progress.check_abort()
        progress.update(current_file=root)
        entry = remote.stat(root)
        if entry is None:
            if retry or recheck:
                # The retry filter and inventory comparison report missing paths individually.
                continue
            raise ImporterError(f"Source path not found: {root}")
        entries = []
        if entry["type"] == "directory":
            entries, scan_issues = remote.walk(root, progress)
            for path, reason in scan_issues:
                state.add_issue(path, reason)
        scanned += len(entries) + 1
        if not recheck:
            progress.update(processed_files=scanned)
        progress.flush()
        infos.append({"root": root, "selected": selected, "root_entry": entry, "entries": entries})
    return infos


def promote_items(items, verified_files, stage, state, progress):
    verified_paths = {item["dst"] for item in verified_files}
    promoted = []
    ordered = sorted(items, key=lambda item: (item["type"] != "directory", item["dst"].count("/")))
    for item in ordered:
        progress.check_abort()
        try:
            if item["type"] == "directory":
                ensure_real_dirs(SERVER_DIR, item["dst"])
            elif item["type"] == "file":
                if item["dst"] not in verified_paths:
                    continue
                promote_file(stage, item["dst"], item.get("mode"))
                promoted.append(item)
            elif item["type"] == "symlink":
                promote_symlink(stage, item["dst"], item["link"])
                promoted.append(item)
        except (OSError, ImporterError) as exc:
            state.add_issue(item["src"], f"could not place at the destination: {exc}", retryable=True)
        progress.update(current_file=item["src"])
        progress.flush()
    return promoted


def connect_source(payload, work):
    conn = payload["conn"]
    extras = []
    if payload["selected_items"]:
        extras.append(f"{len(payload['selected_items'])} selected items")
    if payload["retry_paths"]:
        extras.append(f"retrying {len(payload['retry_paths'])} paths")
    say_pair(
        "From",
        f"{conn['protocol']}://{conn['host_name']}:{conn['port']}{payload['source_path']}"
        + (f"  {paint(', '.join(extras), DIM)}" if extras else ""),
    )
    say_pair("To", payload["destination_path"])
    remote, creds = build_remote(conn, work, payload["transfer"], payload["allow_private"])
    if creds.fingerprint:
        trust = "pinned" if conn["fingerprint"] else "trusted on first use"
        say_pair("Host key", f"{creds.fingerprint}  {paint(trust, DIM)}")
    features = remote.features()
    say_pair("Supports", ", ".join(features) if features else "files and folders only")
    for note in payload["notes"]:
        say_detail(note, DIM)
    if conn["protocol"] == "sftp" and not features and payload["symlink_mode"] != "skip":
        reason = getattr(remote, "session_error", None) or "this server does not report them"
        say_detail(f"Symlinks are skipped: {reason}", DIM)
    return remote


def plan_import(remote, payload, progress, state):
    retry_mode = bool(payload["retry_paths"])
    progress.set_phase("scanning")
    say_step(2, "Scan source")
    roots = build_roots(payload["source_path"], payload["selected_items"])
    scan_state = ImportState(state.verification) if retry_mode else state
    infos = scan_roots(remote, roots, scan_state, progress, retry=retry_mode)
    source_count = len(infos)
    link_reasons = {}
    if payload["symlink_mode"] == "follow":
        link_reasons = expand_external_links(
            remote, infos, payload["destination_path"], payload["source_path"], scan_state, progress
        )
    copied_links = len(infos) - source_count
    items, plan_issues, root_map = plan_destinations(
        infos, payload["destination_path"], payload["source_path"]
    )
    ignored_count = sum(issue["kind"] == "ignored" for issue in plan_issues)
    if not retry_mode:
        state.extend(issue for issue in plan_issues if issue["kind"] != "ignored")
    issue_roots = {issue["root_idx"] for issue in plan_issues if issue["root_idx"] is not None}
    items, link_issues = apply_symlink_policy(items, payload["symlink_mode"], root_map, link_reasons)
    if retry_mode:
        items = filter_retry(items, payload["retry_paths"], state)
    else:
        state.extend(link_issues)
    files = [item for item in items if item["type"] == "file"]
    link_count = sum(item["type"] == "symlink" for item in items)
    total_bytes = sum(item["size"] for item in files)
    state.total_files = len(files) + link_count
    progress.update(
        total_files=state.total_files,
        total_bytes=total_bytes,
        processed_files=0,
        processed_bytes=0,
        current_file=None,
    )
    found = [count_of(len(files), "file")]
    if link_count:
        found.append(count_of(link_count, "symlink"))
    found.append(count_of(sum(1 for item in items if item["type"] == "directory"), "folder"))
    found.append(format_bytes(total_bytes))
    say_detail(", ".join(found))
    if ignored_count:
        say_detail(f"{count_of(ignored_count, 'socket, pipe or device file')} left out", DIM)
    if copied_links:
        say_detail(f"{count_of(copied_links, 'external symlink')} copied as real files and folders", DIM)
    if link_issues and payload["symlink_mode"] != "skip":
        say_detail(f"{count_of(len(link_issues), 'symlink')} skipped, see the import report", YELLOW)
    units = build_units(infos, items, retry_mode, issue_roots, root_map)
    return infos, items, units, total_bytes, len(files)


def wipe_if_ready(stage_name, state, progress, file_count):
    if state.issues or state.source_changed or state.dropped:
        say_detail("Skipped the wipe. Check the import report for issues.", YELLOW)
        return
    if state.verification == "checksum" and file_count > MAX_CHECKSUMS:
        say_detail("Skipped the wipe. The file count exceeds the checksum limit.", YELLOW)
        return

    progress.update(current_file="clearing the server directory")
    progress.flush(force=True, require_ack=True)
    progress.check_abort()
    failed, kept = wipe_server_dir(keep_names_for_wipe(stage_name), check_abort=progress.check_abort)
    for name, reason in failed:
        state.add_issue("/" + name, f"could not be removed: {reason}")
    if failed:
        say_detail("Could not clear all server files. Check the import report for the affected paths.", YELLOW)
    else:
        say_detail("Cleared the existing server files")
    if kept:
        say_detail(f"Kept node mounts: {', '.join(kept)}", DIM)


def execute_import(payload, progress, state, work):
    remote = connect_source(payload, work)
    infos, items, units, total_bytes, file_count = plan_import(remote, payload, progress, state)
    progress.check_abort()
    preflight(total_bytes, payload["disk_limit_bytes"])

    with staging_directory() as (stage, stage_name):
        progress.set_phase("transferring")
        say_step(3, f"Transfer {count_of(file_count, 'file')}")
        meter = TransferMeter(progress, total_bytes, file_count)
        failures = {}
        if units:
            remote.transfer(units, stage, meter, failures)
        meter.finish()

        progress.set_phase("verifying")
        say_step(4, "Verify files")
        items = recheck_source(remote, infos, items, state, bool(payload["retry_paths"]), progress)
        progress.update(processed_files=0, current_file=None)
        verified_files = verify_stage(remote, units, items, stage, state, progress, failures)
        if "" in failures and len(verified_files) == file_count:
            state.add_issue("/", failures[""])
        say_detail(
            f"{len(verified_files)} of {file_count} files passed verification",
            None if len(verified_files) == file_count else YELLOW,
        )

        say_step(5, "Move files into place")
        if payload["wipe"]:
            wipe_if_ready(stage_name, state, progress, file_count)
        progress.update(processed_files=0)
        promoted = promote_items(items, verified_files, stage, state, progress)

    progress.update(processed_files=0)
    verified_items = verify_destination(promoted, state, progress)
    if state.verification == "checksum":
        state.record_checksums([
            {"path": item["dst"], "source": item["src"], "md5": item["md5"]}
            for item in verified_items if item["type"] == "file"
        ])


def recheck_source(remote, infos, items, state, retry_mode, progress):
    roots = [(info["root"], info["selected"]) for info in infos]
    rescan = ImportState(state.verification)
    try:
        fresh = scan_roots(remote, roots, rescan, progress, recheck=True)
    except ImporterError as exc:
        state.source_changed = True
        state.add_issue("/", f"the source could not be re-scanned: {exc}")
        return []
    if rescan.issues and not retry_mode:
        state.extend(rescan.issues)
    planned = {item["src"] for item in items} if retry_mode else None

    def inventory(roots):
        for info in roots:
            root = info["root_entry"]
            if planned is None or root["src"] in planned:
                yield root
            for entry in info["entries"]:
                if planned is None or entry["src"] in planned:
                    yield entry

    changes = compare_inventory(inventory(infos), inventory(fresh), not retry_mode)
    if not changes:
        return items
    state.source_changed = True
    for src, kind, reason in changes:
        state.add_issue(src, reason, retryable=kind in ("file", "symlink"))
    say_detail(f"The source changed during the import ({len(changes)} paths)", YELLOW)
    changed = {src for src, _, _ in changes}
    return [item for item in items if item["src"] not in changed]


def run_import():
    env = os.environ
    base = env.get("IMPORTER_PANEL_URL", "")
    job = env.get("IMPORTER_JOB", "")
    token = env.get("IMPORTER_TOKEN", "")
    register_secret(token)
    started = time.monotonic()
    if not base or not token or not JOB_RE.match(job):
        say_end("Import failed", RED, "Missing or invalid IMPORTER_PANEL_URL, IMPORTER_JOB or IMPORTER_TOKEN", False)
        return
    client = PanelClient(base, job, token)
    say_step(1, "Fetch import job")
    try:
        raw = client.fetch_job()
    except PanelError as exc:
        say_end("Import failed", RED, f"Could not fetch the import job: {redact(exc)}")
        return
    progress = Progress(client)
    state = ImportState("size")
    work = tempfile.mkdtemp(prefix="importer-")
    heartbeat = threading.Thread(target=progress.heartbeat_loop, daemon=True)
    successful = False
    failed = False
    try:
        payload = validate_payload(raw)
        state.verification = payload["verification"]
        heartbeat.start()
        progress.set_phase("installing")
        execute_import(payload, progress, state, work)
        progress.check_abort()
        capability_gap = payload["conn"]["protocol"] == "ftp"
        report = state.report(capability_gap)
        successful = report["verified"]
        error = summarize_outcome(report, capability_gap)
    except JobAborted:
        say_end("Import cancelled", YELLOW, "Stopped from the panel")
        return
    except (ImporterError, ValueError, OSError, tarfile.TarError) as exc:
        error = redact(clean_label(str(exc), 400)) or "Import failed"
        failed = True
    except Exception as exc:
        error = redact(clean_label(f"Unexpected error: {exc}", 400))
        failed = True
    finally:
        progress.stop.set()
        remove_tree(work)
    if progress.aborted.is_set():
        say_end("Import cancelled", YELLOW, "Stopped from the panel")
        return
    if failed:
        report = failure_report(error, state.total_files, state.verification, state.source_changed)
    complete(client, successful, error, report, time.monotonic() - started, failed)


def outcome_line(successful, error, report, elapsed, failed):
    if successful:
        detail = f"{report['verified_files']} of {report['total_files']} files verified in {format_duration(elapsed)}"
        return "Import completed", GREEN, detail
    if failed:
        return "Import failed", RED, error
    detail = error or ""
    if detail.startswith(ISSUES_PREFIX):
        detail = detail[len(ISSUES_PREFIX):]
    return "Import finished with issues", YELLOW, detail


def complete(client, successful, error, report, elapsed=0, failed=False):
    body = {"successful": bool(successful), "error": error, "report": report}
    try:
        result = client.post_complete(body)
    except PanelError as exc:
        say_end("Could not confirm the import result", YELLOW, redact(exc))
        return
    if not isinstance(result, dict):
        say_end("Could not confirm the import result", YELLOW, "The panel returned an invalid response")
        return
    if result.get("ignored"):
        say_end("Import stopped", YELLOW, "The panel is no longer accepting updates for this job")
        return
    if result.get("status") == "verifying":
        say_end("Verifying checksums", YELLOW, "Check the Importer page for the final result")
        return
    say_end(*outcome_line(successful, error, report, elapsed, failed))
