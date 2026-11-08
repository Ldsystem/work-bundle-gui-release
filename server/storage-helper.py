# /// script
# requires-python = ">=3.13"
# dependencies = []
# ///
"""Metadata-only control-plane lengths; all traversal is relative to pinned fds."""
import json
import os
import re
import stat
import sys
import time

CATEGORIES = ("notes", "orchestration", "generated", "git", "other")
FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC if os.name != 'nt' else None
EXCLUDED = re.compile(r"^(credentials?|secrets?|\.local|\.env(?:\..*)?)$", re.I)


def category(path):
    if path.startswith("knowledge/notes/"):
        return "notes"
    if re.match(r"^(runtime|cache|caches|logs|artifacts)/", path) or re.match(r"^(knowledge|orchestration)/indexes/", path):
        return "generated"
    if path.startswith("orchestration/"):
        return "orchestration"
    if re.match(r"^(git|\.git)(/|$)", path):
        return "git"
    return "other"


def measure(root, max_entries=20000, max_ms=1500):
    if os.name == 'nt':
        from windows_storage_helper import measure as windows_measure
        return windows_measure(root, max_entries, max_ms, CATEGORIES, EXCLUDED, category)
    counts = dict.fromkeys(CATEGORIES, 0)
    result = dict(state="available", totalBytes=0, categories=[], files=0, skippedEntries=0, limits=[])
    started = time.monotonic()
    entries = 0

    def mark(reason):
        if reason not in result["limits"]:
            result["limits"].append(reason)

    def skip(reason):
        result["skippedEntries"] += 1
        mark(reason)

    def bounded():
        if entries >= max_entries:
            mark("entry-limit")
            return False
        if (time.monotonic() - started) * 1000 >= max_ms:
            mark("time-limit")
            return False
        return True

    # Pin every component, including ancestors of the admitted control plane.
    # A replacement symlink cannot redirect the initial open or later traversal.
    fd = os.open("/", FLAGS)
    try:
        for part in root.split("/"):
            if not part:
                continue
            if part in (".", ".."):
                raise ValueError("invalid-root")
            child = os.open(part, FLAGS, dir_fd=fd)
            os.close(fd)
            fd = child
        device = os.fstat(fd).st_dev

        def walk(parent_fd, relative, depth):
            nonlocal entries
            if not bounded():
                return
            if depth > 64:
                skip("depth-limit")
                return
            try:
                with os.scandir(parent_fd) as children:
                    while bounded():
                        entry = next(children, None)
                        if entry is None:
                            break
                        entries += 1
                        if EXCLUDED.fullmatch(entry.name):
                            skip("excluded-entries")
                            continue
                        path = relative + "/" + entry.name if relative else entry.name
                        try:
                            info = os.stat(entry.name, dir_fd=parent_fd, follow_symlinks=False)
                            if info.st_dev != device or stat.S_ISLNK(info.st_mode):
                                skip("excluded-entries")
                            elif stat.S_ISDIR(info.st_mode):
                                child_fd = os.open(entry.name, FLAGS, dir_fd=parent_fd)
                                try:
                                    opened = os.fstat(child_fd)
                                    if (opened.st_dev, opened.st_ino) != (info.st_dev, info.st_ino):
                                        skip("unreadable-or-changed")
                                    else:
                                        walk(child_fd, path, depth + 1)
                                finally:
                                    os.close(child_fd)
                            elif stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and result["totalBytes"] + info.st_size <= 9007199254740991:
                                counts[category(path)] += info.st_size
                                result["totalBytes"] += info.st_size
                                result["files"] += 1
                            else:
                                skip("excluded-entries")
                        except OSError:
                            skip("unreadable-or-changed")
            except OSError:
                if not relative:
                    raise
                skip("unreadable-or-changed")

        walk(fd, "", 0)
        result["categories"] = [dict(id=key, bytes=value) for key, value in counts.items()]
        if result["limits"]:
            result["state"] = "partial"
        return result
    finally:
        os.close(fd)


if __name__ == "__main__":
    try:
        result = measure(sys.argv[1], int(sys.argv[2]), int(sys.argv[3]))
    except Exception:
        result = dict(state="unavailable", totalBytes=None, categories=[], files=0, skippedEntries=0, limits=["root-unavailable"])
    print(json.dumps(result, separators=(",", ":")))
