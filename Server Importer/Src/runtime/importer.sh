#!/bin/sh
umask 077
export PYTHONUNBUFFERED=1
export PYTHONDONTWRITEBYTECODE=1
export PYTHONUTF8=1

op="${IMPORTER_OP:-import}"

json_escape() {
    printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' | tr '\n\r\t' '   '
}

say() {
    if [ "$op" = "import" ]; then
        printf '\033[2m│  %s\033[0m\n' "$1"
    else
        printf '[importer] %s\n' "$1"
    fi
}

report_failure() {
    message="$1"
    if [ "$op" = "import" ]; then
        printf '\033[2m│\033[0m\n\033[2m└\033[0m  \033[1;31mImport failed\033[0m\n   %s\n' "$message"
        escaped=$(json_escape "$message")
        body="{\"successful\":false,\"error\":\"$escaped\",\"report\":{\"verified\":false,\"verification\":\"size\",\"source_changed\":false,\"total_files\":0,\"verified_files\":0,\"failed_count\":1,\"skipped_count\":0,\"issues\":[{\"path\":\"/\",\"reason\":\"$escaped\",\"retryable\":false}],\"retry_paths\":[],\"truncated\":false}}"
        if [ -n "${IMPORTER_PANEL_URL:-}" ] && [ -n "${IMPORTER_JOB:-}" ] && [ -n "${IMPORTER_TOKEN:-}" ] && command -v wget >/dev/null 2>&1; then
            wget -q -O /dev/null -T 30 \
                --header "Authorization: Bearer ${IMPORTER_TOKEN}" \
                --header "Content-Type: application/json" \
                --post-data "$body" \
                "${IMPORTER_PANEL_URL}/api/extensions/dev.tomaxikz.serverimporter/installer/jobs/${IMPORTER_JOB}/complete" >/dev/null 2>&1 || true
        fi
        exit 0
    fi
    printf '[importer] %s\n' "$message"
    escaped=$(json_escape "$message")
    printf '@@RESULT {"ok":false,"error":"%s"}\n' "$escaped"
    exit 0
}

if [ "$op" = "import" ]; then
    printf '\033[2m┌\033[0m  \033[1mServer Importer\033[0m\n'
fi

work=$(mktemp -d /tmp/server-importer.XXXXXX 2>/dev/null) || report_failure "Could not create a temporary directory"
chmod 700 "$work"
trap 'rm -rf "$work"' EXIT INT TERM HUP

missing=""
command -v rclone >/dev/null 2>&1 || missing="$missing rclone"
command -v python3 >/dev/null 2>&1 || missing="$missing python3"
command -v ssh >/dev/null 2>&1 || missing="$missing openssh-client-default"
command -v ssh-keyscan >/dev/null 2>&1 || missing="$missing openssh-client-default"
command -v ssh-keygen >/dev/null 2>&1 || missing="$missing openssh-client-default"
command -v sshpass >/dev/null 2>&1 || missing="$missing sshpass"
command -v tar >/dev/null 2>&1 || missing="$missing tar"
[ -f /etc/ssl/certs/ca-certificates.crt ] || missing="$missing ca-certificates"

optional=""
if [ "$op" = "import" ] && ! python3 -c 'import paramiko' >/dev/null 2>&1; then
    optional="py3-paramiko"
fi

if [ -n "$missing" ]; then
    missing=$(printf '%s\n' $missing | sort -u | tr '\n' ' ')
fi

if [ -n "$missing$optional" ]; then
    say "Installing $(printf '%s' "$missing$optional" | sed -e 's/ *$//' -e 's/ /, /g')"
fi

if [ -n "$missing" ]; then
    if ! apk add --no-cache $missing >"$work/apk.log" 2>&1; then
        detail=$(tail -n 3 "$work/apk.log" | tr '\n' ' ')
        report_failure "Could not install runtime packages ($detail)"
    fi
fi

if [ -n "$optional" ]; then
    apk add --no-cache $optional >>"$work/apk.log" 2>&1 || true
fi

if [ "$op" = "import" ]; then
    printf '\033[2m│\033[0m\n'
fi

mkdir -p "$work/importer"
{{IMPORTER_PY}}

PYTHONPATH="$work" python3 -m importer
rc=$?

if [ "$op" = "import" ]; then
    exit 0
fi
exit "$rc"
