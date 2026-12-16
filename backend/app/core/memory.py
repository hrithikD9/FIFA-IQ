"""Process memory: what the host counts (RSS), and handing freed memory back to it.

Render's free instance restarts the service above 512 MB, so the admin page and a log line
report RSS, and the background jobs call release() after each run.
"""

from __future__ import annotations

import asyncio
import ctypes
import ctypes.util
import gc
import logging
import os
import resource
import sys

logger = logging.getLogger(__name__)

_libc = None
if sys.platform.startswith("linux"):
    try:
        _libc = ctypes.CDLL(ctypes.util.find_library("c") or "libc.so.6")
        _libc.malloc_trim  # glibc only (not musl)
    except (OSError, AttributeError):
        _libc = None


def memory_mb() -> dict[str, float]:
    """Current and peak resident memory in MB (Linux /proc; elsewhere the peak only)."""
    out: dict[str, float] = {}
    try:
        with open("/proc/self/status") as fh:
            for line in fh:
                key, _, value = line.partition(":")
                if key in ("VmRSS", "VmHWM"):
                    out["rss" if key == "VmRSS" else "peak"] = round(int(value.split()[0]) / 1024, 1)
    except OSError:
        pass
    if "peak" not in out:  # ru_maxrss is KB on Linux, bytes on macOS
        peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        out["peak"] = round(peak / (1024 * 1024 if sys.platform == "darwin" else 1024), 1)
    out.setdefault("rss", out["peak"])
    return out


def release() -> None:
    """After a big job: collect cycles and give free heap pages back to the OS (glibc)."""
    gc.collect()
    if _libc is not None:
        _libc.malloc_trim(0)


async def memory_log_loop() -> None:
    """Log RSS every MEMORY_LOG_INTERVAL_SECONDS (default 600) so it shows in the host's logs."""
    interval = float(os.getenv("MEMORY_LOG_INTERVAL_SECONDS", "600"))
    if interval <= 0:
        return
    while True:
        mem = memory_mb()
        logger.info("Memory: rss %.1f MB, peak %.1f MB", mem["rss"], mem["peak"])
        await asyncio.sleep(interval)
