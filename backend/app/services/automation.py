from __future__ import annotations

import hashlib
import hmac
import json
import logging
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx

from app.config import settings
from app.services.audit import audit_store
from app.services.storage_utils import (
    atomic_read_json,
    atomic_write_json,
    init_supabase_client,
    is_production_env,
)

IST = timezone(timedelta(hours=5, minutes=30))
logger = logging.getLogger("floodguard.automation")

SUPPORTED_AUTOMATION_EVENTS = {
    "report.created",
    "report.confirmation_threshold",
    "report.verified",
    "report.transition",
    "road_closure.recorded",
    "incident.created",
    "incident.resolved",
    "weather.updated",
    "rescue.sos_created",
    "rescue.volunteer_assigned",
    "rescue.all_safe_broadcast",
}

OUTBOX_STATUSES = {"pending", "processing", "retry_waiting", "delivered", "dead_letter"}


def _parse_iso(val: str | None) -> datetime | None:
    if not val:
        return None
    try:
        dt = datetime.fromisoformat(str(val).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=IST)
        return dt
    except Exception:
        return None


def sign_webhook_payload(secret: str, body_bytes: bytes, timestamp_s: int | None = None) -> tuple[str, str]:
    """
    Create timestamp-bound HMAC-SHA256 webhook signature (`{timestamp}.{raw_body}`).
    Returns (timestamp_header_str, signature_header_str).
    """
    ts = str(int(timestamp_s if timestamp_s is not None else time.time()))
    signed_msg = ts.encode("ascii") + b"." + body_bytes
    sig = hmac.new(secret.encode("utf-8"), signed_msg, hashlib.sha256).hexdigest()
    return ts, f"sha256={sig}"


def verify_webhook_signature(
    secret: str,
    timestamp_header: str | None,
    signature_header: str | None,
    raw_body: bytes,
    *,
    max_skew_seconds: int | None = None,
    now_epoch_s: int | None = None,
) -> tuple[bool, str | None]:
    """
    Verify HMAC-SHA256 webhook signature with strict replay-window protection.
    Rejects missing/stale/future timestamps beyond configured skew window.
    """
    if not secret or not timestamp_header or not signature_header:
        return False, "Missing signature or timestamp header."
    try:
        ts_int = int(str(timestamp_header).strip())
    except ValueError:
        return False, "Invalid webhook timestamp format."

    skew = max(10, int(max_skew_seconds if max_skew_seconds is not None else settings.n8n_webhook_replay_window_seconds))
    now_s = int(now_epoch_s if now_epoch_s is not None else time.time())
    if abs(now_s - ts_int) > skew:
        return False, "Webhook timestamp outside allowed replay window."

    _, expected_header = sign_webhook_payload(secret, raw_body, timestamp_s=ts_int)
    if not hmac.compare_digest(str(signature_header).strip(), expected_header):
        return False, "Invalid webhook HMAC signature."
    return True, None


class AutomationOutboxStore:
    """
    At-least-once idempotent outbox for optional external n8n workflow automation.
    Supports:
      - Bounded retry states: pending -> processing -> delivered | retry_waiting -> dead_letter
      - Multi-worker leases (`claim_automation_outbox_events` RPC / thread-safe local claim) + expired lease recovery
      - Postgres AFTER triggers (`005_automation_outbox.sql`) for transactional enqueue parity when Supabase is configured;
        in-memory / JSON dev fallback runs idempotent post-commit enqueue safely.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._client = None
        self._local_path = Path(settings.data_dir) / "local_outbox.json"
        self._events: list[dict[str, Any]] = []
        self._init_supabase()
        self._load_local()

    def _init_supabase(self) -> None:
        self._client = init_supabase_client("automation")

    def _load_local(self) -> None:
        data = atomic_read_json(self._local_path, [])
        self._events = data if isinstance(data, list) else []

    def _persist_local(self) -> None:
        atomic_write_json(self._local_path, self._events[:400])

    @staticmethod
    def _row_to_event(row: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": str(row["id"]),
            "eventKey": row["event_key"],
            "eventType": row["event_type"],
            "entityId": row.get("entity_id"),
            "payload": row.get("payload") or {},
            "deliveryStatus": row.get("delivery_status", "pending"),
            "attempts": int(row.get("attempts", 0)),
            "lastError": row.get("last_error"),
            "lastAttemptAt": row.get("last_attempt_at"),
            "nextRetryAt": row.get("next_retry_at"),
            "leaseOwner": row.get("lease_owner"),
            "leaseExpiresAt": row.get("lease_expires_at"),
            "deliveredAt": row.get("delivered_at"),
            "createdAt": row.get("created_at"),
        }

    def enqueue_event(
        self,
        *,
        event_key: str,
        event_type: str,
        entity_id: str | None,
        payload: dict[str, Any],
    ) -> dict[str, Any] | None:
        """Idempotently enqueue an automation event without ever raising into caller."""
        if event_type not in SUPPORTED_AUTOMATION_EVENTS:
            logger.warning("Ignoring unsupported automation event_type: %s", event_type)
            return None
        now_iso = datetime.now(IST).isoformat()
        event_id = str(uuid.uuid4())
        entry = {
            "id": event_id,
            "eventKey": event_key[:180],
            "eventType": event_type,
            "entityId": entity_id[:120] if entity_id else None,
            "payload": payload,
            "deliveryStatus": "pending",
            "attempts": 0,
            "lastError": None,
            "lastAttemptAt": None,
            "nextRetryAt": now_iso,
            "leaseOwner": None,
            "leaseExpiresAt": None,
            "deliveredAt": None,
            "createdAt": now_iso,
        }
        try:
            if self._client is not None:
                res = (
                    self._client.table("automation_outbox")
                    .upsert(
                        {
                            "id": event_id,
                            "event_key": entry["eventKey"],
                            "event_type": event_type,
                            "entity_id": entry["entityId"],
                            "payload": payload,
                            "delivery_status": "pending",
                            "attempts": 0,
                            "next_retry_at": now_iso,
                            "created_at": now_iso,
                        },
                        on_conflict="event_key",
                        ignore_duplicates=True,
                    )
                    .execute()
                )
                rows = res.data or []
                if rows:
                    return self._row_to_event(rows[0])
                existing = (
                    self._client.table("automation_outbox")
                    .select("*")
                    .eq("event_key", entry["eventKey"])
                    .limit(1)
                    .execute()
                )
                if existing.data:
                    return self._row_to_event(existing.data[0])
                return entry

            if is_production_env():
                return None

            with self._lock:
                for ex in self._events:
                    if ex.get("eventKey") == entry["eventKey"]:
                        return dict(ex)
                self._events.insert(0, entry)
                self._persist_local()
            return dict(entry)
        except Exception as exc:
            logger.warning("Non-fatal automation outbox enqueue failed (%s): %s", type(exc).__name__, exc)
            return None

    def list_events(self, status_filter: str | None = "pending", limit: int = 50, *, due_only: bool = False, now: datetime | None = None) -> list[dict[str, Any]]:
        norm_filter = "retry_waiting" if status_filter == "failed" else status_filter
        ref_now = now or datetime.now(IST)
        if self._client is not None:
            try:
                q = self._client.table("automation_outbox").select("*").order("created_at", desc=False).limit(limit)
                if norm_filter and norm_filter != "all":
                    q = q.eq("delivery_status", norm_filter)
                if due_only:
                    q = q.lte("next_retry_at", ref_now.isoformat())
                res = q.execute()
                return [self._row_to_event(r) for r in (res.data or [])]
            except Exception as exc:
                logger.warning("Failed listing automation_outbox (%s).", type(exc).__name__)
                return []

        with self._lock:
            items = [dict(i) for i in self._events]
        if norm_filter and norm_filter != "all":
            items = [i for i in items if i.get("deliveryStatus") == norm_filter]
        if due_only:
            filtered = []
            for item in items:
                nxt = _parse_iso(item.get("nextRetryAt"))
                if nxt is None or nxt <= ref_now:
                    filtered.append(item)
            items = filtered
        return items[:limit]

    def get_event(self, *, event_id: str | None = None, event_key: str | None = None) -> dict[str, Any] | None:
        """Exact indexed lookup of a single outbox event by UUID or event_key (no historical row cap)."""
        if not event_id and not event_key:
            return None
        if self._client is not None:
            try:
                q = self._client.table("automation_outbox").select("*")
                if event_id:
                    try:
                        uuid.UUID(str(event_id).strip())
                    except ValueError:
                        return None
                    q = q.eq("id", str(event_id).strip())
                else:
                    q = q.eq("event_key", str(event_key).strip())
                res = q.limit(1).execute()
                rows = res.data or []
                return self._row_to_event(rows[0]) if rows else None
            except Exception as exc:
                logger.warning("Failed exact outbox lookup (%s).", type(exc).__name__)
                return None

        with self._lock:
            for ev in self._events:
                if event_id and ev.get("id") == event_id:
                    return dict(ev)
                if event_key and ev.get("eventKey") == event_key:
                    return dict(ev)
        return None

    def summary_counts(self) -> dict[str, int]:
        counts = {s: 0 for s in sorted(OUTBOX_STATUSES)}
        events = self.list_events(status_filter="all", limit=500)
        for ev in events:
            st = str(ev.get("deliveryStatus", "pending"))
            counts[st] = counts.get(st, 0) + 1
        counts["total"] = len(events)
        return counts

    def claim_due_events(
        self,
        *,
        worker_id: str = "n8n_poller",
        limit: int = 20,
        lease_seconds: int | None = None,
        now: datetime | None = None,
    ) -> list[dict[str, Any]]:
        """
        Atomically lease due `pending`, `retry_waiting`, and lease-expired `processing` events
        so parallel workers never double-claim the same active item.
        """
        ref_now = now or datetime.now(IST)
        lease_s = max(5, int(lease_seconds if lease_seconds is not None else settings.outbox_lease_seconds))
        max_attempts = max(1, int(settings.outbox_max_attempts))

        if self._client is not None:
            try:
                res = self._client.rpc(
                    "claim_automation_outbox_events",
                    {
                        "p_worker_id": worker_id[:120],
                        "p_limit": limit,
                        "p_lease_seconds": lease_s,
                        "p_max_attempts": max_attempts,
                    },
                ).execute()
                return [self._row_to_event(r) for r in (res.data or [])]
            except Exception as exc:
                logger.warning("Failed claiming automation_outbox batch (%s).", type(exc).__name__)
                return []

        lease_until_iso = (ref_now + timedelta(seconds=lease_s)).isoformat()
        now_iso = ref_now.isoformat()
        claimed: list[dict[str, Any]] = []
        with self._lock:
            # Oldest first so retries don't starve
            for item in reversed(self._events):
                if len(claimed) >= limit:
                    break
                st = item.get("deliveryStatus", "pending")
                attempts = int(item.get("attempts", 0))
                if st in ("delivered", "dead_letter") or attempts >= max_attempts:
                    continue
                is_due = False
                if st == "pending":
                    nxt = _parse_iso(item.get("nextRetryAt"))
                    is_due = nxt is None or nxt <= ref_now
                elif st == "retry_waiting":
                    nxt = _parse_iso(item.get("nextRetryAt"))
                    is_due = nxt is not None and nxt <= ref_now
                elif st == "processing":
                    lease_exp = _parse_iso(item.get("leaseExpiresAt"))
                    is_due = lease_exp is not None and lease_exp <= ref_now
                if not is_due:
                    continue
                item["deliveryStatus"] = "processing"
                item["leaseOwner"] = worker_id[:120]
                item["leaseExpiresAt"] = lease_until_iso
                item["lastAttemptAt"] = now_iso
                claimed.append(dict(item))
            if claimed:
                self._persist_local()
        return claimed

    def mark_delivery(
        self,
        event_id: str,
        *,
        status_val: str,
        error_note: str | None = None,
        actor: str = "n8n_automation_service",
        now: datetime | None = None,
    ) -> dict[str, Any] | None:
        if status_val not in ("delivered", "failed", "retry_waiting", "pending", "dead_letter"):
            raise ValueError("Invalid delivery status")
        ref_now = now or datetime.now(IST)
        now_iso = ref_now.isoformat()
        max_attempts = max(1, int(settings.outbox_max_attempts))

        def _compute_next_state(cur_attempts: int) -> tuple[str, int, str | None, str | None]:
            if status_val == "delivered":
                return "delivered", cur_attempts + 1, None, now_iso
            if status_val == "pending":
                return "pending", cur_attempts, now_iso, None
            if status_val == "dead_letter":
                return "dead_letter", cur_attempts + 1, None, None
            next_attempts = cur_attempts + 1
            if next_attempts >= max_attempts:
                return "dead_letter", next_attempts, None, None
            backoff_s = min(1800, 30 * (2 ** min(next_attempts - 1, 6)))
            return "retry_waiting", next_attempts, (ref_now + timedelta(seconds=backoff_s)).isoformat(), None

        if self._client is not None:
            cur_res = self._client.table("automation_outbox").select("*").eq("id", event_id).limit(1).execute()
            rows = cur_res.data or []
            if not rows:
                return None
            row = rows[0]
            cur_attempts = int(row.get("attempts", 0))
            next_status, new_attempts, next_retry, delivered_ts = _compute_next_state(cur_attempts)
            upd = (
                self._client.table("automation_outbox")
                .update(
                    {
                        "delivery_status": next_status,
                        "attempts": new_attempts,
                        "last_error": error_note[:300] if error_note else None,
                        "last_attempt_at": now_iso,
                        "lease_owner": None,
                        "lease_expires_at": None,
                        "delivered_at": delivered_ts or row.get("delivered_at"),
                        "next_retry_at": next_retry,
                    }
                )
                .eq("id", event_id)
                .execute()
            )
            try:
                audit_store.record_entry(
                    action=f"automation_{next_status}",
                    target_id=event_id,
                    operator_role=actor,
                    notes=f"{row.get('event_type')} attempt={new_attempts} ({error_note or 'ok'})",
                    strict_db=False,
                )
            except Exception:
                pass
            return self._row_to_event((upd.data or rows)[0])

        with self._lock:
            for item in self._events:
                if item["id"] == event_id:
                    cur_attempts = int(item.get("attempts", 0))
                    next_status, new_attempts, next_retry, delivered_ts = _compute_next_state(cur_attempts)
                    item["attempts"] = new_attempts
                    item["deliveryStatus"] = next_status
                    item["lastError"] = error_note[:300] if error_note else None
                    item["lastAttemptAt"] = now_iso
                    item["leaseOwner"] = None
                    item["leaseExpiresAt"] = None
                    if delivered_ts:
                        item["deliveredAt"] = delivered_ts
                    item["nextRetryAt"] = next_retry
                    self._persist_local()
                    try:
                        audit_store.record_entry(
                            action=f"automation_{next_status}",
                            target_id=event_id,
                            operator_role=actor,
                            notes=f"{item.get('eventType')} attempt={new_attempts} ({error_note or 'ok'})",
                            strict_db=False,
                        )
                    except Exception:
                        pass
                    return dict(item)
        return None

    async def dispatch_pending_to_webhook(
        self,
        limit: int = 20,
        *,
        worker_id: str = "webhook_dispatcher",
        now: datetime | None = None,
    ) -> dict[str, Any]:
        """Claim due pending/retry_waiting/expired-lease events and push with timestamped HMAC-SHA256 signature."""
        url = settings.n8n_webhook_url.strip()
        if not url:
            return {"configured": False, "attempted": 0, "delivered": 0, "failed": 0, "deadLettered": 0}
        due_batch = self.claim_due_events(worker_id=worker_id, limit=limit, now=now)
        delivered = 0
        failed = 0
        dead_lettered = 0
        async with httpx.AsyncClient(timeout=5.0) as client:
            for ev in due_batch:
                body_bytes = json.dumps(ev, separators=(",", ":"), sort_keys=True).encode("utf-8")
                headers = {"Content-Type": "application/json", "X-FloodGuard-Event-Key": ev["eventKey"]}
                secret = settings.n8n_webhook_secret.strip()
                if secret:
                    ts_hdr, sig_hdr = sign_webhook_payload(secret, body_bytes)
                    headers["X-FloodGuard-Timestamp"] = ts_hdr
                    headers["X-FloodGuard-Signature"] = sig_hdr
                try:
                    resp = await client.post(url, content=body_bytes, headers=headers)
                    resp.raise_for_status()
                    self.mark_delivery(ev["id"], status_val="delivered", now=now)
                    delivered += 1
                except Exception as exc:
                    upd = self.mark_delivery(
                        ev["id"],
                        status_val="failed",
                        error_note=f"{type(exc).__name__}: {exc}",
                        now=now,
                    )
                    if upd and upd.get("deliveryStatus") == "dead_letter":
                        dead_lettered += 1
                    else:
                        failed += 1
        return {
            "configured": True,
            "attempted": len(due_batch),
            "delivered": delivered,
            "failed": failed,
            "deadLettered": dead_lettered,
        }


outbox_store = AutomationOutboxStore()
