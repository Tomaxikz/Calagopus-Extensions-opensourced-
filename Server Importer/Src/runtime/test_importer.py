import json
import os
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import importer.console
import importer.constants
import importer.credentials
import importer.errors
import importer.formatting
import importer.hostkeys
import importer.job
import importer.localfs
import importer.parsing
import importer.paths
import importer.planning
import importer.report
import importer.validation

SHA = "SHA256:" + "A" * 43
MD5 = "MD5:" + ":".join(["ab"] * 16)


def file_entry(src, rel, size=10, mtime=1):
    return {"src": src, "rel": rel, "type": "file", "size": size, "mtime": mtime, "target": None, "mode": None}


def dir_entry(src, rel):
    return {"src": src, "rel": rel, "type": "directory", "size": 0, "mtime": None, "target": None, "mode": None}


def link_entry(src, rel, target):
    return {"src": src, "rel": rel, "type": "symlink", "size": 0, "mtime": None, "target": target, "mode": None}


def valid_payload(**overrides):
    payload = {
        "job": "12345678-aaaa",
        "protocol": "sftp",
        "auth_method": "password",
        "host": "93.184.216.34",
        "host_name": "example.com",
        "port": 22,
        "username": "user",
        "password": "secret",
        "ssh_key": None,
        "ssh_key_passphrase": None,
        "host_key_fingerprint": None,
        "source_path": "/home/user",
        "destination_path": "/",
        "selected_items": None,
        "retry_paths": None,
        "wipe": False,
        "progress_mode": "scan",
        "disk_limit_bytes": 0,
        "symlink_mode": "safe",
        "verification": "size",
        "allow_private_hosts": False,
        "transfer_settings": {"transfers": 99, "checkers": 0, "sftp_chunk_size": "1Mi"},
    }
    payload.update(overrides)
    return payload


class PathTests(unittest.TestCase):
    def test_normalize(self):
        self.assertEqual(importer.paths.normalize_path(""), "/")
        self.assertEqual(importer.paths.normalize_path("a//b/./c/"), "/a/b/c")
        self.assertEqual(importer.paths.normalize_path("/"), "/")

    def test_rejects_traversal_and_control(self):
        for bad in ("/a/../b", "..", "/a\x00b", "/a\nb", "/" + "a" * 1100, 5):
            with self.assertRaises(ValueError):
                importer.paths.normalize_path(bad)

    def test_safe_rel(self):
        self.assertEqual(importer.paths.safe_rel("a/b"), "a/b")
        for bad in ("", "/a", "a//b", "a/../b", "a/./b"):
            with self.assertRaises(ValueError):
                importer.paths.safe_rel(bad)

    def test_join_helpers(self):
        self.assertEqual(importer.paths.join_rel("a/b", "", "/c/"), "a/b/c")
        self.assertEqual(importer.paths.join_rel("", ""), "")
        self.assertEqual(importer.paths.join_abs("/", "x"), "/x")
        self.assertEqual(importer.paths.join_abs("/a", "x/y"), "/a/x/y")
        self.assertEqual(importer.paths.relative_to_root("/", "/a/b"), "a/b")
        self.assertEqual(importer.paths.relative_to_root("/r", "/r/a"), "a")
        self.assertEqual(importer.paths.relative_to_root("/r", "/r"), "")


class CredentialTests(unittest.TestCase):
    def test_password_file_is_only_written_for_sshpass(self):
        for protocol in ("ftp", "sftp", "scp"):
            with self.subTest(protocol=protocol), tempfile.TemporaryDirectory() as work:
                conn = valid_payload(protocol=protocol)
                creds = importer.credentials.Credentials(conn, work)
                with patch.object(creds, "prepare_host_keys"), patch.object(
                    importer.credentials, "obscure_secret", return_value="obscured"
                ):
                    creds.prepare()
                if protocol == "scp":
                    with open(creds.password_path) as handle:
                        self.assertEqual(handle.read(), conn["password"] + "\n")
                    self.assertIsNone(creds.obscured_password)
                else:
                    self.assertEqual(os.listdir(work), [])
                    self.assertEqual(creds.obscured_password, "obscured")


class FingerprintTests(unittest.TestCase):
    def test_normalize(self):
        self.assertEqual(importer.hostkeys.normalize_fingerprint("sha256:" + "A" * 43 + "="), SHA)
        self.assertEqual(importer.hostkeys.normalize_fingerprint(MD5.upper().replace("MD5", "md5")), MD5)

    def test_invalid(self):
        for bad in ("", "SHA1:abc", "SHA256:short", "MD5:zz", None):
            with self.assertRaises(ValueError):
                importer.hostkeys.normalize_fingerprint(bad)

    def test_match(self):
        self.assertTrue(importer.hostkeys.fingerprints_match(SHA, [MD5, "SHA256:" + "A" * 43]))
        self.assertFalse(importer.hostkeys.fingerprints_match(SHA, [MD5]))
        self.assertTrue(importer.hostkeys.fingerprints_match(MD5, [MD5]))

    def test_parse_keygen(self):
        line = "256 SHA256:abcDEF123+/ 1.2.3.4 (ED25519)"
        self.assertEqual(importer.hostkeys.parse_keygen_fingerprint(line), "SHA256:abcDEF123+/")
        self.assertIsNone(importer.hostkeys.parse_keygen_fingerprint("garbage"))

    def test_select_host_keys(self):
        keys = [
            {"type": "ssh-rsa", "sha256": "SHA256:" + "B" * 43, "md5": MD5, "line": "r"},
            {"type": "ssh-ed25519", "sha256": SHA, "md5": "", "line": "e"},
        ]
        self.assertEqual(len(importer.hostkeys.select_host_keys(keys, None)), 2)
        self.assertEqual([k["line"] for k in importer.hostkeys.select_host_keys(keys, SHA)], ["e"])
        self.assertEqual([k["line"] for k in importer.hostkeys.select_host_keys(keys, MD5)], ["r"])
        with self.assertRaises(importer.errors.ImporterError):
            importer.hostkeys.select_host_keys(keys, "SHA256:" + "C" * 43)
        with self.assertRaises(importer.errors.ImporterError):
            importer.hostkeys.select_host_keys([], None)
        self.assertEqual(importer.hostkeys.pick_preferred_key(keys)["line"], "e")


class ReportTests(unittest.TestCase):
    def test_clean(self):
        report = importer.report.build_report(3, 3, [], [], False, "size", False)
        self.assertTrue(report["verified"])
        self.assertEqual(report["failed_count"], 0)
        self.assertFalse(report["truncated"])

    def test_ftp_never_verified(self):
        self.assertFalse(importer.report.build_report(3, 3, [], [], False, "size", True)["verified"])

    def test_source_changed_and_counts(self):
        issues = [
            importer.report.make_issue("/a", "x", True),
            importer.report.make_issue("/b", "y", False, "skipped"),
        ]
        report = importer.report.build_report(3, 2, issues, ["/a", "/a"], True, "checksum", False)
        self.assertFalse(report["verified"])
        self.assertEqual(report["failed_count"], 1)
        self.assertEqual(report["skipped_count"], 1)
        self.assertEqual(report["retry_paths"], ["/a"])
        self.assertTrue(report["source_changed"])
        self.assertEqual(report["issues"][0], {"path": "/a", "reason": "x", "retryable": True})

    def test_unverified_files(self):
        self.assertFalse(importer.report.build_report(3, 2, [], [], False, "size", False)["verified"])

    def test_caps(self):
        issues = [importer.report.make_issue(f"/{i}", "r") for i in range(1500)]
        retry = [f"/{i}" for i in range(12000)]
        report = importer.report.build_report(10, 0, issues, retry, False, "size", False)
        self.assertEqual(len(report["issues"]), 1000)
        self.assertEqual(len(report["retry_paths"]), 10000)
        self.assertTrue(report["truncated"])

    def test_failure_report(self):
        report = importer.report.failure_report("boom", 5, "size")
        self.assertFalse(report["verified"])
        self.assertEqual(report["issues"], [{"path": "/", "reason": "boom", "retryable": False}])
        self.assertEqual(report["verified_files"], 0)
        json.dumps(report)

    def test_summarize(self):
        report = importer.report.build_report(1, 1, [], [], False, "size", True)
        self.assertIn("FTP", importer.report.summarize_outcome(report, True))
        ok = importer.report.build_report(1, 1, [], [], False, "size", False)
        self.assertIsNone(importer.report.summarize_outcome(ok, False))


class PlanTests(unittest.TestCase):
    def info(self, root, selected, root_entry, entries):
        return {"root": root, "selected": selected, "root_entry": root_entry, "entries": entries}

    def test_directory_source_maps_to_destination(self):
        infos = [
            self.info(
                "/home/u",
                False,
                dir_entry("/home/u", ""),
                [dir_entry("/home/u/a", "a"), file_entry("/home/u/a/f", "a/f")],
            )
        ]
        items, issues, root_map = importer.planning.plan_destinations(infos, "/srv")
        self.assertEqual(issues, [])
        self.assertEqual([i["dst"] for i in items], ["srv", "srv/a", "srv/a/f"])
        self.assertEqual(root_map, [("/home/u", "srv")])

    def test_selected_items_use_basename(self):
        infos = [
            self.info("/data/x", True, dir_entry("/data/x", ""), [file_entry("/data/x/f", "f")]),
            self.info("/data/y.txt", True, file_entry("/data/y.txt", ""), []),
        ]
        items, _, _ = importer.planning.plan_destinations(infos, "/")
        self.assertEqual(sorted(i["dst"] for i in items), ["x", "x/f", "y.txt"])

    def test_selected_items_keep_path_under_source(self):
        infos = [
            self.info("/server.jar", True, file_entry("/server.jar", ""), []),
            self.info("/plugins/a.jar", True, file_entry("/plugins/a.jar", ""), []),
            self.info("/world/region", True, dir_entry("/world/region", ""), [file_entry("/world/region/r.mca", "r.mca")]),
        ]
        items, issues, root_map = importer.planning.plan_destinations(infos, "/srv", "/")
        self.assertEqual(issues, [])
        self.assertEqual(
            sorted(i["dst"] for i in items),
            ["srv/plugins/a.jar", "srv/server.jar", "srv/world/region", "srv/world/region/r.mca"],
        )
        units = importer.planning.build_units(infos, items, False, set(), root_map)
        self.assertEqual([u["local"] for u in units], ["srv", "srv/plugins", "srv/world/region"])

    def test_selected_items_same_name_in_two_folders(self):
        infos = [
            self.info("/a/config.yml", True, file_entry("/a/config.yml", ""), []),
            self.info("/b/config.yml", True, file_entry("/b/config.yml", ""), []),
        ]
        items, issues, _ = importer.planning.plan_destinations(infos, "/", "/")
        self.assertEqual(issues, [])
        self.assertEqual(sorted(i["dst"] for i in items), ["a/config.yml", "b/config.yml"])

    def test_selected_items_in_one_folder_stay_flat(self):
        infos = [
            self.info("/data/x", True, dir_entry("/data/x", ""), [file_entry("/data/x/f", "f")]),
            self.info("/data/y.txt", True, file_entry("/data/y.txt", ""), []),
        ]
        items, _, _ = importer.planning.plan_destinations(infos, "/", "/data")
        self.assertEqual(sorted(i["dst"] for i in items), ["x", "x/f", "y.txt"])

    def test_root_collision_is_fatal(self):
        infos = [
            self.info("/a/x", True, dir_entry("/a/x", ""), []),
            self.info("/b/x", True, dir_entry("/b/x", ""), []),
        ]
        with self.assertRaises(importer.errors.ImporterError):
            importer.planning.plan_destinations(infos, "/")

    def test_entry_collision_and_reserved(self):
        infos = [
            self.info(
                "/r",
                False,
                dir_entry("/r", ""),
                [
                    file_entry("/r/a", "a"),
                    file_entry("/r/a2", "a2"),
                    {"src": "/r/sock", "rel": "sock", "type": "other", "size": 0, "mtime": 0, "target": None, "mode": None},
                    file_entry("/r/.server-importer-stage-x", ".server-importer-stage-x"),
                ],
            )
        ]
        items, issues, _ = importer.planning.plan_destinations(infos, "/")
        self.assertEqual(sorted(i["dst"] for i in items), ["a", "a2"])
        self.assertEqual(sorted(i["kind"] for i in issues), ["ignored", "skipped"])

    def test_file_dir_collision(self):
        infos = [
            self.info(
                "/r",
                False,
                dir_entry("/r", ""),
                [dir_entry("/r/a", "a")],
            ),
            self.info("/other/a", True, file_entry("/other/a", ""), []),
        ]
        items, issues, _ = importer.planning.plan_destinations(infos, "/")
        self.assertEqual(len(items), 1)
        self.assertEqual(len(issues), 1)


class SymlinkTests(unittest.TestCase):
    def build(self, mode, link_target):
        infos = [
            {
                "root": "/r",
                "selected": False,
                "root_entry": dir_entry("/r", ""),
                "entries": [
                    dir_entry("/r/d", "d"),
                    file_entry("/r/d/file", "d/file"),
                    link_entry("/r/d/link", "d/link", link_target),
                ],
            }
        ]
        items, _, root_map = importer.planning.plan_destinations(infos, "/dest")
        return importer.planning.apply_symlink_policy(items, mode, root_map)

    def test_safe_keeps_inside_links_as_relative(self):
        items, issues = self.build("safe", "file")
        link = [i for i in items if i["type"] == "symlink"][0]
        self.assertEqual(issues, [])
        self.assertEqual(link["link"], "file")

    def test_safe_absolute_inside(self):
        items, issues = self.build("safe", "/r/d/file")
        link = [i for i in items if i["type"] == "symlink"][0]
        self.assertEqual(link["link"], "file")
        self.assertEqual(issues, [])

    def test_safe_skips_outside(self):
        for target in ("/etc/passwd", "../../etc", "../../../x"):
            items, issues = self.build("safe", target)
            self.assertFalse([i for i in items if i["type"] == "symlink"])
            self.assertEqual(len(issues), 1)
            self.assertEqual(issues[0]["kind"], "skipped")

    def test_safe_skips_missing_target(self):
        items, issues = self.build("safe", "missing")
        self.assertEqual(len(issues), 1)
        self.assertFalse([i for i in items if i["type"] == "symlink"])

    def test_skip_mode(self):
        items, issues = self.build("skip", "file")
        self.assertFalse([i for i in items if i["type"] == "symlink"])
        self.assertEqual(len(issues), 1)

    def test_relative_up_link(self):
        infos = [
            {
                "root": "/r",
                "selected": False,
                "root_entry": dir_entry("/r", ""),
                "entries": [
                    file_entry("/r/top", "top"),
                    dir_entry("/r/d", "d"),
                    link_entry("/r/d/up", "d/up", "../top"),
                ],
            }
        ]
        items, _, root_map = importer.planning.plan_destinations(infos, "/")
        kept, issues = importer.planning.apply_symlink_policy(items, "safe", root_map)
        link = [i for i in kept if i["type"] == "symlink"][0]
        self.assertEqual(link["link"], "../top")
        self.assertEqual(issues, [])

    def test_chain_to_skipped_link_is_skipped(self):
        infos = [
            {
                "root": "/r",
                "selected": False,
                "root_entry": dir_entry("/r", ""),
                "entries": [
                    link_entry("/r/a", "a", "/etc/passwd"),
                    link_entry("/r/b", "b", "a"),
                ],
            }
        ]
        items, _, root_map = importer.planning.plan_destinations(infos, "/")
        kept, issues = importer.planning.apply_symlink_policy(items, "safe", root_map)
        self.assertFalse([i for i in kept if i["type"] == "symlink"])
        self.assertEqual(len(issues), 2)

    def test_filter_retry(self):
        items = [
            {"type": "directory", "dst": "a", "src": "/a"},
            {"type": "directory", "dst": "z", "src": "/z"},
            {"type": "file", "dst": "a/f", "src": "/a/f"},
            {"type": "file", "dst": "a/g", "src": "/a/g"},
        ]
        state = importer.report.ImportState("size")
        kept = importer.planning.filter_retry(items, ["/a/f", "/missing", "/z"], state)
        self.assertEqual(state.retry_paths, ["/missing"])
        self.assertFalse(state.report(False)["verified"])
        self.assertEqual([i["dst"] for i in kept], ["a", "z", "a/f"])


class UnitTests(unittest.TestCase):
    def test_units(self):
        infos = [
            {
                "root": "/r",
                "selected": False,
                "root_entry": dir_entry("/r", ""),
                "entries": [file_entry("/r/a", "a")],
            },
            {"root": "/x/y.txt", "selected": True, "root_entry": file_entry("/x/y.txt", ""), "entries": []},
        ]
        items, _, root_map = importer.planning.plan_destinations(infos, "/d")
        units = importer.planning.build_units(infos, items, False, set(), root_map)
        self.assertEqual(units[0]["base"], "/r")
        self.assertEqual(units[0]["local"], "d")
        self.assertTrue(units[0]["wholesale"])
        self.assertEqual(units[1]["base"], "/x")
        self.assertEqual(units[1]["local"], "d")
        self.assertEqual(units[1]["files"][0][0], "y.txt")
        retry_units = importer.planning.build_units(infos, items, True, set(), root_map)
        self.assertFalse(retry_units[0]["wholesale"])


class InventoryTests(unittest.TestCase):
    def test_compare(self):
        old = [file_entry("/a", "a"), file_entry("/b", "b"), link_entry("/l", "l", "a")]
        new = [file_entry("/a", "a", size=11), link_entry("/l", "l", "b"), file_entry("/n", "n")]
        changes = importer.report.compare_inventory(old, new, True)
        reasons = {src: reason for src, _, reason in changes}
        self.assertIn("/a", reasons)
        self.assertIn("/b", reasons)
        self.assertIn("/l", reasons)
        self.assertIn("/n", reasons)
        self.assertEqual(len(importer.report.compare_inventory(old, new, False)), 3)
        self.assertEqual(importer.report.compare_inventory(old, old, True), [])

    def test_parse_find_output(self):
        data = b"f\x005\x001700000000.5\x00644\x00/r/a b\x00\x00l\x000\x001700000001.0\x00777\x00/r/ln\x00a b\x00d\x004096\x001.0\x00755\x00/r/d\x00\x00"
        entries, bad = importer.parsing.parse_find_output(data, "/r")
        self.assertEqual(bad, [])
        self.assertEqual([e["rel"] for e in entries], ["a b", "ln", "d"])
        self.assertEqual(entries[0]["size"], 5)
        self.assertEqual(entries[0]["mode"], 0o644)
        self.assertEqual(entries[1]["target"], "a b")
        self.assertEqual(entries[2]["type"], "directory")
        self.assertEqual(entries[2]["size"], 0)

    def test_parse_find_output_bad_utf8(self):
        data = b"f\x001\x001.0\x00644\x00/r/\xff\x00\x00"
        entries, bad = importer.parsing.parse_find_output(data, "/r")
        self.assertEqual(entries, [])
        self.assertEqual(len(bad), 1)

    def test_parse_find_errors(self):
        errors = importer.parsing.parse_find_errors("find: '/r/x': Permission denied\nweird")
        self.assertEqual(errors[0], ("/r/x", "Permission denied"))
        self.assertEqual(errors[1], (None, "weird"))


class ParsingTests(unittest.TestCase):
    def test_stats_line(self):
        line = json.dumps(
            {
                "level": "notice",
                "msg": "x",
                "stats": {
                    "bytes": 100,
                    "totalBytes": 400,
                    "transfers": 2,
                    "totalTransfers": 5,
                    "speed": 12.5,
                    "errors": 0,
                    "transferring": [{"name": "dir/file.bin", "size": 9, "bytes": 3}],
                },
            }
        )
        stats, error = importer.parsing.parse_rclone_log(line)
        self.assertEqual(stats, (100, 2, "dir/file.bin"))
        self.assertIsNone(error)

    def test_error_line(self):
        line = json.dumps({"level": "error", "msg": "denied", "object": "a/b"})
        self.assertEqual(importer.parsing.parse_rclone_log(line), (None, ("a/b", "denied")))
        for other in ('{"level":"info","msg":"Copied"}', "not json", "[1,2]"):
            self.assertEqual(importer.parsing.parse_rclone_log(other), (None, None))

    def test_rclone_time(self):
        self.assertEqual(importer.parsing.parse_rclone_time("2024-01-02T03:04:05.123456789Z"), 1704164645)
        self.assertEqual(importer.parsing.parse_rclone_time("2024-01-02T04:04:05+01:00"), 1704164645)
        self.assertIsNone(importer.parsing.parse_rclone_time("nope"))
        self.assertIsNone(importer.parsing.parse_rclone_time(None))


class FormatTests(unittest.TestCase):
    def test_progress_line(self):
        self.assertEqual(
            importer.formatting.format_progress_line("transferring", "a/b", 5, 10, 1, 2), "5/10 Transferring: a/b"
        )
        self.assertEqual(
            importer.formatting.format_progress_line("verifying", None, 10, 10, 1, 4), "1/4 Verifying"
        )
        self.assertEqual(
            importer.formatting.format_progress_line("scanning", "x\ny", 0, -1, 7, -1), "3 Scanning: x y"
        )
        self.assertEqual(
            importer.formatting.format_progress_line("transferring", None, 0, 0, 2, 3), "2/3 Transferring"
        )

    def test_clean_label(self):
        self.assertTrue(importer.formatting.clean_label("x" * 500).startswith("..."))
        self.assertEqual(len(importer.formatting.clean_label("x" * 500)), 120)

    def test_format_bytes(self):
        self.assertEqual(importer.formatting.format_bytes(0), "0 B")
        self.assertEqual(importer.formatting.format_bytes(1536), "1.5 KiB")
        self.assertEqual(importer.formatting.format_bytes(-1), "?")

    def test_transfer_line(self):
        line = importer.console.strip_ansi(importer.formatting.format_transfer_line(512, 1024, 256, 1, 4))
        self.assertTrue(line.startswith(chr(0x2501) * importer.constants.BAR_WIDTH + "   50%"))
        self.assertIn("512 B of 1.0 KiB", line)
        self.assertIn("1/4 files", line)
        self.assertTrue(line.endswith("256 B/s"))

    def test_transfer_line_without_total(self):
        line = importer.console.strip_ansi(importer.formatting.format_transfer_line(2048, -1, 0, 9, 4))
        self.assertEqual(line, "2.0 KiB  4/4 files")

    def test_bar_fills_with_progress(self):
        block = chr(0x2501)
        green = "\x1b[32m"
        self.assertNotIn(green, importer.formatting.format_bar(0, 100))
        self.assertIn(green + block * (importer.constants.BAR_WIDTH // 2) + "\x1b[0m", importer.formatting.format_bar(50, 100))
        self.assertIn(green + block * importer.constants.BAR_WIDTH, importer.formatting.format_bar(500, 100))
        self.assertEqual(len(importer.console.strip_ansi(importer.formatting.format_bar(37, 100))), importer.constants.BAR_WIDTH)

    def test_duration(self):
        self.assertEqual(importer.formatting.format_duration(42.9), "42s")
        self.assertEqual(importer.formatting.format_duration(125), "2m 05s")
        self.assertEqual(importer.formatting.format_duration(3725), "1h 02m")

    def test_outcome_line(self):
        report = {"verified_files": 3, "total_files": 3}
        self.assertEqual(
            importer.job.outcome_line(True, None, report, 61, False),
            ("Import completed", importer.console.GREEN, "3 of 3 files verified in 1m 01s"),
        )
        self.assertEqual(
            importer.job.outcome_line(False, "Import finished with issues: 2 failed", report, 5, False),
            ("Import finished with issues", importer.console.YELLOW, "2 failed"),
        )
        self.assertEqual(
            importer.job.outcome_line(False, "no route to host", report, 5, True),
            ("Import failed", importer.console.RED, "no route to host"),
        )

    def test_free_space(self):
        self.assertEqual(importer.localfs.required_free_space(0), 64 * 1024 * 1024)
        gib = 10 * 1024 ** 3
        self.assertEqual(importer.localfs.required_free_space(gib), gib + gib // 20)


class ValidationTests(unittest.TestCase):
    def test_valid_payload(self):
        parsed = importer.validation.validate_payload(valid_payload())
        self.assertEqual(parsed["conn"]["host"], "93.184.216.34")
        self.assertEqual(parsed["transfer"]["transfers"], 32)
        self.assertEqual(parsed["transfer"]["checkers"], 1)
        self.assertEqual(parsed["transfer"]["sftp_chunk_size"], "32Ki")
        self.assertIsNone(parsed["selected_items"] or None)

    def test_ftp_coercions(self):
        parsed = importer.validation.validate_payload(
            valid_payload(protocol="ftp", auth_method="ssh_key", symlink_mode="safe", verification="checksum", wipe=True)
        )
        self.assertEqual(parsed["conn"]["auth_method"], "password")
        self.assertEqual(parsed["symlink_mode"], "skip")
        self.assertEqual(parsed["verification"], "size")
        self.assertFalse(parsed["wipe"])

    def test_retry_disables_wipe(self):
        parsed = importer.validation.validate_payload(valid_payload(wipe=True, retry_paths=["/a"]))
        self.assertFalse(parsed["wipe"])
        self.assertEqual(parsed["retry_paths"], ["/a"])

    def test_invalid_values(self):
        cases = [
            {"protocol": "http"},
            {"port": 0},
            {"port": 70000},
            {"port": True},
            {"username": "-oProxyCommand=x"},
            {"username": ""},
            {"host": "a\nb"},
            {"source_path": "/a/../b"},
            {"destination_path": 5},
            {"selected_items": ["/a/../b"]},
            {"selected_items": "x"},
            {"verification": "md5"},
            {"symlink_mode": "teleport"},
            {"progress_mode": "x"},
            {"host_key_fingerprint": "nonsense"},
            {"auth_method": "ssh_key", "ssh_key": None},
            {"password": "bad\x00pw"},
        ]
        for override in cases:
            with self.assertRaises(ValueError, msg=str(override)):
                importer.validation.validate_payload(valid_payload(**override))

    def test_not_object(self):
        with self.assertRaises(ValueError):
            importer.validation.validate_payload([])

    def test_ssh_key_multiline_allowed(self):
        parsed = importer.validation.validate_payload(
            valid_payload(protocol="scp", auth_method="ssh_key", ssh_key="-----BEGIN-----\nabc\n-----END-----\n")
        )
        self.assertEqual(parsed["conn"]["auth_method"], "ssh_key")

    def test_selected_dedupe(self):
        parsed = importer.validation.validate_payload(valid_payload(selected_items=["/a", "/a/", "/b"]))
        self.assertEqual(parsed["selected_items"], ["/a", "/b"])

    def test_selected_nested_items_are_dropped(self):
        parsed = importer.validation.validate_payload(
            valid_payload(selected_items=["/world", "/world/region/r.mca", "/a.txt", "/a/b", "/plugins/x.jar"])
        )
        self.assertEqual(parsed["selected_items"], ["/world", "/a.txt", "/a/b", "/plugins/x.jar"])

    def test_connection_from_env(self):
        env = {
            "IMPORTER_PROTOCOL": "sftp",
            "IMPORTER_AUTH": "password",
            "IMPORTER_HOST": "93.184.216.34",
            "IMPORTER_PORT": "2222",
            "IMPORTER_USER": "u",
            "IMPORTER_PASSWORD": "p",
            "IMPORTER_SSH_KEY": "",
            "IMPORTER_FINGERPRINT": SHA,
        }
        conn = importer.validation.validate_connection(importer.validation.connection_from_env(env))
        self.assertEqual(conn["port"], 2222)
        self.assertEqual(conn["fingerprint"], SHA)
        self.assertIsNone(conn["ssh_key"])
        self.assertEqual(conn["host_name"], "93.184.216.34")


class HostTests(unittest.TestCase):
    def test_public(self):
        for address in ("93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"):
            self.assertTrue(importer.validation.is_public_address(address))

    def test_private(self):
        for address in ("127.0.0.1", "10.0.0.5", "192.168.1.1", "169.254.1.1", "::1", "fe80::1%eth0", "::ffff:10.0.0.1", "100.64.0.1"):
            self.assertFalse(importer.validation.is_public_address(address), address)

    def test_assert_host_allowed(self):
        importer.validation.assert_host_allowed("h", False, lambda host: ["93.184.216.34"])
        with self.assertRaises(importer.errors.ImporterError):
            importer.validation.assert_host_allowed("h", False, lambda host: ["93.184.216.34", "10.0.0.1"])
        importer.validation.assert_host_allowed("h", True, lambda host: ["10.0.0.1"])
        with self.assertRaises(importer.errors.ImporterError):
            importer.validation.assert_host_allowed("h", True, lambda host: [])

        def failing(host):
            raise OSError("nope")

        with self.assertRaises(importer.errors.ImporterError):
            importer.validation.assert_host_allowed("h", True, failing)


class RedactTests(unittest.TestCase):
    def test_redact(self):
        importer.console.SECRETS.clear()
        importer.console.register_secret("hunter2")
        importer.console.register_secret("-----BEGIN KEY-----\nabcdefghijkl\n-----END KEY-----")
        self.assertEqual(importer.console.redact("pw hunter2 key abcdefghijkl"), "pw *** key ***")
        importer.console.SECRETS.clear()


class FilesystemTests(unittest.TestCase):
    def test_remove_tree_does_not_follow_symlinks(self):
        with tempfile.TemporaryDirectory() as tmp:
            outside = os.path.join(tmp, "outside")
            os.mkdir(outside)
            with open(os.path.join(outside, "keep"), "w") as handle:
                handle.write("x")
            victim = os.path.join(tmp, "victim")
            os.makedirs(os.path.join(victim, "sub"))
            try:
                os.symlink(outside, os.path.join(victim, "sub", "link"))
            except (OSError, NotImplementedError):
                self.skipTest("symlinks unavailable")
            importer.localfs.remove_tree(victim)
            self.assertFalse(os.path.exists(victim))
            self.assertTrue(os.path.exists(os.path.join(outside, "keep")))

    def test_ensure_real_dirs_rejects_symlink(self):
        with tempfile.TemporaryDirectory() as tmp:
            os.mkdir(os.path.join(tmp, "real"))
            self.assertEqual(importer.localfs.ensure_real_dirs(tmp, "real/new"), os.path.join(tmp, "real", "new"))
            try:
                os.symlink(os.path.join(tmp, "real"), os.path.join(tmp, "link"))
            except (OSError, NotImplementedError):
                self.skipTest("symlinks unavailable")
            with self.assertRaises(importer.errors.ImporterError):
                importer.localfs.ensure_real_dirs(tmp, "link/x")


class ChecksumQuotaTests(unittest.TestCase):
    def test_hashsum_parse(self):
        out = "d41d8cd98f00b204e9800998ecf8427e  a/b c.txt\nUNSUPPORTED  x\n"
        parsed = importer.parsing.parse_hashsum_output(out, "/r", 32)
        self.assertEqual(parsed, {"/r/a/b c.txt": "d41d8cd98f00b204e9800998ecf8427e"})

    def test_record_checksums_cap(self):
        state = importer.report.ImportState("checksum")
        entries = [
            {"path": f"p{i}", "source": f"/s{i}", "md5": "0" * 32}
            for i in range(importer.constants.MAX_CHECKSUMS + 3)
        ]
        state.record_checksums(entries)
        report = state.report(False)
        self.assertEqual(len(report["checksums"]), importer.constants.MAX_CHECKSUMS)
        self.assertTrue(report["truncated"])
        self.assertEqual(report["failed_count"], 3)
        self.assertEqual(report["issues"][0]["reason"], "checksum list truncated")
        self.assertFalse(report["issues"][0]["retryable"])

    def test_report_has_checksums_key(self):
        self.assertEqual(importer.report.build_report(0, 0, [], [], False, "size", False)["checksums"], [])

    def test_quota(self):
        importer.localfs.check_quota(0, 10 ** 12, 10 ** 12)
        importer.localfs.check_quota(10 * 1024 ** 3, 1024 ** 3, 1024 ** 3)
        with self.assertRaises(importer.errors.ImporterError) as ctx:
            importer.localfs.check_quota(1024 ** 3, 900 * 1024 ** 2, 100 * 1024 ** 2)
        self.assertIn("Not enough disk quota", str(ctx.exception))

    def test_directory_usage_counts_unrelated_files_with_stage_prefix(self):
        with tempfile.TemporaryDirectory() as tmp:
            os.mkdir(os.path.join(tmp, "d"))
            with open(os.path.join(tmp, "d", "f"), "wb") as handle:
                handle.write(b"x" * 100)
            os.mkdir(os.path.join(tmp, importer.constants.STAGE_PREFIX + "abc"))
            with open(os.path.join(tmp, importer.constants.STAGE_PREFIX + "abc", "g"), "wb") as handle:
                handle.write(b"x" * 500)
            self.assertEqual(importer.localfs.directory_usage(tmp), 600)

    def test_payload_disk_limit_and_ignored_consistency(self):
        parsed = importer.validation.validate_payload(valid_payload(disk_limit_bytes=5368709120, source_consistency="bogus"))
        self.assertEqual(parsed["disk_limit_bytes"], 5368709120)
        self.assertNotIn("source_consistency", parsed)
        self.assertEqual(importer.validation.validate_payload(valid_payload())["disk_limit_bytes"], 0)


class FakeProgress:
    def check_abort(self):
        pass

    def update(self, **fields):
        pass


class FakeRemote:
    def __init__(self, links, trees):
        self.links = links
        self.trees = trees

    def resolve(self, path):
        return self.links.get(path)

    def stat(self, path):
        if path not in self.trees:
            return None
        if self.trees[path] is None:
            return file_entry(path, "")
        return dir_entry(path, "")

    def walk(self, root, progress):
        return list(self.trees[root]), []


class ExternalLinkTests(unittest.TestCase):
    def plan(self, entries, links, trees):
        infos = [{"root": "/srv", "selected": False, "root_entry": dir_entry("/srv", ""), "entries": entries}]
        state = importer.report.ImportState("size")
        reasons = importer.planning.expand_external_links(FakeRemote(links, trees), infos, "/", "/srv", state, FakeProgress())
        items, issues, root_map = importer.planning.plan_destinations(infos, "/", "/srv")
        items, link_issues = importer.planning.apply_symlink_policy(items, "follow", root_map, reasons)
        return infos, items, issues + link_issues

    def test_external_folder_is_copied_in_place_of_the_link(self):
        entries = [file_entry("/srv/a.txt", "a.txt"), link_entry("/srv/maps", "maps", "/opt/shared/maps")]
        trees = {"/opt/shared/maps": [file_entry("/opt/shared/maps/one.dat", "one.dat")]}
        infos, items, issues = self.plan(entries, {"/srv/maps": "/opt/shared/maps"}, trees)
        placed = {item["dst"]: item["type"] for item in items}
        self.assertEqual(placed, {"a.txt": "file", "maps": "directory", "maps/one.dat": "file"})
        self.assertEqual(issues, [])
        self.assertEqual(infos[1]["root"], "/opt/shared/maps")

    def test_external_file_keeps_the_link_name(self):
        entries = [link_entry("/srv/config.yml", "config.yml", "/etc/app/real.yml")]
        infos, items, issues = self.plan(entries, {"/srv/config.yml": "/etc/app/real.yml"}, {"/etc/app/real.yml": None})
        self.assertEqual([(item["dst"], item["type"], item["src"]) for item in items], [("config.yml", "file", "/etc/app/real.yml")])
        units = importer.planning.build_units(infos, items, False, set(), [("/srv", ""), ("/etc/app/real.yml", "config.yml")])
        self.assertTrue(units[0]["rename"])
        self.assertEqual(units[0]["files"][0][0], "real.yml")

    def test_two_links_to_one_target_copy_it_once(self):
        entries = [link_entry("/srv/a", "a", "/opt/x"), link_entry("/srv/b", "b", "/opt/x")]
        trees = {"/opt/x": [file_entry("/opt/x/f", "f")]}
        infos, items, issues = self.plan(entries, {"/srv/a": "/opt/x", "/srv/b": "/opt/x"}, trees)
        self.assertEqual(len(infos), 2)
        link = [item for item in items if item["type"] == "symlink"]
        self.assertEqual([(item["dst"], item["link"]) for item in link], [("b", "a")])

    def test_broken_and_looping_links_are_skipped_with_a_reason(self):
        entries = [link_entry("/srv/gone", "gone", "/nope"), link_entry("/srv/up", "up", "/")]
        infos, items, issues = self.plan(entries, {"/srv/up": "/"}, {})
        self.assertEqual(len(infos), 1)
        reasons = {issue["path"]: issue["reason"] for issue in issues}
        self.assertEqual(reasons["/srv/gone"], "Symlink is broken or its target cannot be read")
        self.assertEqual(reasons["/srv/up"], "Symlink points to a folder that contains the import")

    def test_links_inside_a_copied_folder_are_followed_too(self):
        entries = [link_entry("/srv/data", "data", "/opt/data")]
        trees = {
            "/opt/data": [link_entry("/opt/data/more", "more", "/var/more"), link_entry("/opt/data/self", "self", ".")],
            "/var/more": [file_entry("/var/more/z", "z")],
        }
        links = {"/srv/data": "/opt/data", "/opt/data/more": "/var/more"}
        infos, items, issues = self.plan(entries, links, trees)
        placed = {item["dst"]: item["type"] for item in items}
        self.assertEqual(placed["data/more/z"], "file")
        self.assertEqual(placed["data/self"], "symlink")
        self.assertEqual(issues, [])

    def test_unreadable_target_gets_its_own_reason(self):
        items = [dict(link_entry("/r/l", "l", None), dst="l", root_idx=0, link=None)]
        kept, issues = importer.planning.apply_symlink_policy(items, "safe", [("/r", "")])
        self.assertEqual(kept, [])
        self.assertEqual(issues[0]["reason"], "The source server does not say where this symlink points")

    def test_follow_mode_is_accepted(self):
        self.assertEqual(importer.validation.validate_payload(valid_payload(symlink_mode="follow"))["symlink_mode"], "follow")


if __name__ == "__main__":
    from test_transfers import ConnectionLimitTests, ProgressTests, ScpTransferTests, VerificationTests, WipeTests

    unittest.main()
