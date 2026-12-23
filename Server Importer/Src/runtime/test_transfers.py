import os
import shlex
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import importer.constants
import importer.credentials
import importer.errors
import importer.job
import importer.localfs
import importer.panel
import importer.rclone_remote
import importer.report
import importer.scp_remote
import importer.sftp_session
import importer.validation
import importer.verification


class ScpTransferTests(unittest.TestCase):
    def test_imports_each_name_of_a_hard_linked_file(self):
        with tempfile.TemporaryDirectory() as work:
            stage = os.path.join(work, "stage")
            os.mkdir(stage)
            source = os.path.join(work, "world save")
            with open(source, "wb") as handle:
                handle.write(b"world data")
            snapshot = os.path.join(work, "snapshot")
            os.link(source, snapshot)
            files = [
                (name, {"src": path, "dst": name})
                for name, path in [("world save", source), ("snapshot", snapshot)]
            ]
            remote = importer.scp_remote.ScpRemote(None, work)
            failures = {}
            with patch.object(remote, "command", side_effect=shlex.split), patch.object(importer.panel, "say_detail"):
                meter = importer.panel.TransferMeter(Mock(), 20, 2)
                remote.transfer([{"files": files}], stage, meter, failures)
            self.assertEqual((meter.base_bytes, meter.base_files), (20, 2))
            self.assertEqual(failures, {})
            for name, _ in files:
                with open(os.path.join(stage, name), "rb") as handle:
                    self.assertEqual(handle.read(), b"world data")


def rclone_remote(protocol, work, **settings):
    conn = {"protocol": protocol, "host": "203.0.113.5", "port": 22, "username": "u", "auth_method": "password"}
    creds = importer.credentials.Credentials(conn, work)
    creds.known_hosts = os.path.join(work, "known_hosts")
    return importer.rclone_remote.RcloneRemote(creds, importer.validation.validate_transfer_settings(settings), work)


def flag_value(flags, name):
    return flags[flags.index(name) + 1]


class ConnectionLimitTests(unittest.TestCase):
    def test_sftp_stays_under_connection_limit(self):
        with tempfile.TemporaryDirectory() as work:
            remote = rclone_remote("sftp", work, transfers=16, checkers=16, sftp_connections=8)
            flags = remote.transfer_flags()
            self.assertEqual(remote.env["RCLONE_CONFIG_SRC_CONNECTIONS"], "8")
            self.assertEqual(remote.env["RCLONE_CHECKERS"], "7")
            self.assertEqual(flag_value(flags, "--transfers"), "7")
            self.assertEqual(flag_value(flags, "--checkers"), "7")
            self.assertEqual(flag_value(flags, "--multi-thread-streams"), "0")
            self.assertIn("--check-first", flags)

    def test_sftp_keeps_lower_settings(self):
        with tempfile.TemporaryDirectory() as work:
            remote = rclone_remote("sftp", work, transfers=2, checkers=3, sftp_connections=8)
            flags = remote.transfer_flags()
            self.assertEqual(flag_value(flags, "--transfers"), "2")
            self.assertEqual(flag_value(flags, "--checkers"), "3")

    def test_ftp_is_not_limited(self):
        with tempfile.TemporaryDirectory() as work:
            remote = rclone_remote("ftp", work, transfers=16, checkers=16, multi_thread_streams=4)
            flags = remote.transfer_flags()
            self.assertNotIn("RCLONE_CONFIG_SRC_CONNECTIONS", remote.env)
            self.assertEqual(flag_value(flags, "--transfers"), "16")
            self.assertEqual(flag_value(flags, "--multi-thread-streams"), "4")
            self.assertNotIn("--check-first", flags)

    def test_connection_limit_is_clamped(self):
        self.assertEqual(importer.validation.validate_transfer_settings({})["sftp_connections"], 8)
        self.assertEqual(importer.validation.validate_transfer_settings({"sftp_connections": 1})["sftp_connections"], 2)
        self.assertEqual(importer.validation.validate_transfer_settings({"sftp_connections": 500})["sftp_connections"], 64)


class RecordingClient:
    def __init__(self):
        self.posts = []

    def post_progress(self, body):
        self.posts.append(body)
        return {"ok": True}


class ProgressTests(unittest.TestCase):
    def progress(self):
        client = RecordingClient()
        progress = importer.panel.Progress(client)
        progress.progress_file = None
        return client, progress

    def test_rejected_progress_stops_the_job(self):
        for code in (401, 403):
            client, progress = self.progress()
            client.post_progress = Mock(side_effect=importer.errors.PanelError(code, "revoked"))
            with self.assertRaises(importer.errors.JobAborted):
                progress.set_phase("transferring")
            progress.flush(force=True)
            client.post_progress.assert_called_once()

    def test_changed_phase_clears_the_previous_filename(self):
        client, progress = self.progress()
        progress.set_phase("transferring", "old")
        progress.set_phase("verifying")
        self.assertEqual(client.posts[-1]["current_file"], "")

    def test_unchanged_progress_is_not_sent_again(self):
        client, progress = self.progress()
        progress.update(processed_bytes=10)
        progress.flush(force=True)
        progress.last_flush -= importer.constants.PROGRESS_INTERVAL + 1
        progress.flush()
        self.assertEqual(len(client.posts), 1)
        progress.update(processed_bytes=20)
        progress.flush()
        self.assertEqual(len(client.posts), 2)
        self.assertEqual(client.posts[-1]["processed_bytes"], 20)

    def test_changes_wait_for_the_interval(self):
        client, progress = self.progress()
        progress.flush(force=True)
        progress.update(processed_bytes=5)
        progress.flush()
        self.assertEqual(len(client.posts), 1)

    def test_forced_progress_is_always_sent(self):
        client, progress = self.progress()
        progress.flush(force=True)
        progress.flush(force=True)
        self.assertEqual(len(client.posts), 2)

    def test_completion_waits_for_the_panel_verdict(self):
        client = Mock()
        for result, title in [
            ({"ok": True, "status": "verifying"}, "Verifying checksums"),
            ({"ignored": True}, "Import stopped"),
            (importer.errors.PanelError(503, "offline"), "Could not confirm the import result"),
        ]:
            with self.subTest(result=result), patch.object(importer.job, "say_end") as end:
                client.post_complete.side_effect = [result]
                importer.job.complete(client, True, None, {"verified_files": 1, "total_files": 1})
                self.assertEqual(end.call_args.args[0], title)

    def test_cancelled_sftp_scan_does_not_open_another_directory(self):
        session = importer.sftp_session.SftpSession(None)
        session.ensure = Mock()
        session.scan_dir = Mock()
        progress = Mock()
        progress.check_abort.side_effect = importer.errors.JobAborted
        with self.assertRaises(importer.errors.JobAborted):
            session.walk("/src", progress)
        session.scan_dir.assert_not_called()


class VerificationTests(unittest.TestCase):
    def test_only_matching_files_are_eligible_for_replacement(self):
        files = [
            {"src": f"/src/{name}", "dst": name, "size": 5, "type": "file"}
            for name in ("good", "corrupt", "missing")
        ]
        units = [{"files": [(item["dst"], item) for item in files]}]
        remote = Mock()
        digest = "5d41402abc4b2a76b9719d911017c592"
        remote.checksums.return_value = {"/src/good": digest.upper(), "/src/corrupt": digest}
        state = importer.report.ImportState("checksum")
        with tempfile.TemporaryDirectory() as stage:
            Path(stage, "good").write_bytes(b"hello")
            Path(stage, "corrupt").write_bytes(b"other")
            Path(stage, "missing").write_bytes(b"hello")
            ok = importer.verification.verify_stage(remote, units, files, stage, state, Mock(), {})
        self.assertEqual([item["dst"] for item in ok], ["good"])
        self.assertEqual(ok[0]["md5"], digest)
        self.assertEqual(state.retry_paths, ["/src/corrupt", "/src/missing"])

    def test_retry_paths_survive_the_stored_issue_limit(self):
        files = [
            {"src": f"/src/{name}", "dst": name, "size": 1, "type": "file"}
            for name in ("first", "second")
        ]
        state = importer.report.ImportState("size")
        with tempfile.TemporaryDirectory() as stage, patch.object(importer.report, "MAX_STORED_ISSUES", 1):
            verified = importer.verification.verify_stage(Mock(), [], files, stage, state, Mock(), {})

        report = state.report(False)
        self.assertEqual(verified, [])
        self.assertEqual(report["failed_count"], 2)
        self.assertEqual(len(report["issues"]), 1)
        self.assertTrue(report["truncated"])
        self.assertEqual(report["retry_paths"], ["/src/first", "/src/second"])

    def test_unavailable_source_checksum_is_retryable(self):
        item = {"src": "/source/file", "dst": "file"}
        remote = Mock()
        remote.checksums.side_effect = importer.errors.ImporterError("disconnected")
        state = importer.report.ImportState("checksum")
        ok = importer.verification.verify_checksums(remote, [{"files": [("file", item)]}], "/", [item], state, Mock())
        self.assertEqual(ok, [])
        self.assertEqual(state.retry_paths, ["/source/file"])
        self.assertIn("disconnected", state.issues[0]["reason"])

    def test_changed_or_removed_roots_cannot_replace_the_destination(self):
        original = [
            {"src": name, "type": "file", "size": 10, "mtime": 1}
            for name in ("/gone", "/changed", "/unchanged")
        ]
        infos = [{"root": item["src"], "selected": True, "root_entry": item, "entries": []} for item in original]
        remote = Mock()
        remote.stat.side_effect = [None, dict(original[1], mtime=2), original[2]]
        state = importer.report.ImportState("size")
        with patch.object(importer.job, "say_detail"):
            safe = importer.job.recheck_source(remote, infos, original, state, False, Mock())
        self.assertEqual(safe, [original[2]])
        self.assertTrue(state.source_changed)
        self.assertEqual(state.retry_paths, ["/gone", "/changed"])


class WipeTests(unittest.TestCase):
    def build(self, base):
        for name in ("old/deep", "shared/inner", "data/mounted/x", ".trash"):
            os.makedirs(os.path.join(base, name))
        for name in ("old/deep/a", "shared/inner/keep.txt", "data/mounted/x/keep.txt", "data/gone.txt", "top.txt"):
            with open(os.path.join(base, name), "w") as handle:
                handle.write("x")

    def test_wipe_requires_an_active_job(self):
        for response in ({"ignored": True}, {}, importer.errors.PanelError(503, "unavailable")):
            client = Mock()
            if isinstance(response, Exception):
                client.post_progress.side_effect = response
            else:
                client.post_progress.return_value = response
            progress = importer.panel.Progress(client)
            progress.progress_file = None
            with patch.object(importer.job, "wipe_server_dir") as wipe:
                with self.assertRaises((importer.errors.JobAborted, importer.errors.PanelError)):
                    importer.job.wipe_if_ready("stage", importer.report.ImportState("size"), progress, 1)
                wipe.assert_not_called()

    def test_only_owned_staging_directories_are_cleaned(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(importer.localfs, "SERVER_DIR", tmp):
            personal = Path(tmp, importer.constants.STAGE_PREFIX + "personal")
            personal.mkdir()
            (personal / "data").write_text("keep")
            stale = Path(tmp, importer.constants.STAGE_PREFIX + "leftover")
            stale.mkdir()
            (stale / ".importer-stage").touch()
            (stale / "files").mkdir()
            importer.localfs.cleanup_stale_stages()
            self.assertFalse(stale.exists())
            self.assertEqual((personal / "data").read_text(), "keep")

    def test_failed_symlink_creation_preserves_the_original_file(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(importer.localfs, "SERVER_DIR", tmp):
            original = Path(tmp, "world")
            original.write_text("keep")
            with importer.localfs.staging_directory() as (stage, _):
                with patch("os.symlink", side_effect=OSError("unsupported")), self.assertRaises(OSError):
                    importer.localfs.promote_symlink(stage, "world", "elsewhere")
            self.assertEqual(original.read_text(), "keep")

    def test_wipe_leaves_mount_points_alone(self):
        with tempfile.TemporaryDirectory() as base:
            self.build(base)
            mounts = {os.path.join(base, ".trash"), os.path.join(base, "shared"), os.path.join(base, "data/mounted")}
            failures, kept = importer.localfs.wipe_server_dir({"stage"}, base, mounts)
            self.assertEqual(failures, [])
            self.assertEqual(kept, [".trash", "data/mounted", "shared"])
            left = sorted(
                os.path.relpath(os.path.join(root, name), base)
                for root, dirs, files in os.walk(base)
                for name in dirs + files
            )
            self.assertEqual(
                left,
                [".trash", "data", "data/mounted", "data/mounted/x", "data/mounted/x/keep.txt", "shared", "shared/inner", "shared/inner/keep.txt"],
            )

    def test_wipe_without_mounts_clears_everything(self):
        with tempfile.TemporaryDirectory() as base:
            self.build(base)
            failures, kept = importer.localfs.wipe_server_dir(set(), base, set())
            self.assertEqual((failures, kept), ([], []))
            self.assertEqual(os.listdir(base), [])

    def test_mount_points_are_read_from_mountinfo(self):
        with tempfile.TemporaryDirectory() as work:
            source = os.path.join(work, "mountinfo")
            with open(source, "w") as handle:
                handle.write("36 35 0:30 / /mnt/server rw - btrfs /dev/x rw\n")
                handle.write("37 36 0:30 /t /mnt/server/.trash rw - btrfs /dev/x rw\n")
                handle.write("38 36 0:31 / /mnt/server/my\\040maps rw - ext4 /dev/y rw\n")
                handle.write("39 35 0:32 / /mnt/install rw - tmpfs tmpfs rw\n")
            self.assertEqual(
                importer.localfs.mount_points_under("/mnt/server", source), {"/mnt/server/.trash", "/mnt/server/my maps"}
            )

    def test_special_files_do_not_count_as_issues(self):
        report = importer.report.build_report(2, 2, [], [], False, "size", False)
        self.assertTrue(report["verified"])
