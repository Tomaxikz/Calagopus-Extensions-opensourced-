from .console import DIM, GREEN, paint
from .constants import BAR_WIDTH, PHASE_FALLBACK_PERCENT, PHASE_LABELS


def count_of(number, noun):
    return f"{number} {noun}" if number == 1 else f"{number} {noun}s"


def format_duration(seconds):
    seconds = max(0, int(seconds))
    if seconds < 60:
        return f"{seconds}s"
    minutes, seconds = divmod(seconds, 60)
    if minutes < 60:
        return f"{minutes}m {seconds:02d}s"
    hours, minutes = divmod(minutes, 60)
    return f"{hours}h {minutes:02d}m"


def format_bar(done, total, width=BAR_WIDTH):
    filled = 0
    if total and total > 0:
        filled = max(0, min(width, int(width * done / total)))
    line = chr(0x2501)
    return paint(line * filled, GREEN) + paint(line * (width - filled), DIM)


def format_bytes(value):
    if value is None or value < 0:
        return "?"
    size = float(value)
    for unit in ("B", "KiB", "MiB", "GiB", "TiB"):
        if size < 1024 or unit == "TiB":
            if unit == "B":
                return f"{int(size)} B"
            return f"{size:.1f} {unit}"
        size /= 1024
    return f"{size:.1f} TiB"


def percentage(done, total):
    if total is None or total <= 0:
        return 0
    return max(0, min(100, int(done * 100 / total)))


def clean_label(value, limit=120):
    text = " ".join(str(value or "").split())
    if len(text) > limit:
        text = "..." + text[-(limit - 3):]
    return text


def format_progress_line(status, current, processed_bytes, total_bytes, processed_files, total_files):
    label = PHASE_LABELS.get(status, status.capitalize())
    current = clean_label(current)
    if current:
        label = f"{label}: {current}"
    if status != "verifying" and total_bytes is not None and total_bytes > 0:
        return f"{processed_bytes}/{total_bytes} {label}"
    if total_files is not None and total_files > 0:
        return f"{processed_files}/{total_files} {label}"
    return f"{PHASE_FALLBACK_PERCENT.get(status, 0)} {label}"


def format_transfer_line(processed_bytes, total_bytes, speed, files, total_files):
    parts = []
    if total_bytes and total_bytes > 0:
        parts.append(format_bar(processed_bytes, total_bytes))
        parts.append(f"{percentage(processed_bytes, total_bytes):>3}%")
        parts.append(f"{format_bytes(processed_bytes):>10} of {format_bytes(total_bytes)}")
    else:
        parts.append(format_bytes(processed_bytes))
    if total_files and total_files > 0:
        width = len(str(total_files))
        parts.append(paint(f"{min(files, total_files):>{width}}/{total_files} files", DIM))
    if speed and speed > 0:
        parts.append(paint(f"{format_bytes(speed)}/s", DIM))
    return "  ".join(parts)
