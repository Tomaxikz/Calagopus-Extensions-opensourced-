import json
import re
import textwrap

from .constants import WRAP_WIDTH


SECRETS = []


def register_secret(value):
    if not value or len(value) < 3:
        return
    candidates = [value] + [
        line.strip()
        for line in value.splitlines()
        if len(line.strip()) >= 8 and not line.startswith("-----")
    ]
    for candidate in candidates:
        if candidate not in SECRETS:
            SECRETS.append(candidate)


def redact(text):
    text = str(text)
    for secret in sorted(SECRETS, key=len, reverse=True):
        text = text.replace(secret, "***")
    return text


def log(message):
    print(redact(message), flush=True)


ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")
BOLD = "1"
DIM = "2"
RED = "31"
GREEN = "32"
YELLOW = "33"


def paint(text, *codes):
    if not text:
        return ""
    return f"\x1b[{';'.join(codes)}m{text}\x1b[0m"


def strip_ansi(text):
    return ANSI_RE.sub("", text)


RAIL = paint("\u2502", DIM)


def say_step(index, title):
    log(f"{paint(chr(0x25CF), GREEN)}  {paint(f'{index}/5', DIM)}  {paint(title, BOLD)}")


def say_detail(text, tone=None):
    log(f"{RAIL}       {paint(text, tone) if tone else text}")


def say_pair(label, value):
    log(f"{RAIL}       {paint(f'{label:<10}', DIM)}{value}")


def say_end(title, tone, detail=None, gap=True):
    head = f"{paint(chr(0x2514), DIM)}  {paint(title, BOLD, tone)}"
    detail = " ".join(str(detail or "").split())
    if gap:
        log(RAIL)
    if len(title) + len(detail) + 5 <= WRAP_WIDTH:
        log(head + (f"  {detail}" if detail else ""))
        return
    log(head)
    for line in textwrap.wrap(detail, WRAP_WIDTH - 3):
        log(f"   {line}")


def emit_result(payload):
    print("@@RESULT " + json.dumps(payload, separators=(",", ":")), flush=True)
