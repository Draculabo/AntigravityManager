"""WSL account operations. Only the fixed program and routing arguments enter argv."""

import fcntl
import hashlib
import json
import os
import pwd
import select
import signal
import stat
import sys
import tempfile
from enum import IntEnum
from pathlib import Path


class ExitCode(IntEnum):
    SUCCESS = 0
    INVALID_IDENTITY = 2
    UNSAFE_DIRECTORY = 3
    STATE_CONFLICT = 4
    WRITE_FAILED = 5
    RECOVERY_FAILED = 6


def user_home(name, uid):
    user = pwd.getpwuid(uid)
    home = Path(user.pw_dir)
    if user.pw_name != name or not home.is_absolute() or home.resolve() != home:
        sys.exit(ExitCode.INVALID_IDENTITY)
    if home.owner() != name:
        sys.exit(ExitCode.INVALID_IDENTITY)
    return home


def matches_process(proc, target):
    name = (proc / "comm").read_text().strip()
    if target == "agy":
        return name == "agy"
    return name.startswith("language_server") and "antigravity" in os.readlink(proc / "exe").lower()


def reload_processes(uid, target):
    for proc in Path("/proc").glob("[0-9]*"):
        try:
            if proc.stat().st_uid != uid or int(proc.name) == 1:
                continue
            if not matches_process(proc, target):
                continue
            handle = os.pidfd_open(int(proc.name))
            try:
                if matches_process(proc, target) and proc.stat().st_uid == uid:
                    signal.pidfd_send_signal(handle, signal.SIGTERM)
            finally:
                os.close(handle)
        except (FileNotFoundError, ProcessLookupError):
            continue


def directory(folder, probe=False):
    if probe:
        if not os.path.lexists(folder):
            print("empty")
            sys.exit(ExitCode.SUCCESS)
    else:
        folder.mkdir(mode=0o700, exist_ok=True)
    info = folder.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
        sys.exit(ExitCode.UNSAFE_DIRECTORY)
    return folder


def read_file(file):
    try:
        info = file.lstat()
    except FileNotFoundError:
        return None
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid():
        raise ValueError()
    if info.st_size > 1048576 or info.st_nlink != 1:
        raise ValueError()
    return file.read_bytes()


def atomic_write(file, content):
    with tempfile.NamedTemporaryFile(dir=file.parent, delete=False) as temp:
        try:
            temp.write(content)
            temp.flush()
            os.fsync(temp.fileno())
            os.replace(temp.name, file)
        finally:
            Path(temp.name).unlink(missing_ok=True)


def identity(raw):
    if raw is None:
        return "empty"
    refresh = json.loads(raw)["token"]["refresh_token"]
    if not isinstance(refresh, str) or not refresh:
        raise ValueError()
    return hashlib.sha256(refresh.encode()).hexdigest()


def account_state(previous, email):
    state = json.loads(previous) if previous is not None else {"active": None, "old": []}
    active, old = state["active"], state["old"]
    if not isinstance(old, list) or not all(isinstance(item, str) for item in old):
        raise ValueError()
    if not isinstance(active, (str, type(None))):
        raise ValueError()
    old = [item for item in old if item != email]
    if active and active != email and active not in old:
        old.append(active)
    return json.dumps({"active": email, "old": old}).encode()


def rollback(written, changes, before):
    failed = False
    for file in reversed(written):
        try:
            # Leave concurrent edits intact and report incomplete recovery.
            if read_file(file) != changes[file]:
                failed = True
                continue
            if before[file] is None:
                file.unlink()
            else:
                atomic_write(file, before[file])
            if read_file(file) != before[file]:
                failed = True
        except Exception:
            failed = True
    return ExitCode.RECOVERY_FAILED if failed else ExitCode.WRITE_FAILED


def apply_changes(changes, expected, wait_for_commit=False):
    before = {file: read_file(file) for file in changes}
    if any(before[file] != value for file, value in expected.items()):
        return ExitCode.STATE_CONFLICT
    written = []
    try:
        for file, content in changes.items():
            if read_file(file) != before[file]:
                raise ValueError()
            atomic_write(file, content)
            written.append(file)
        if any(read_file(file) != content for file, content in changes.items()):
            raise ValueError()
        if wait_for_commit:
            # Keep the original in memory under the lock until Core commits.
            print("verified", flush=True)
            if not select.select([sys.stdin], [], [], 15)[0] or sys.stdin.readline().strip() != "commit":
                raise ValueError()
    except Exception:
        return rollback(written, changes, before)
    return ExitCode.SUCCESS


def acp_session(root, probe):
    session = directory(root / "antigravity-acp", probe) / "antigravity-oauth-token"
    prior = read_file(session)
    if probe:
        print(identity(prior))
        return ExitCode.SUCCESS
    data = json.loads(sys.stdin.readline())
    if data.get("expected") and identity(prior) != data["expected"]:
        return ExitCode.STATE_CONFLICT
    return apply_changes({session: data["token"].encode()}, {session: prior}, wait_for_commit=True)


def write_account(root, target, data):
    payload = data["token"].encode()
    if target == "agy":
        session = directory(root / "antigravity-cli") / "antigravity-oauth-token"
        return apply_changes({session: payload}, {})

    account = root / "google_accounts.json"
    previous = read_file(account)
    state = account_state(previous, data["email"])
    changes = {
        root / "jetski-standalone-oauth-token": payload,
        directory(root / "antigravity") / "antigravity-oauth-token": payload,
        root / "oauth_creds.json": data["oauth"].encode(),
        account: state,
    }
    return apply_changes(changes, {account: previous})


def main():
    name, action, target = sys.argv[1:]
    uid = os.getuid()
    home = user_home(name, uid)
    if target == "acp" and (action not in ("probe", "write") or uid == 0):
        return ExitCode.INVALID_IDENTITY
    if action == "reload":
        reload_processes(uid, target)
        return ExitCode.SUCCESS

    os.umask(0o077)
    probe = target == "acp" and action == "probe"
    root = directory(home / ".gemini", probe)
    lock = os.open(root, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if target == "acp":
            return acp_session(root, probe)
        return write_account(root, target, json.load(sys.stdin))
    finally:
        os.close(lock)


if __name__ == "__main__":
    sys.exit(main())
