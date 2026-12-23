import os

from .constants import FINGERPRINT_RE, KEY_PREFERENCE, KEYGEN_FP_RE
from .errors import ImporterError
from .process import run_tool, summarize_error


def normalize_fingerprint(value):
    if not isinstance(value, str):
        raise ValueError("fingerprint must be a string")
    text = value.strip()
    if not FINGERPRINT_RE.match(text):
        raise ValueError("invalid host key fingerprint")
    algo, _, rest = text.partition(":")
    if algo.upper() == "SHA256":
        return "SHA256:" + rest.rstrip("=")
    return "MD5:" + rest.lower()


def fingerprints_match(pin, observed):
    wanted = normalize_fingerprint(pin)
    for candidate in observed:
        try:
            if normalize_fingerprint(candidate) == wanted:
                return True
        except ValueError:
            continue
    return False


def parse_keygen_fingerprint(line):
    match = KEYGEN_FP_RE.search(line)
    if not match:
        return None
    return match.group(1) + ":" + match.group(2)


def key_rank(key_type):
    for index, prefix in enumerate(KEY_PREFERENCE):
        if key_type.startswith(prefix):
            return index
    return len(KEY_PREFERENCE)


def pick_preferred_key(keys):
    return sorted(keys, key=lambda key: key_rank(key["type"]))[0]


def select_host_keys(keys, pin):
    if not keys:
        raise ImporterError("The server did not present any SSH host keys")
    if not pin:
        return list(keys)
    matching = [key for key in keys if fingerprints_match(pin, [key["sha256"], key["md5"]])]
    if not matching:
        observed = pick_preferred_key(keys)["sha256"]
        raise ImporterError(
            "Host key fingerprint does not match the pinned fingerprint (server presented "
            + observed
            + ")"
        )
    return matching


def scan_host_keys(host, port, work):
    code, out, err = run_tool(
        ["ssh-keyscan", "-T", "15", "-p", str(port), "-t", "ed25519,ecdsa,rsa", host], timeout=60
    )
    lines = [line for line in out.splitlines() if line.strip() and not line.startswith("#")]
    if not lines:
        detail = summarize_error(err, "")
        if not detail:
            raise ImporterError(
                f"The import container got no answer from {host}:{port}. "
                "Check that the node's containers can connect to that address"
            )
        raise ImporterError("Could not read the SSH host key from the server: " + detail)
    path = os.path.join(work, "scanned_keys")
    with open(path, "w", newline="\n") as handle:
        handle.write("\n".join(lines) + "\n")
    _, sha_out, _ = run_tool(["ssh-keygen", "-lf", path], timeout=30)
    _, md5_out, _ = run_tool(["ssh-keygen", "-E", "md5", "-lf", path], timeout=30)
    sha_list = [parse_keygen_fingerprint(line) for line in sha_out.splitlines() if line.strip()]
    md5_list = [parse_keygen_fingerprint(line) for line in md5_out.splitlines() if line.strip()]
    keys = []
    for index, line in enumerate(lines):
        fields = line.split()
        if len(fields) < 3 or index >= len(sha_list) or not sha_list[index]:
            continue
        keys.append(
            {
                "line": line,
                "type": fields[1],
                "sha256": normalize_fingerprint(sha_list[index]),
                "md5": normalize_fingerprint(md5_list[index]) if index < len(md5_list) and md5_list[index] else "",
            }
        )
    return keys
