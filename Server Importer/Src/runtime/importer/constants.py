import re


SERVER_DIR = "/mnt/server"
STAGE_PREFIX = ".server-importer-stage-"
API_PREFIX = "/api/extensions/dev.tomaxikz.serverimporter/installer/jobs/"
MAX_PATH = 1024
MAX_SELECTED = 10000
MAX_ISSUES = 1000
MAX_RETRY_PATHS = 10000
MAX_CHECKSUMS = 20000
MAX_STORED_ISSUES = 50000
MAX_ENTRIES = 2000000
MAX_DEPTH = 64
MIN_FREE_MARGIN = 64 * 1024 * 1024
PROGRESS_INTERVAL = 3.0
HEARTBEAT_INTERVAL = 15.0
HEARTBEAT_CHECK = 5.0
CONSOLE_INTERVAL = 5.0
STALL_NOTICE = 30.0
BAR_WIDTH = 28
WRAP_WIDTH = 76
CHUNK = 1024 * 1024

PROTOCOLS = ("sftp", "ftp", "scp")
AUTH_METHODS = ("password", "ssh_key")
PROGRESS_MODES = ("live", "scan")
SYMLINK_MODES = ("safe", "follow", "skip")
SFTP_WALKERS = 4
SFTP_TIMEOUT = 120
MAX_LINK_ROOTS = 500
LINK_HOPS = 16
VERIFICATION_MODES = ("size", "checksum")
CHUNK_SIZES = ("32Ki", "64Ki", "128Ki", "255Ki")
MOUNT_ESCAPE_RE = re.compile(r"\\([0-7]{3})")
JOB_RE = re.compile(r"^[A-Za-z0-9-]{8,64}$")
FINGERPRINT_RE = re.compile(
    r"^(SHA256:[A-Za-z0-9+/=]{16,}|MD5:([a-f0-9]{2}:){15}[a-f0-9]{2})$", re.IGNORECASE
)
KEYGEN_FP_RE = re.compile(r"\b(SHA256|MD5):(\S+)")
KEY_PREFERENCE = ("ssh-ed25519", "ecdsa-sha2-", "ssh-rsa")
FIND_FORMAT = "%y\\0%s\\0%T@\\0%m\\0%p\\0%l\\0"
FIND_ERROR_RE = re.compile(r"^find: [`'\"‘](.*?)[`'\"’]: (.*)$")
TAR_ERROR_RE = re.compile(r"^tar: (.+?): (.+)$")

PHASE_LABELS = {
    "installing": "Preparing",
    "scanning": "Scanning",
    "transferring": "Transferring",
    "verifying": "Verifying",
}
PHASE_FALLBACK_PERCENT = {"installing": 1, "scanning": 3, "transferring": 5, "verifying": 95}

ISSUES_PREFIX = "Import finished with issues: "
