from __future__ import annotations

import json
import logging
import os
import tempfile
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from app.config import settings

IST = timezone(timedelta(hours=5, minutes=30))
logger = logging.getLogger("floodguard.persistence")


def is_production_env() -> bool:
    return settings.app_env.strip().lower() != "development"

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
        self.last_success_operation: str | None = None
        self.last_success_at: str | None = None

    def reset(self) -> None:
        with self._lock:
            self.db_write_failures = 0
            self.db_read_failures = 0
            self.local_fallback_writes = 0
            self.last_error_operation = None
            self.last_error_at = None
            self.last_success_operation = None
            self.last_success_at = None

    def record_db_success(self, operation: str) -> None:
        with self._lock:
            self.last_success_operation = operation
            self.last_success_at = datetime.now(IST).isoformat()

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

    def snapshot(self, *, supabase_configured: bool | None = None) -> dict[str, Any]:
        db_url_configured = bool((settings.supabase_url or "").strip())
        service_key_configured = bool((settings.supabase_service_role_key or "").strip())
        privileged_client_configured = (
            db_url_configured and service_key_configured if supabase_configured is None else bool(supabase_configured)
        )
        prod = is_production_env()
        with self._lock:
            has_failures = self.db_write_failures > 0 or self.db_read_failures > 0
            degraded = has_failures or (prod and not privileged_client_configured)
            if privileged_client_configured:
                mode = "supabase_postgres"
                if has_failures:
                    connectivity = "error"
                elif self.last_success_at:
                    connectivity = "verified"
                else:
                    connectivity = "configured_unprobed"
            elif prod:
                mode = "unavailable"
                connectivity = "missing_service_role_key" if db_url_configured and not service_key_configured else "unconfigured"
            else:
                mode = "local_json_fallback"
                if db_url_configured and (settings.supabase_anon_key or "").strip():
                    connectivity = "anon_dev_only"
                else:
                    connectivity = "local_only"

            return {
                "dbUrlConfigured": db_url_configured,
                "privilegedClientConfigured": privileged_client_configured,
                "supabaseConfigured": privileged_client_configured,
                "databaseConnectivity": connectivity,
                "mode": mode,
                "degraded": degraded,
                "dbWriteFailures": self.db_write_failures,
                "dbReadFailures": self.db_read_failures,
                "localFallbackWrites": self.local_fallback_writes,
                "lastError": self.last_error_operation,
                "lastErrorOperation": self.last_error_operation,
                "lastErrorAt": self.last_error_at,
                "lastSuccessAt": self.last_success_at,
            }


def init_supabase_client(store_name: str) -> Any | None:
    """
    Initialize a Supabase client strictly preferring SUPABASE_SERVICE_ROLE_KEY.
    In production (APP_ENV != 'development'), NEVER fall back to SUPABASE_ANON_KEY.
    """
    url = (settings.supabase_url or "").strip()
    service_key = (settings.supabase_service_role_key or "").strip()
    anon_key = (settings.supabase_anon_key or "").strip()
    if not url:
        return None

    if is_production_env():
        if not service_key:
            exc = RuntimeError(
                f"{store_name}: SUPABASE_SERVICE_ROLE_KEY is missing in production; refusing anon key fallback."
            )
            persistence_health.record_db_failure(f"{store_name}.init_supabase", exc, is_write=False)
            return None
        key = service_key
    else:
        key = service_key or anon_key
        if not key:
            return None

    try:
        from supabase import create_client

        return create_client(url, key)
    except Exception as exc:
        persistence_health.record_db_failure(f"{store_name}.init_supabase", exc, is_write=False)
        return None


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
