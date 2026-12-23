#!/bin/sh
ROOT=${FT_GIT_ROOT:-/mnt/server}
RESULT_PREFIX='@@RESULT '
NL='
'
TAB='	'

b64s() {
    printf '%s' "$1" | base64 | tr -d '\n\r'
}

b64f() {
    base64 < "$1" | tr -d '\n\r'
}

fail() {
    printf '%s{"ok":false,"code":"%s","error":"%s"}\n' "$RESULT_PREFIX" "$1" "$(b64s "$2")"
    exit 0
}

fail_git() {
    cat "$OUT" "$ERR" 2>/dev/null | head -c 65536 > "$WORK/combined"
    conflicts=$("$GIT_COMMAND" diff --name-only --diff-filter=U 2>/dev/null | head -n 200)
    printf '%s{"ok":false,"code":"git_failed","error":"%s","conflicts":"%s"}\n' "$RESULT_PREFIX" "$(b64f "$WORK/combined")" "$(b64s "$conflicts")"
    exit 0
}

finish() {
    printf '%s{"ok":true%s}\n' "$RESULT_PREFIX" "$1"
    exit 0
}

cleanup() {
    if [ -n "$CLONE_WORK" ]; then
        rm -rf "$CLONE_WORK"
    fi
    rm -rf "$WORK"
}

WORK=$(mktemp -d 2>/dev/null) || fail runtime "The scratch directory could not be created"
CLONE_WORK=
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

export HOME="$WORK/home"
mkdir -p "$HOME" || fail runtime "The scratch directory could not be prepared"
OUT="$WORK/out"
ERR="$WORK/err"
: > "$OUT"
: > "$ERR"

ensure_git() {
    command -v git >/dev/null 2>&1 && return 0
    if command -v apk >/dev/null 2>&1; then
        apk add --no-cache git ca-certificates >/dev/null 2>&1
    elif command -v apt-get >/dev/null 2>&1; then
        (apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git ca-certificates) >/dev/null 2>&1
    fi
    command -v git >/dev/null 2>&1
}

ensure_git || fail git_missing "git is not available in the container image and could not be installed. Choose an image that includes git in the File Tools settings."

[ -n "$FT_GIT_OP" ] || fail runtime "No operation was requested"
[ -d "$ROOT" ] || fail runtime "The server volume is not mounted"

case "$FT_GIT_TIMEOUT" in
    ''|*[!0-9]*) FT_GIT_TIMEOUT=60 ;;
esac

valid_rel() {
    case "$1" in
        /*|*"$NL"*) return 1 ;;
        ..|../*|*/../*|*/..) return 1 ;;
        .git|.git/*|*/.git|*/.git/*) return 1 ;;
    esac
    return 0
}

valid_rel "$FT_GIT_PATH" || fail bad_path "The path is not valid"
valid_rel "$FT_GIT_FILE" || fail bad_path "The file path is not valid"

under_root() {
    case "$1" in
        "$ROOT"|"$ROOT"/*) return 0 ;;
    esac
    return 1
}

DIR="$ROOT"
if [ -n "$FT_GIT_PATH" ] && [ "$FT_GIT_PATH" != "." ]; then
    DIR="$ROOT/$FT_GIT_PATH"
fi

printf '[safe]\n\tdirectory = *\n[init]\n\tdefaultBranch = main\n' > "$HOME/.gitconfig"

cat > "$WORK/git" <<'WRAP'
#!/bin/sh
exec git \
    -c core.hooksPath=/dev/null \
    -c core.fsmonitor=false \
    -c core.sshCommand=false \
    -c credential.helper= \
    -c protocol.allow=never \
    -c protocol.https.allow=always \
    -c submodule.recurse=false \
    -c advice.detachedHead=false \
    -c user.name="$FT_GIT_NAME" \
    -c user.email="$FT_GIT_EMAIL" \
    "$@"
WRAP
chmod 700 "$WORK/git" || fail runtime "The Git wrapper could not be prepared"
GIT_COMMAND="$WORK/git"

export GIT_TERMINAL_PROMPT=0
export GIT_CEILING_DIRECTORIES=$(dirname "$ROOT")
export GIT_DISCOVERY_ACROSS_FILESYSTEM=1
export GIT_CONFIG_NOSYSTEM=1
export GIT_ALLOW_PROTOCOL=https
export GIT_ASKPASS=/bin/false
export GIT_PAGER=cat
export LC_ALL=C
export GIT_AUTHOR_NAME="$FT_GIT_NAME"
export GIT_AUTHOR_EMAIL="$FT_GIT_EMAIL"
export GIT_COMMITTER_NAME="$FT_GIT_NAME"
export GIT_COMMITTER_EMAIL="$FT_GIT_EMAIL"
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE

host_of() {
    rest=${1#https://}
    rest=${rest%%/*}
    rest=${rest##*@}
    rest=${rest%%:*}
    printf '%s' "$rest" | tr 'A-Z' 'a-z'
}

authorize() {
    [ -n "$FT_GIT_TOKEN" ] || return 0
    [ -n "$FT_GIT_TOKEN_HOST" ] || return 0
    [ "$(host_of "$1")" = "$FT_GIT_TOKEN_HOST" ] || return 0
    cred=$(printf 'x-access-token:%s' "$FT_GIT_TOKEN" | base64 | tr -d '\n\r')
    export GIT_CONFIG_COUNT=1
    export GIT_CONFIG_KEY_0="http.https://$FT_GIT_TOKEN_HOST/.extraHeader"
    export GIT_CONFIG_VALUE_0="Authorization: Basic $cred"
    return 0
}

net() {
    if command -v timeout >/dev/null 2>&1; then
        timeout "$FT_GIT_TIMEOUT" "$@"
    else
        "$@"
    fi
}

own() {
    owner=$(stat -c '%u:%g' "$ROOT" 2>/dev/null) || return 0
    chown -R "$owner" "$1" >/dev/null 2>&1
    return 0
}

run_git() {
    "$@" > "$OUT" 2> "$ERR"
}

enter_repo() {
    [ -d "$DIR" ] || fail not_found "The folder does not exist"
    real=$(cd "$DIR" 2>/dev/null && pwd -P) || fail not_found "The folder does not exist"
    under_root "$real" || fail bad_path "The path leaves the server directory"
    cd "$real" || fail not_found "The folder does not exist"
    top=$("$GIT_COMMAND" rev-parse --show-toplevel 2>/dev/null) || return 1
    top=$(cd "$top" 2>/dev/null && pwd -P) || return 1
    under_root "$top" || return 1
    REPO="$top"
    cd "$REPO" || return 1
    return 0
}

need_repo() {
    enter_repo || fail not_repo "This folder is not inside a git repository"
}

rel_repo() {
    case "$REPO" in
        "$ROOT") printf '' ;;
        *) printf '%s' "${REPO#"$ROOT"/}" ;;
    esac
}

safe_remote() {
    url=$("$GIT_COMMAND" config --get remote.origin.url 2>/dev/null) || url=""
    case "$url" in
        https://*@*) url="https://${url#https://*@}" ;;
    esac
    printf '%s' "$url"
}

current_branch() {
    "$GIT_COMMAND" symbolic-ref --short -q HEAD 2>/dev/null
}

valid_branch() {
    case "$1" in
        ''|-*) return 1 ;;
    esac
    "$GIT_COMMAND" check-ref-format --branch "$1" >/dev/null 2>&1
}

remote_url_ok() {
    case "$1" in
        https://*) ;;
        *) return 1 ;;
    esac
    case "$1" in
        *" "*|*"$TAB"*|*"$NL"*|*"\\"*) return 1 ;;
    esac
    return 0
}

has_nul() {
    total=$(head -c 8192 "$1" | wc -c)
    plain=$(head -c 8192 "$1" | tr -d '\000' | wc -c)
    [ $((total)) -ne $((plain)) ]
}

origin_url() {
    url=$("$GIT_COMMAND" config --get remote.origin.url 2>/dev/null)
    [ -n "$url" ] || fail no_remote "This repository has no remote named origin"
    remote_url_ok "$url" || fail bad_remote "The origin remote is not an https URL"
    authorize "$url"
}

op_status() {
    if ! enter_repo; then
        finish ',"repo":false'
    fi
    export GIT_OPTIONAL_LOCKS=0
    head_sha=$("$GIT_COMMAND" rev-parse --short HEAD 2>/dev/null)
    merging=false
    gitdir=$("$GIT_COMMAND" rev-parse --git-dir 2>/dev/null)
    [ -f "$gitdir/MERGE_HEAD" ] && merging=true
    "$GIT_COMMAND" status --porcelain=v2 --branch -z > "$OUT" 2> "$ERR" || fail git_failed "$(cat "$ERR")"
    head -c 4000000 "$OUT" > "$WORK/status"
    last=$("$GIT_COMMAND" log -1 --format="%h$TAB%an$TAB%at$TAB%s" 2>/dev/null)
    finish ",\"repo\":true,\"root\":\"$(b64s "$(rel_repo)")\",\"remote\":\"$(b64s "$(safe_remote)")\",\"head\":\"$(b64s "$head_sha")\",\"merging\":$merging,\"last\":\"$(b64s "$last")\",\"status\":\"$(b64f "$WORK/status")\""
}

op_diff() {
    need_repo
    [ -n "$FT_GIT_FILE" ] || fail bad_path "No file was given"
    file="$FT_GIT_FILE"
    limit=1048576
    : > "$WORK/orig"
    : > "$WORK/mod"
    before=false
    after=false
    if "$GIT_COMMAND" cat-file -e "HEAD:$file" 2>/dev/null; then
        before=true
        size=$("$GIT_COMMAND" cat-file -s "HEAD:$file" 2>/dev/null)
        if [ $((${size:-0})) -gt $limit ]; then
            finish ",\"binary\":false,\"too_large\":true,\"original\":\"\",\"modified\":\"\",\"exists_before\":true,\"exists_after\":true"
        fi
        "$GIT_COMMAND" show "HEAD:$file" > "$WORK/orig" 2>/dev/null
    fi
    if [ -f "$file" ] && [ ! -L "$file" ]; then
        after=true
        size=$(wc -c < "$file")
        if [ $((${size:-0})) -gt $limit ]; then
            finish ",\"binary\":false,\"too_large\":true,\"original\":\"\",\"modified\":\"\",\"exists_before\":$before,\"exists_after\":true"
        fi
        cp "$file" "$WORK/mod"
    fi
    if has_nul "$WORK/orig" || has_nul "$WORK/mod"; then
        finish ",\"binary\":true,\"too_large\":false,\"original\":\"\",\"modified\":\"\",\"exists_before\":$before,\"exists_after\":$after"
    fi
    finish ",\"binary\":false,\"too_large\":false,\"original\":\"$(b64f "$WORK/orig")\",\"modified\":\"$(b64f "$WORK/mod")\",\"exists_before\":$before,\"exists_after\":$after"
}

op_branches() {
    need_repo
    "$GIT_COMMAND" for-each-ref --format="%(HEAD)$TAB%(refname:short)$TAB%(upstream:short)$TAB%(objectname:short)$TAB%(refname)" refs/heads refs/remotes > "$OUT" 2> "$ERR" || fail git_failed "$(cat "$ERR")"
    head -c 1000000 "$OUT" > "$WORK/branches"
    finish ",\"branches\":\"$(b64f "$WORK/branches")\",\"current\":\"$(b64s "$(current_branch)")\""
}

op_fetch() {
    need_repo
    origin_url
    run_git net "$GIT_COMMAND" fetch --prune --no-recurse-submodules origin || fail_git
    own "$REPO"
    finish ""
}

op_pull() {
    need_repo
    origin_url
    [ -n "$(current_branch)" ] || fail detached "A branch must be checked out to pull"
    mode=--no-rebase
    [ "$FT_GIT_MODE" = ff ] && mode=--ff-only
    run_git net "$GIT_COMMAND" pull --no-recurse-submodules --no-edit "$mode" origin || { own "$REPO"; fail_git; }
    own "$REPO"
    cat "$OUT" "$ERR" | head -c 65536 > "$WORK/combined"
    finish ",\"output\":\"$(b64f "$WORK/combined")\""
}

op_push() {
    need_repo
    origin_url
    branch=$(current_branch)
    [ -n "$branch" ] || fail detached "A branch must be checked out to push"
    run_git net "$GIT_COMMAND" push --no-verify --set-upstream origin "$branch" || fail_git
    own "$REPO"
    cat "$OUT" "$ERR" | head -c 65536 > "$WORK/combined"
    finish ",\"output\":\"$(b64f "$WORK/combined")\""
}

op_commit() {
    need_repo
    [ -n "$FT_GIT_MESSAGE" ] || fail bad_message "A commit message is required"
    printf '%s\n' "$FT_GIT_MESSAGE" > "$WORK/message"
    run_git "$GIT_COMMAND" add -A || fail_git
    if "$GIT_COMMAND" rev-parse -q --verify HEAD >/dev/null 2>&1 && "$GIT_COMMAND" diff --cached --quiet 2>/dev/null; then
        fail nothing_to_commit "There is nothing to commit"
    fi
    run_git "$GIT_COMMAND" commit --no-verify -F "$WORK/message" || { own "$REPO"; fail_git; }
    own "$REPO"
    finish ",\"commit\":\"$(b64s "$("$GIT_COMMAND" rev-parse --short HEAD 2>/dev/null)")\""
}

op_switch() {
    need_repo
    valid_branch "$FT_GIT_BRANCH" || fail bad_branch "The branch name is not valid"
    if [ "$FT_GIT_CREATE" = 1 ]; then
        if [ -n "$FT_GIT_START" ]; then
            valid_branch "$FT_GIT_START" || fail bad_branch "The start point is not valid"
            run_git "$GIT_COMMAND" switch -c "$FT_GIT_BRANCH" "$FT_GIT_START" || fail_git
        else
            run_git "$GIT_COMMAND" switch -c "$FT_GIT_BRANCH" || fail_git
        fi
    else
        run_git "$GIT_COMMAND" switch "$FT_GIT_BRANCH" || fail_git
    fi
    own "$REPO"
    finish ",\"current\":\"$(b64s "$(current_branch)")\""
}

op_discard() {
    need_repo
    [ -n "$FT_GIT_FILE" ] || fail bad_path "No file was given"
    file="$FT_GIT_FILE"
    if "$GIT_COMMAND" ls-files --error-unmatch -- "$file" >/dev/null 2>&1 || "$GIT_COMMAND" cat-file -e "HEAD:$file" 2>/dev/null; then
        run_git "$GIT_COMMAND" restore --source=HEAD --staged --worktree -- "$file" || fail_git
    else
        run_git "$GIT_COMMAND" clean -f -d -- "$file" || fail_git
    fi
    own "$REPO"
    finish ""
}

op_abort_merge() {
    need_repo
    run_git "$GIT_COMMAND" merge --abort || fail_git
    own "$REPO"
    finish ""
}

op_clone() {
    remote_url_ok "$FT_GIT_URL" || fail bad_remote "Only https repository URLs are supported"
    [ -n "$FT_GIT_PATH" ] && [ "$FT_GIT_PATH" != "." ] || fail bad_path "Choose a target folder"
    set -- clone --no-recurse-submodules
    if [ -n "$FT_GIT_BRANCH" ]; then
        valid_branch "$FT_GIT_BRANCH" || fail bad_branch "The branch name is not valid"
        set -- "$@" --branch "$FT_GIT_BRANCH"
    fi
    [ "$FT_GIT_SHALLOW" = 1 ] && set -- "$@" --depth 1

    parent=$(dirname "$DIR")
    ancestor=$parent
    while [ ! -e "$ancestor" ] && [ ! -L "$ancestor" ]; do
        ancestor=$(dirname "$ancestor")
    done
    real=$(cd "$ancestor" 2>/dev/null && pwd -P) || fail bad_path "The parent folder is not available"
    under_root "$real" || fail bad_path "The path leaves the server directory"
    mkdir -p "$parent" || fail bad_path "The target folder could not be created"
    realparent=$(cd "$parent" 2>/dev/null && pwd -P) || fail bad_path "The target folder could not be created"
    under_root "$realparent" || fail bad_path "The path leaves the server directory"
    target="$realparent/$(basename "$DIR")"
    if [ -e "$target" ] || [ -L "$target" ]; then
        if [ ! -d "$target" ] || [ -L "$target" ]; then
            fail target_exists "The target is not a folder"
        fi
        if [ -n "$(ls -A "$target" 2>/dev/null)" ]; then
            fail target_not_empty "The target folder is not empty"
        fi
    fi

    tmp=$(mktemp -d "$realparent/.filetools-clone-XXXXXXXX") || fail runtime "The clone folder could not be created"
    CLONE_WORK=$tmp
    authorize "$FT_GIT_URL"
    cd "$ROOT" || fail runtime "The server volume is not available"
    run_git net "$GIT_COMMAND" "$@" -- "$FT_GIT_URL" "$CLONE_WORK/repo" || fail_git
    "$GIT_COMMAND" -C "$CLONE_WORK/repo" remote set-url origin "$FT_GIT_URL" >/dev/null 2>&1
    if [ -d "$target" ]; then
        mode=$(stat -c '%a' "$target") || fail runtime "The folder permissions could not be read"
        chmod "$mode" "$CLONE_WORK/repo" || fail runtime "The folder permissions could not be preserved"
    fi
    mv -T "$CLONE_WORK/repo" "$target" || fail target_exists "The clone could not be moved into the target folder. Check that the folder is empty and writable."
    own "$target"
    finish ",\"root\":\"$(b64s "${target#"$ROOT"/}")\""
}

case "$FT_GIT_OP" in
    status) op_status ;;
    diff) op_diff ;;
    branches) op_branches ;;
    fetch) op_fetch ;;
    pull) op_pull ;;
    push) op_push ;;
    commit) op_commit ;;
    switch) op_switch ;;
    discard) op_discard ;;
    abort-merge) op_abort_merge ;;
    clone) op_clone ;;
    *) fail runtime "Unknown operation" ;;
esac
