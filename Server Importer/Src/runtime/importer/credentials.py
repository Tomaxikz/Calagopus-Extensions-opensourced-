import os

from .console import register_secret
from .errors import ImporterError
from .hostkeys import pick_preferred_key, scan_host_keys, select_host_keys
from .process import run_tool, summarize_error, write_private_file


def normalize_key_text(key):
    text = key.replace("\r\n", "\n").replace("\r", "\n").strip("\n")
    return text + "\n"


def obscure_secret(value):
    code, out, err = run_tool(["rclone", "obscure", "-"], input_data=value.encode("utf-8"), timeout=30)
    if code != 0:
        raise ImporterError("Could not prepare credentials: " + summarize_error(err))
    return out.strip()


class Credentials:
    def __init__(self, conn, work):
        self.work = work
        self.conn = conn
        self.key_path = None
        self.password_path = None
        self.obscured_password = None
        self.obscured_passphrase = None
        self.known_hosts = None
        self.fingerprint = None

    def prepare(self):
        conn = self.conn
        for secret in (conn["password"], conn["ssh_key"], conn["ssh_key_passphrase"]):
            register_secret(secret)
        if conn["protocol"] in ("sftp", "scp"):
            self.prepare_host_keys()
        if conn["auth_method"] == "ssh_key":
            self.prepare_key()
        elif conn["password"] and conn["protocol"] == "scp":
            self.password_path = os.path.join(self.work, "password")
            write_private_file(self.password_path, conn["password"] + "\n")
        if conn["protocol"] != "scp":
            if conn["password"] and conn["auth_method"] == "password":
                self.obscured_password = obscure_secret(conn["password"])
            if conn["ssh_key_passphrase"] and conn["auth_method"] == "ssh_key":
                self.obscured_passphrase = obscure_secret(conn["ssh_key_passphrase"])

    def prepare_host_keys(self):
        conn = self.conn
        keys = scan_host_keys(conn["host"], conn["port"], self.work)
        selected = select_host_keys(keys, conn["fingerprint"])
        self.fingerprint = pick_preferred_key(selected)["sha256"]
        self.known_hosts = os.path.join(self.work, "known_hosts")
        write_private_file(self.known_hosts, "\n".join(key["line"] for key in selected) + "\n")

    def prepare_key(self):
        conn = self.conn
        self.key_path = os.path.join(self.work, "id_key")
        write_private_file(self.key_path, normalize_key_text(conn["ssh_key"]))
        if conn["ssh_key_passphrase"] and conn["protocol"] == "scp":
            code, _, _ = run_tool(
                [
                    "ssh-keygen",
                    "-p",
                    "-N",
                    "",
                    "-P",
                    conn["ssh_key_passphrase"],
                    "-f",
                    self.key_path,
                ],
                timeout=30,
            )
            if code != 0:
                raise ImporterError("The SSH key passphrase is incorrect or the key is not supported")
