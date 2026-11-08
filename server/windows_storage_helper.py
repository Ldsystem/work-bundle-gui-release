"""Win32 metadata handles pin the complete traversal namespace, without data reads.

CreateFileW uses OPEN_REPARSE_POINT and deliberately omits FILE_SHARE_DELETE.
Every ancestor/directory stays open until its descendants have been observed.
See Microsoft's CreateFileW sharing and GetFileInformationByHandle contracts.
"""
import ctypes
from ctypes import wintypes
from contextlib import contextmanager, ExitStack
import os
import re
import time

FILE_ATTRIBUTE_DIRECTORY = 0x10
FILE_ATTRIBUTE_REPARSE_POINT = 0x400
FILE_READ_ATTRIBUTES = 0x80
FILE_SHARE_READ_WRITE = 3
OPEN_EXISTING = 3
FILE_FLAG_BACKUP_SEMANTICS = 0x02000000
FILE_FLAG_OPEN_REPARSE_POINT = 0x00200000
FILE_TYPE_DISK = 1
FILE_ID_INFO_CLASS = 18
MAX_SAFE_BYTES = 9007199254740991


class HandleInformation(ctypes.Structure):
    _fields_ = [("attributes", wintypes.DWORD), ("created", wintypes.FILETIME),
                ("accessed", wintypes.FILETIME), ("written", wintypes.FILETIME),
                ("volume", wintypes.DWORD), ("size_high", wintypes.DWORD),
                ("size_low", wintypes.DWORD), ("links", wintypes.DWORD),
                ("index_high", wintypes.DWORD), ("index_low", wintypes.DWORD)]


class FileIdentity(ctypes.Structure):
    _fields_ = [("volume", ctypes.c_ulonglong), ("file_id", ctypes.c_ubyte * 16)]


kernel = ctypes.WinDLL("kernel32", use_last_error=True)
kernel.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD,
                              ctypes.c_void_p, wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
kernel.CreateFileW.restype = wintypes.HANDLE
kernel.CloseHandle.argtypes = [wintypes.HANDLE]
kernel.CloseHandle.restype = wintypes.BOOL
kernel.GetFileType.argtypes = [wintypes.HANDLE]
kernel.GetFileType.restype = wintypes.DWORD
kernel.GetFileInformationByHandle.argtypes = [wintypes.HANDLE, ctypes.POINTER(HandleInformation)]
kernel.GetFileInformationByHandle.restype = wintypes.BOOL
kernel.GetFileInformationByHandleEx.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
kernel.GetFileInformationByHandleEx.restype = wintypes.BOOL
INVALID_HANDLE = ctypes.c_void_p(-1).value


def extended_path(path):
    return "\\\\?\\UNC\\" + path[2:] if path.startswith("\\\\") else "\\\\?\\" + path


@contextmanager
def pinned(path):
    handle = kernel.CreateFileW(extended_path(path), FILE_READ_ATTRIBUTES, FILE_SHARE_READ_WRITE,
                                None, OPEN_EXISTING,
                                FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, None)
    if handle == INVALID_HANDLE:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        info, identity = HandleInformation(), FileIdentity()
        if (kernel.GetFileType(handle) != FILE_TYPE_DISK
                or not kernel.GetFileInformationByHandle(handle, ctypes.byref(info))
                or not kernel.GetFileInformationByHandleEx(handle, FILE_ID_INFO_CLASS,
                                                          ctypes.byref(identity), ctypes.sizeof(identity))):
            raise OSError("metadata-unavailable")
        yield info, identity
    finally:
        kernel.CloseHandle(handle)


def measure(root, max_entries, max_ms, categories, excluded, category):
    counts = dict.fromkeys(categories, 0)
    result = dict(state="available", totalBytes=0, categories=[], files=0, skippedEntries=0, limits=[])
    started, entries = time.monotonic(), 0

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

    # Refuse device/relative/dot-component roots. The admitted path is native;
    # use extended paths internally so Win32 does not reinterpret names.
    if not os.path.isabs(root) or root.startswith(("\\\\?\\", "\\\\.\\")):
        raise ValueError("invalid-root")
    drive, tail = os.path.splitdrive(root)
    parts = [part for part in re.split(r"[\\/]", tail) if part]
    if not drive or any(part in (".", "..") for part in parts):
        raise ValueError("invalid-root")
    with ExitStack() as ancestors:
        cursor = drive + "\\"
        volume = None
        for part in [None, *parts]:
            if part is not None:
                cursor = os.path.join(cursor, part)
            info, identity = ancestors.enter_context(pinned(cursor))
            if not info.attributes & FILE_ATTRIBUTE_DIRECTORY or info.attributes & FILE_ATTRIBUTE_REPARSE_POINT:
                raise ValueError("invalid-root")
            if volume is not None and identity.volume != volume:
                raise ValueError("invalid-root")
            volume = identity.volume

        def walk(parent, relative, depth):
            nonlocal entries
            if not bounded():
                return
            if depth > 64:
                skip("depth-limit")
                return
            try:
                with os.scandir(extended_path(parent)) as children:
                    while bounded():
                        entry = next(children, None)
                        if entry is None:
                            break
                        entries += 1
                        if excluded.fullmatch(entry.name):
                            skip("excluded-entries")
                            continue
                        relative_path = relative + "/" + entry.name if relative else entry.name
                        child = os.path.join(parent, entry.name)
                        try:
                            with pinned(child) as (info, identity):
                                if identity.volume != volume or info.attributes & FILE_ATTRIBUTE_REPARSE_POINT:
                                    skip("excluded-entries")
                                elif info.attributes & FILE_ATTRIBUTE_DIRECTORY:
                                    walk(child, relative_path, depth + 1)
                                else:
                                    size = (info.size_high << 32) | info.size_low
                                    if info.links != 1 or result["totalBytes"] + size > MAX_SAFE_BYTES:
                                        skip("excluded-entries")
                                    else:
                                        counts[category(relative_path)] += size
                                        result["totalBytes"] += size
                                        result["files"] += 1
                        except OSError:
                            skip("unreadable-or-changed")
            except OSError:
                if not relative:
                    raise
                skip("unreadable-or-changed")

        walk(cursor, "", 0)
    result["categories"] = [dict(id=key, bytes=value) for key, value in counts.items()]
    if result["limits"]:
        result["state"] = "partial"
    return result
