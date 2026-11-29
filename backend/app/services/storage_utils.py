from __future__ import annotations

import json
import logging
import os
import tempfile
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

IST = timezone(timedelta(hours=5, minutes=30))
logger = logging.getLogger("floodguard.persistence")

_PATH_LOCKS: dict[str, threading.Lock] = {}
_LOCKS_GUARD = threading.Lock()


def _lock_for(path: Path) -> threading.Lock:
    key = str(path.resolve())
    with _LOCKS_GUARD:
        if key not in _PATH_LOCKS:
            _PATH_LOCKS[key] = threading.Lock()
        return _PATH_LOCKS[key]


class DatabasePersistenceError(RuntimeError):
    """Raised when an authoritative PostgreSQL/Supabase write or read fails."""


class PersistenceHealthMonitor:
    """Tracks Supabase persistence health/degraded state without exposing secrets."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.db_write_failures: int = 0
        self.db_read_failures: int = 0
        self.local_fallback_writes: int = 0
        self.last_error_operation: str | None = None
        self.last_error_at: str | None = None

    def reset(self) -> None:
        with self._lock:
            self.db_write_failures = 0
            self.db_read_failures = 0
            self.local_fallback_writes = 0
            self.last_error_operation = None
            self.last_error_at = None

    def record_db_failure(self, operation: str, exc: Exception, *, is_write: bool = True) -> None:
        logger.error("Persistence operation '%s' failed (%s): %s", operation, type(exc).__name__, exc)
        with self._lock:
            if is_write:
                self.db_write_failures += 1
            else:
                self.db_read_failures += 1
            self.last_error_operation = f"{operation}: {type(exc).__name__}"
            self.last_error_at = datetime.now(IST).isoformat()

    def record_local_fallback_write(self) -> None:
        with self._lock:
            self.local_fallback_writes += 1

    def snapshot(self, *, supabase_configured: bool) -> dict[str, Any]:
        with self._lock:
            degraded = self.db_write_failures > 0 or self.db_read_failures > 0
            return {
                "mode": "supabase_postgres" if supabase_configured else "local_json_fallback",
                "degraded": degraded,
                "dbWriteFailures": self.db_write_failures,
                "dbReadFailures": self.db_read_failures,
                "localFallbackWrites": self.local_fallback_writes,
                "lastErrorOperation": self.last_error_operation,
                "lastErrorAt": self.last_error_at,
            }


persistence_health = PersistenceHealthMonitor()


def atomic_read_json(path: Path, default: Any) -> Any:
    """Thread-safe JSON read with corrupt/missing file handling."""
    lock = _lock_for(path)
    with lock:
        if not path.exists():
            return default
        try:
            raw = path.read_text(encoding="utf-8")
            return json.loads(raw)
        except Exception as exc:
            logger.warning("Failed to read/parse local JSON %s (%s); returning default.", path.name, type(exc).__name__)
            return default


def atomic_write_json(path: Path, payload: Any) -> None:
    """
    Validate JSON serialization first, write to a temp file in the target directory,
    fsync, and atomically swap into place via os.replace.
    """
    serialized = json.dumps(payload, indent=2)
    # Round-trip validation before replacing target
    json.loads(serialized)

    path.parent.mkdir(parents=True, exist_ok=True)
    lock = _lock_for(path)
    with lock:
        fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
        tmp_path = Path(tmp_name)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(serialized)
                fh.flush()
                os.fsync(fh.fileno())
            os.replace(tmp_path, path)
            persistence_health.record_local_fallback_write()
        except Exception:
            try:
                tmp_path.unlink(missing_ok=True)
            except Exception:
                pass
            raise
