from __future__ import annotations

import threading
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from app.config import settings
from app.services.storage_utils import (
    DatabasePersistenceError,
    atomic_read_json,
    atomic_write_json,
    init_supabase_client,
    is_production_env,
    persistence_health,
)

IST = timezone(timedelta(hours=5, minutes=30))


class OperatorAuditStore:
    """
    Append-only operator audit log backed by Supabase `operator_audit_log`
    with atomic local JSON fallback (`local_audit_log.json`).
    Never allows editing or deleting historical entries.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._client = None
        self._local_path = Path(settings.data_dir) / "local_audit_log.json"
        self._entries: list[dict[str, Any]] = []
        self._init_supabase()
        self._load_local()

    def _init_supabase(self) -> None:
        self._client = init_supabase_client("audit")

    def _load_local(self) -> None:
        data = atomic_read_json(self._local_path, [])
        self._entries = data if isinstance(data, list) else []

    def _persist_local(self) -> None:
        atomic_write_json(self._local_path, self._entries[:250])

    @staticmethod
    def _row_to_entry(row: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": str(row.get("id", "")),
            "action": str(row.get("action", "")),
            "targetId": row.get("target_id"),
            "operatorRole": str(row.get("operator_role", "civic_operator")),
            "notes": str(row.get("notes", "")),
            "createdAt": str(row.get("created_at", "")),
        }

    def record_entry(
        self,
        *,
        action: str,
        target_id: str | None = None,
        operator_role: str = "civic_operator",
        notes: str = "",
        strict_db: bool | None = None,
    ) -> dict[str, Any]:
        if strict_db is None:
            strict_db = self._client is not None and settings.app_env.strip().lower() != "development"
        now_iso = datetime.now(IST).isoformat()
        entry = {
            "id": str(uuid.uuid4()),
            "action": action.strip()[:80],
            "targetId": target_id[:120] if target_id else None,
            "operatorRole": operator_role.strip()[:60],
            "notes": notes.strip()[:400],
            "createdAt": now_iso,
        }

        if self._client is not None:
            try:
                res = (
                    self._client.table("operator_audit_log")
                    .insert(
                        {
                            "action": entry["action"],
                            "target_id": entry["targetId"],
                            "operator_role": entry["operatorRole"],
                            "notes": entry["notes"],
                        }
                    )
                    .execute()
                )
                if res.data:
                    entry = self._row_to_entry(res.data[0])
                persistence_health.record_db_success("audit.record_entry")
            except Exception as exc:
                persistence_health.record_db_failure("audit.record_entry", exc, is_write=True)
                if strict_db:
                    raise DatabasePersistenceError(
                        "Failed to persist operator audit record to PostgreSQL."
                    ) from exc
        elif strict_db:
            exc = RuntimeError("PostgreSQL audit client unavailable in production.")
            persistence_health.record_db_failure("audit.record_entry", exc, is_write=True)
            raise DatabasePersistenceError("Failed to persist operator audit record to PostgreSQL.") from exc

        if self._client is not None and is_production_env():
            return entry

        with self._lock:
            self._entries.insert(0, entry)
            self._entries = self._entries[:250]
            self._persist_local()
        return entry

    def list_entries(self, limit: int = 80) -> list[dict[str, Any]]:
        if self._client is not None:
            try:
                res = (
                    self._client.table("operator_audit_log")
                    .select("*")
                    .order("created_at", desc=True)
                    .limit(limit)
                    .execute()
                )
                persistence_health.record_db_success("audit.list_entries")
                return [self._row_to_entry(row) for row in (res.data or [])]
            except Exception as exc:
                persistence_health.record_db_failure("audit.list_entries", exc, is_write=False)
                if is_production_env():
                    raise DatabasePersistenceError("Failed to read operator audit log from PostgreSQL.") from exc

        with self._lock:
            return list(self._entries[:limit])


audit_store = OperatorAuditStore()
