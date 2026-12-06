from __future__ import annotations

import logging
import re
import threading
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx

from app.config import settings
from app.services.automation import outbox_store
from app.services.incidents import incident_store
from app.services.storage_utils import (
    DatabasePersistenceError,
    atomic_read_json,
    atomic_write_json,
    init_supabase_client,
    is_production_env,
    persistence_health,
)
from app.services.supabase_db import report_store

IST = timezone(timedelta(hours=5, minutes=30))
logger = logging.getLogger("floodguard.notifications")

EXPO_TOKEN_RE = re.compile(r"^Expo(?:nent)?PushToken\[[A-Za-z0-9._:/+=-]{8,200}\]$")
ALLOWED_PLATFORMS = {"android", "ios"}
ALLOWED_CATEGORIES = {
    "citizen_report",
    "verification",
    "road_closure",
    "incident",
    "weather_alert",
    "system",
}
DEFAULT_CITIZEN_CATEGORIES = ["road_closure", "incident", "verification", "weather_alert"]


def _mask_push_token(token: str) -> str:
    tok = str(token or "")
    if len(tok) <= 24:
        return "ExpoPushToken[***]"
    return f"{tok[:18]}***{tok[-5:]}"


def _parse_iso(raw: str | None) -> datetime | None:
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=IST)
        return dt
    except Exception:
        return None


def validate_expo_push_token(token: str) -> str:
    cleaned = str(token or "").strip()
    if not EXPO_TOKEN_RE.match(cleaned):
        raise ValueError("Invalid Expo push token format. Expected ExponentPushToken[...] or ExpoPushToken[...].")
    return cleaned


class NotificationStore:
    """
    Persistent notification centre + Expo mobile push delivery store.
    - Separates in-app inbox durability from push delivery jobs (`notification_deliveries`).
    - Authoritative on eligibility, verification semantics, ward targeting, and token security.
    - Never exposes raw Expo push tokens in public/operator responses or logs.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._client = None
        self._local_path = Path(settings.data_dir) / "local_notifications.json"
        self._notifications: list[dict[str, Any]] = []
        self._recipients: list[dict[str, Any]] = []
        self._preferences: dict[str, dict[str, Any]] = {}
        self._devices: list[dict[str, Any]] = []
        self._deliveries: list[dict[str, Any]] = []
        self._receipt_lock = threading.Lock()
        self._receipt_lease_until: datetime | None = None
        self._init_supabase()
        self._load_local()

    def _init_supabase(self) -> None:
        self._client = init_supabase_client("notifications")

    def _load_local(self) -> None:
        data = atomic_read_json(self._local_path, {})
        if not isinstance(data, dict):
            data = {}
        self._notifications = list(data.get("notifications") or [])
        self._recipients = list(data.get("recipients") or [])
        self._preferences = dict(data.get("preferences") or {})
        self._devices = list(data.get("devices") or [])
        self._deliveries = list(data.get("deliveries") or [])

    def _persist_local(self) -> None:
        atomic_write_json(
            self._local_path,
            {
                "notifications": self._notifications[:400],
                "recipients": self._recipients[:1200],
                "preferences": self._preferences,
                "devices": self._devices[:400],
                "deliveries": self._deliveries[:1500],
            },
        )

    def reset_local_state(self) -> None:
        with self._lock:
            self._notifications = []
            self._recipients = []
            self._preferences = {}
            self._devices = []
            self._deliveries = []
            if self._local_path.exists():
                try:
                    self._local_path.unlink()
                except Exception:
                    pass

    @staticmethod
    def _pref_key(recipient_type: str, recipient_id: str) -> str:
        return f"{recipient_type}:{recipient_id}"

    @staticmethod
    def _normalize_pref(raw: dict[str, Any] | None, recipient_type: str, recipient_id: str) -> dict[str, Any]:
        default_enabled = recipient_type == "operator"
        if not raw:
            return {
                "recipientType": recipient_type,
                "recipientId": recipient_id,
                "notificationsEnabled": default_enabled,
                "pushEnabled": False,
                "subscribedWards": [],
                "enabledCategories": list(DEFAULT_CITIZEN_CATEGORIES if recipient_type == "citizen_device" else sorted(ALLOWED_CATEGORIES)),
                "updatedAt": None,
            }
        return {
            "recipientType": recipient_type,
            "recipientId": recipient_id,
            "notificationsEnabled": bool(raw.get("notifications_enabled", raw.get("notificationsEnabled", default_enabled))),
            "pushEnabled": bool(raw.get("push_enabled", raw.get("pushEnabled", False))),
            "subscribedWards": list(raw.get("subscribed_wards", raw.get("subscribedWards", [])) or []),
            "enabledCategories": list(raw.get("enabled_categories", raw.get("enabledCategories", DEFAULT_CITIZEN_CATEGORIES)) or []),
            "updatedAt": raw.get("updated_at", raw.get("updatedAt")),
        }

    @staticmethod
    def _public_device_view(dev: dict[str, Any]) -> dict[str, Any]:
        raw_tok = dev.get("expo_push_token") or dev.get("expoPushToken") or ""
        return {
            "id": str(dev["id"]),
            "platform": dev.get("platform"),
            "appId": dev.get("app_id", dev.get("appId")),
            "appVersion": dev.get("app_version", dev.get("appVersion")),
            "tokenStatus": dev.get("token_status", dev.get("tokenStatus", "active")),
            "tokenPreview": _mask_push_token(raw_tok),
            "lastRegisteredAt": dev.get("registered_at", dev.get("registeredAt")),
            "lastSeenAt": dev.get("last_seen_at", dev.get("lastSeenAt")),
            "lastPushAt": dev.get("last_push_at", dev.get("lastPushAt")),
            "revokedAt": dev.get("revoked_at", raw_tok and dev.get("revokedAt")),
            "lastError": dev.get("last_error", dev.get("lastError")),
        }

    # ------------------------------------------------------------------
    # Preferences & Opt-in Device Management
    # ------------------------------------------------------------------
    def get_preferences(self, recipient_type: str, recipient_id: str) -> dict[str, Any]:
        if self._client is not None:
            try:
                res = (
                    self._client.table("notification_preferences")
                    .select("*")
                    .eq("recipient_type", recipient_type)
                    .eq("recipient_id", recipient_id)
                    .limit(1)
                    .execute()
                )
                rows = res.data or []
                return self._normalize_pref(rows[0] if rows else None, recipient_type, recipient_id)
            except Exception as exc:
                persistence_health.record_db_failure("notifications.get_preferences", exc, is_write=False)
                if is_production_env():
                    raise DatabasePersistenceError("Failed loading notification preferences.") from exc

        with self._lock:
            row = self._preferences.get(self._pref_key(recipient_type, recipient_id))
            return self._normalize_pref(row, recipient_type, recipient_id)

    def update_preferences(
        self,
        recipient_type: str,
        recipient_id: str,
        *,
        notifications_enabled: bool | None = None,
        push_enabled: bool | None = None,
        subscribed_wards: list[str] | None = None,
        enabled_categories: list[str] | None = None,
    ) -> dict[str, Any]:
        current = self.get_preferences(recipient_type, recipient_id)
        now_iso = datetime.now(IST).isoformat()
        next_notif = current["notificationsEnabled"] if notifications_enabled is None else bool(notifications_enabled)
        next_push = current["pushEnabled"] if push_enabled is None else bool(push_enabled)
        if not next_notif:
            next_push = False

        wards = current["subscribedWards"]
        if subscribed_wards is not None:
            clean_wards: list[str] = []
            seen_w: set[str] = set()
            for w in subscribed_wards[:30]:
                cw = str(w).strip()[:16]
                if cw and cw not in seen_w:
                    seen_w.add(cw)
                    clean_wards.append(cw)
            wards = clean_wards

        cats = current["enabledCategories"]
        if enabled_categories is not None:
            cats = [c for c in dict.fromkeys(str(x).strip() for x in enabled_categories) if c in ALLOWED_CATEGORIES]

        row_data = {
            "recipient_type": recipient_type,
            "recipient_id": recipient_id,
            "notifications_enabled": next_notif,
            "push_enabled": next_push,
            "subscribed_wards": wards,
            "enabled_categories": cats,
            "updated_at": now_iso,
        }

        if self._client is not None:
            try:
                res = (
                    self._client.table("notification_preferences")
                    .upsert(row_data, on_conflict="recipient_type,recipient_id")
                    .execute()
                )
                rows = res.data or [row_data]
                persistence_health.record_db_success("notifications.update_preferences")
                return self._normalize_pref(rows[0], recipient_type, recipient_id)
            except Exception as exc:
                persistence_health.record_db_failure("notifications.update_preferences", exc, is_write=True)
                raise DatabasePersistenceError("Failed saving notification preferences.") from exc

        if is_production_env():
            raise DatabasePersistenceError("Notification database unavailable in production.")

        with self._lock:
            self._preferences[self._pref_key(recipient_type, recipient_id)] = row_data
            self._persist_local()
        return self._normalize_pref(row_data, recipient_type, recipient_id)

    def register_device(
        self,
        *,
        recipient_type: str,
        recipient_id: str,
        expo_push_token: str,
        platform: str,
        app_id: str,
        app_version: str | None = None,
    ) -> dict[str, Any]:
        tok = validate_expo_push_token(expo_push_token)
        plat = str(platform or "").strip().lower()
        if plat not in ALLOWED_PLATFORMS:
            raise ValueError("Platform must be 'android' or 'ios'.")
        clean_app = str(app_id or "").strip()
        if clean_app != settings.expo_expected_app_id:
            raise ValueError(f"Unsupported appId '{clean_app}'. Expected '{settings.expo_expected_app_id}'.")

        now_iso = datetime.now(IST).isoformat()
        clean_ver = str(app_version).strip()[:40] if app_version else None

        if self._client is not None:
            try:
                existing_res = (
                    self._client.table("push_device_registrations")
                    .select("*")
                    .eq("expo_push_token", tok)
                    .limit(1)
                    .execute()
                )
                rows = existing_res.data or []
                if rows:
                    dev_id = rows[0]["id"]
                    upd = (
                        self._client.table("push_device_registrations")
                        .update(
                            {
                                "client_id_hash": recipient_id,
                                "recipient_type": recipient_type,
                                "recipient_id": recipient_id,
                                "platform": plat,
                                "app_id": clean_app,
                                "app_version": clean_ver,
                                "token_status": "active",
                                "revoked_at": None,
                                "last_error": None,
                                "last_seen_at": now_iso,
                            }
                        )
                        .eq("id", dev_id)
                        .execute()
                    )
                    dev_row = (upd.data or rows)[0]
                else:
                    ins = (
                        self._client.table("push_device_registrations")
                        .insert(
                            {
                                "client_id_hash": recipient_id,
                                "recipient_type": recipient_type,
                                "recipient_id": recipient_id,
                                "expo_push_token": tok,
                                "platform": plat,
                                "app_id": clean_app,
                                "app_version": clean_ver,
                                "token_status": "active",
                                "registered_at": now_iso,
                                "last_seen_at": now_iso,
                            }
                        )
                        .execute()
                    )
                    dev_row = (ins.data or [])[0]
                # Enable push + notifications in preferences while keeping subscribed_wards explicit
                self.update_preferences(
                    recipient_type,
                    recipient_id,
                    notifications_enabled=True,
                    push_enabled=True,
                )
                persistence_health.record_db_success("notifications.register_device")
                return self._public_device_view(dev_row)
            except DatabasePersistenceError:
                raise
            except Exception as exc:
                persistence_health.record_db_failure("notifications.register_device", exc, is_write=True)
                raise DatabasePersistenceError("Failed registering push device.") from exc

        if is_production_env():
            raise DatabasePersistenceError("Push device database unavailable in production.")

        with self._lock:
            found = None
            for d in self._devices:
                if d["expo_push_token"] == tok:
                    found = d
                    break
            if found is not None:
                found["client_id_hash"] = recipient_id
                found["recipient_type"] = recipient_type
                found["recipient_id"] = recipient_id
                found["platform"] = plat
                found["app_id"] = clean_app
                found["app_version"] = clean_ver
                found["token_status"] = "active"
                found["revoked_at"] = None
                found["last_error"] = None
                found["last_seen_at"] = now_iso
                dev_row = dict(found)
            else:
                dev_row = {
                    "id": str(uuid.uuid4()),
                    "client_id_hash": recipient_id,
                    "recipient_type": recipient_type,
                    "recipient_id": recipient_id,
                    "expo_push_token": tok,
                    "platform": plat,
                    "app_id": clean_app,
                    "app_version": clean_ver,
                    "token_status": "active",
                    "registered_at": now_iso,
                    "last_seen_at": now_iso,
                    "last_push_at": None,
                    "revoked_at": None,
                    "last_error": None,
                }
                self._devices.insert(0, dev_row)
            self._persist_local()

        self.update_preferences(
            recipient_type,
            recipient_id,
            notifications_enabled=True,
            push_enabled=True,
        )
        return self._public_device_view(dev_row)

    def revoke_device(
        self,
        *,
        recipient_type: str,
        recipient_id: str,
        device_id: str | None = None,
        reason: str = "User disabled push notifications",
    ) -> int:
        now_iso = datetime.now(IST).isoformat()
        revoked_ids: list[str] = []

        if self._client is not None:
            try:
                q = (
                    self._client.table("push_device_registrations")
                    .select("id")
                    .eq("recipient_type", recipient_type)
                    .eq("recipient_id", recipient_id)
                    .eq("token_status", "active")
                )
                if device_id:
                    q = q.eq("id", device_id)
                rows = q.execute().data or []
                revoked_ids = [str(r["id"]) for r in rows]
                if revoked_ids:
                    (
                        self._client.table("push_device_registrations")
                        .update({"token_status": "revoked", "revoked_at": now_iso, "last_error": reason[:200]})
                        .in_("id", revoked_ids)
                        .execute()
                    )
                    (
                        self._client.table("notification_deliveries")
                        .update({"delivery_status": "failed", "last_error": reason[:200], "next_retry_at": None})
                        .in_("device_id", revoked_ids)
                        .in_("delivery_status", ["pending", "retry_waiting"])
                        .execute()
                    )
                rem_active = (
                    self._client.table("push_device_registrations")
                    .select("id")
                    .eq("recipient_type", recipient_type)
                    .eq("recipient_id", recipient_id)
                    .eq("token_status", "active")
                    .execute()
                ).data or []
                if not rem_active:
                    self.update_preferences(recipient_type, recipient_id, push_enabled=False)
                return len(revoked_ids)
            except Exception as exc:
                persistence_health.record_db_failure("notifications.revoke_device", exc, is_write=True)
                raise DatabasePersistenceError("Failed revoking device token.") from exc

        with self._lock:
            for d in self._devices:
                if (
                    d["recipient_type"] == recipient_type
                    and d["recipient_id"] == recipient_id
                    and d.get("token_status") == "active"
                    and (not device_id or d["id"] == device_id)
                ):
                    d["token_status"] = "revoked"
                    d["revoked_at"] = now_iso
                    d["last_error"] = reason[:200]
                    revoked_ids.append(d["id"])
            if revoked_ids:
                for dl in self._deliveries:
                    if dl.get("device_id") in revoked_ids and dl.get("delivery_status") in ("pending", "retry_waiting"):
                        dl["delivery_status"] = "failed"
                        dl["last_error"] = reason[:200]
                        dl["next_retry_at"] = None
                self._persist_local()
            still_active = any(
                d["recipient_type"] == recipient_type
                and d["recipient_id"] == recipient_id
                and d.get("token_status") == "active"
                for d in self._devices
            )
        if not still_active:
            self.update_preferences(recipient_type, recipient_id, push_enabled=False)
        return len(revoked_ids)

    def get_device_status(self, *, recipient_type: str, recipient_id: str) -> dict[str, Any]:
        prefs = self.get_preferences(recipient_type, recipient_id)
        devices: list[dict[str, Any]] = []
        if self._client is not None:
            try:
                rows = (
                    self._client.table("push_device_registrations")
                    .select("*")
                    .eq("recipient_type", recipient_type)
                    .eq("recipient_id", recipient_id)
                    .order("registered_at", desc=True)
                    .limit(20)
                    .execute()
                ).data or []
                devices = [self._public_device_view(r) for r in rows]
            except Exception as exc:
                persistence_health.record_db_failure("notifications.get_device_status", exc, is_write=False)
        else:
            with self._lock:
                devices = [
                    self._public_device_view(d)
                    for d in self._devices
                    if d["recipient_type"] == recipient_type and d["recipient_id"] == recipient_id
                ]
        active_devices = [d for d in devices if d["tokenStatus"] == "active"]
        return {
            "registered": len(active_devices) > 0,
            "activeDeviceCount": len(active_devices),
            "devices": devices,
            "preferences": prefs,
        }

    # ------------------------------------------------------------------
    # Event-to-Recipient Policy & Authoritative Processing
    # ------------------------------------------------------------------
    def _eligible_citizen_subscribers(self, *, ward: str | None, category: str, extra_client_hashes: set[str] | None = None) -> list[str]:
        """Return opted-in citizen recipient hashes eligible for ward + category (never invents recipients)."""
        matched: set[str] = set()
        if extra_client_hashes:
            for ch in extra_client_hashes:
                if not ch:
                    continue
                pref = self.get_preferences("citizen_device", ch)
                if pref["notificationsEnabled"] and category in pref["enabledCategories"]:
                    matched.add(ch)

        if not ward:
            return sorted(matched)

        if self._client is not None:
            try:
                rows = (
                    self._client.table("notification_preferences")
                    .select("recipient_id, subscribed_wards, enabled_categories")
                    .eq("recipient_type", "citizen_device")
                    .eq("notifications_enabled", True)
                    .execute()
                ).data or []
                for row in rows:
                    wards = row.get("subscribed_wards") or []
                    cats = row.get("enabled_categories") or []
                    if ward in wards and category in cats:
                        matched.add(str(row["recipient_id"]))
            except Exception as exc:
                persistence_health.record_db_failure("notifications.eligible_subscribers", exc, is_write=False)
        else:
            with self._lock:
                for p in self._preferences.values():
                    if (
                        p.get("recipient_type") == "citizen_device"
                        and p.get("notifications_enabled") is True
                        and ward in (p.get("subscribed_wards") or [])
                        and category in (p.get("enabled_categories") or [])
                    ):
                        matched.add(str(p["recipient_id"]))
        return sorted(matched)

    def _active_devices_for_recipients(self, recipients: list[tuple[str, str]]) -> list[dict[str, Any]]:
        if not recipients:
            return []
        rec_set = set(recipients)
        out: list[dict[str, Any]] = []

        if self._client is not None:
            try:
                rec_ids = list({rid for _, rid in recipients})
                prefs_rows = (
                    self._client.table("notification_preferences")
                    .select("recipient_type, recipient_id, notifications_enabled, push_enabled")
                    .in_("recipient_id", rec_ids)
                    .execute()
                ).data or []
                push_allowed = {
                    (r["recipient_type"], r["recipient_id"])
                    for r in prefs_rows
                    if r.get("notifications_enabled") and r.get("push_enabled")
                }
                dev_rows = (
                    self._client.table("push_device_registrations")
                    .select("*")
                    .eq("token_status", "active")
                    .in_("recipient_id", rec_ids)
                    .execute()
                ).data or []
                for d in dev_rows:
                    key = (d["recipient_type"], d["recipient_id"])
                    if key in rec_set and key in push_allowed:
                        out.append(d)
                return out
            except Exception as exc:
                persistence_health.record_db_failure("notifications.active_devices", exc, is_write=False)
                return []

        with self._lock:
            for d in self._devices:
                if d.get("token_status") != "active":
                    continue
                key = (d["recipient_type"], d["recipient_id"])
                if key not in rec_set:
                    continue
                pref = self._preferences.get(self._pref_key(*key))
                if pref and pref.get("notifications_enabled") and pref.get("push_enabled"):
                    out.append(dict(d))
        return out

    def _find_report(self, report_id: str | None) -> dict[str, Any] | None:
        if not report_id:
            return None
        return report_store.get_internal_report_for_notifications(report_id)

    def _find_incident(self, incident_id: str | None) -> dict[str, Any] | None:
        if not incident_id:
            return None
        for i in incident_store.list_incidents():
            if i.get("id") == incident_id:
                return i
        return None

    def _build_notification_plan(self, outbox_ev: dict[str, Any]) -> tuple[dict[str, Any] | None, list[tuple[str, str]], str | None]:
        ev_type = str(outbox_ev["eventType"])
        payload = dict(outbox_ev.get("payload") or {})
        ev_key = str(outbox_ev["eventKey"])

        if ev_type == "report.created":
            report_id = payload.get("reportId") or outbox_ev.get("entityId")
            rep = self._find_report(report_id)
            ward = (rep or payload).get("ward") or "Mumbai"
            hz = str((rep or payload).get("hazardType", "waterlogging")).replace("_", " ")
            sev = str((rep or payload).get("severity", "caution")).upper()
            notif = {
                "event_key": ev_key,
                "outbox_event_id": outbox_ev["id"],
                "event_type": ev_type,
                "title": f"New Citizen Observation (Ward {ward})",
                "message": f"Unverified {hz} report ({sev}) submitted for Ward {ward}. Operator triage required; not an official alert.",
                "priority": "normal",
                "category": "citizen_report",
                "target_workspace": "civic",
                "report_id": report_id,
                "incident_id": None,
                "ward": ward,
                "source_verification_status": str((rep or payload).get("evidenceStatus", "reported")),
                "metadata": {"hazardType": (rep or payload).get("hazardType"), "severity": sev},
            }
            return notif, [("operator", "civic_operator")], None

        if ev_type == "report.confirmation_threshold":
            report_id = payload.get("reportId") or outbox_ev.get("entityId")
            rep = self._find_report(report_id)
            ward = (rep or payload).get("ward") or "Mumbai"
            upvotes = (rep or payload).get("upvotes") or 3
            notif = {
                "event_key": ev_key,
                "outbox_event_id": outbox_ev["id"],
                "event_type": ev_type,
                "title": f"Peer Confirmation Threshold ({ward})",
                "message": f"Report reached {upvotes} peer confirmations in Ward {ward} (pending operator verification; confirmation ≠ verified).",
                "priority": "high",
                "category": "verification",
                "target_workspace": "civic",
                "report_id": report_id,
                "incident_id": None,
                "ward": ward,
                "source_verification_status": str((rep or payload).get("evidenceStatus", "reported")),
                "metadata": {"upvotes": upvotes},
            }
            return notif, [("operator", "civic_operator")], None

        if ev_type in ("report.verified", "road_closure.recorded"):
            report_id = payload.get("reportId") or outbox_ev.get("entityId")
            rep = self._find_report(report_id)
            ev_status = str((rep or payload).get("evidenceStatus", "verified"))
            if ev_status != "verified":
                return None, [], "report_not_verified_on_authoritative_check"
            ward = (rep or payload).get("ward") or "Mumbai"
            hz = str((rep or payload).get("hazardType", "waterlogging")).replace("_", " ")
            is_closure = ev_type == "road_closure.recorded" or (rep or payload).get("hazardType") in ("road_closure", "subway_flood")
            cat = "road_closure" if is_closure else "verification"
            creator_hashes: set[str] = set()
            if rep and rep.get("creatorNotifyHash"):
                creator_hashes.add(str(rep["creatorNotifyHash"]))
            citizen_recs = self._eligible_citizen_subscribers(ward=ward, category=cat, extra_client_hashes=creator_hashes)
            recipients = [("operator", "civic_operator")] + [("citizen_device", cid) for cid in citizen_recs]
            notif = {
                "event_key": ev_key,
                "outbox_event_id": outbox_ev["id"],
                "event_type": ev_type,
                "title": f"{'Verified Road Closure' if is_closure else 'Operator-Verified Hazard'} (Ward {ward})",
                "message": (
                    f"Operator verified {hz} in Ward {ward}. Safe routing excludes confirmed closures; not a statutory BMC/IMD bulletin."
                    if is_closure
                    else f"Operator verified {hz} observation in Ward {ward}."
                ),
                "priority": "urgent" if is_closure else "high",
                "category": cat,
                "target_workspace": "all",
                "report_id": report_id,
                "incident_id": None,
                "ward": ward,
                "source_verification_status": "verified",
                "metadata": {"hazardType": (rep or payload).get("hazardType"), "operationalStatus": (rep or payload).get("operationalStatus", "active")},
            }
            return notif, recipients, None

        if ev_type == "report.transition":
            report_id = payload.get("reportId") or outbox_ev.get("entityId")
            rep = self._find_report(report_id)
            ev_status = str((rep or payload).get("evidenceStatus", "reported"))
            op_status = str((rep or payload).get("operationalStatus", "active"))
            ward = (rep or payload).get("ward") or "Mumbai"
            if ev_status == "rejected":
                return None, [], "rejected_report_no_public_alert"
            if op_status == "resolved":
                creator_hashes = {str(rep["creatorNotifyHash"])} if (rep and rep.get("creatorNotifyHash")) else set()
                citizen_recs = self._eligible_citizen_subscribers(ward=ward, category="verification", extra_client_hashes=creator_hashes)
                recipients = [("operator", "civic_operator")] + [("citizen_device", cid) for cid in citizen_recs]
                notif = {
                    "event_key": ev_key,
                    "outbox_event_id": outbox_ev["id"],
                    "event_type": ev_type,
                    "title": f"Hazard Marked Resolved (Ward {ward})",
                    "message": f"Operator marked hazard in Ward {ward} operationally resolved (evidence status preserved as {ev_status}).",
                    "priority": "normal",
                    "category": "verification",
                    "target_workspace": "all",
                    "report_id": report_id,
                    "incident_id": None,
                    "ward": ward,
                    "source_verification_status": ev_status,
                    "metadata": {"operationalStatus": "resolved"},
                }
                return notif, recipients, None
            if ev_status == "corroborated":
                notif = {
                    "event_key": ev_key,
                    "outbox_event_id": outbox_ev["id"],
                    "event_type": ev_type,
                    "title": f"Multi-Report Corroboration (Ward {ward})",
                    "message": f"Nearby citizen observations corroborated in Ward {ward}; awaiting operator verification.",
                    "priority": "normal",
                    "category": "verification",
                    "target_workspace": "civic",
                    "report_id": report_id,
                    "incident_id": None,
                    "ward": ward,
                    "source_verification_status": "corroborated",
                    "metadata": {"operationalStatus": op_status},
                }
                return notif, [("operator", "civic_operator")], None
            return None, [], f"no_notification_policy_for_transition_{ev_status}_{op_status}"

        if ev_type == "incident.created":
            inc_id = payload.get("incidentId") or outbox_ev.get("entityId")
            inc = self._find_incident(inc_id)
            if inc and inc.get("isSimulated"):
                return None, [], "simulated_incident_excluded"
            ward = (inc or payload).get("ward") or "Mumbai"
            sev = str((inc or payload).get("severity", "high")).lower()
            ev_cls = str((inc or payload).get("evidenceClassification", "predicted_risk"))
            recipients: list[tuple[str, str]] = [("operator", "civic_operator")]
            if ev_cls == "verified" and sev in ("high", "severe"):
                citizen_recs = self._eligible_citizen_subscribers(ward=ward, category="incident")
                recipients.extend(("citizen_device", cid) for cid in citizen_recs)
            notif = {
                "event_key": ev_key,
                "outbox_event_id": outbox_ev["id"],
                "event_type": ev_type,
                "title": f"Incident Created (Ward {ward})",
                "message": f"Dispatch incident ({sev.upper()}, source: {ev_cls}) active in Ward {ward}.",
                "priority": "urgent" if sev == "severe" else "high",
                "category": "incident",
                "target_workspace": "all" if len(recipients) > 1 else "emergency",
                "report_id": None,
                "incident_id": inc_id,
                "ward": ward,
                "source_verification_status": ev_cls,
                "metadata": {"severity": sev, "status": (inc or payload).get("status", "new")},
            }
            return notif, recipients, None

        if ev_type == "incident.resolved":
            inc_id = payload.get("incidentId") or outbox_ev.get("entityId")
            inc = self._find_incident(inc_id)
            if inc and inc.get("isSimulated"):
                return None, [], "simulated_incident_excluded"
            ward = (inc or payload).get("ward") or "Mumbai"
            ev_cls = str((inc or payload).get("evidenceClassification", "verified"))
            recipients = [("operator", "civic_operator")]
            if ev_cls == "verified":
                citizen_recs = self._eligible_citizen_subscribers(ward=ward, category="incident")
                recipients.extend(("citizen_device", cid) for cid in citizen_recs)
            notif = {
                "event_key": ev_key,
                "outbox_event_id": outbox_ev["id"],
                "event_type": ev_type,
                "title": f"Incident Resolved (Ward {ward})",
                "message": f"Operational dispatch incident in Ward {ward} marked resolved.",
                "priority": "normal",
                "category": "incident",
                "target_workspace": "all" if len(recipients) > 1 else "emergency",
                "report_id": None,
                "incident_id": inc_id,
                "ward": ward,
                "source_verification_status": ev_cls,
                "metadata": {"status": "resolved"},
            }
            return notif, recipients, None

        if ev_type == "weather.updated":
            rain_1h = float(payload.get("rainfall1hMm") or 0.0)
            f6h = float(payload.get("forecastNext6hMm") or 0.0)
            tidal_lock = bool(payload.get("tidalLockActive", False))
            status_txt = str(payload.get("status", "live"))
            if status_txt in ("simulated", "unavailable", "invalid_timestamp"):
                return None, [], f"weather_status_{status_txt}_excluded"
            threshold_met = rain_1h >= 35.0 or f6h >= 80.0 or (tidal_lock and rain_1h >= 15.0)
            if not threshold_met:
                return None, [], "weather_below_alert_threshold"
            # Notify operators + citizen devices subscribed to weather_alert category with explicit opted-in wards
            recipients = [("operator", "civic_operator")]
            if self._client is not None:
                rows = (
                    self._client.table("notification_preferences")
                    .select("recipient_id, subscribed_wards, enabled_categories")
                    .eq("recipient_type", "citizen_device")
                    .eq("notifications_enabled", True)
                    .execute()
                ).data or []
                for row in rows:
                    if (row.get("subscribed_wards") or []) and "weather_alert" in (row.get("enabled_categories") or []):
                        recipients.append(("citizen_device", str(row["recipient_id"])))
            else:
                with self._lock:
                    for p in self._preferences.values():
                        if (
                            p.get("recipient_type") == "citizen_device"
                            and p.get("notifications_enabled")
                            and (p.get("subscribed_wards") or [])
                            and "weather_alert" in (p.get("enabled_categories") or [])
                        ):
                            recipients.append(("citizen_device", str(p["recipient_id"])))
            notif = {
                "event_key": ev_key,
                "outbox_event_id": outbox_ev["id"],
                "event_type": ev_type,
                "title": "Heavy Monsoon NWP Weather Advisory (Greater Mumbai)",
                "message": f"Open-Meteo gridded forecast: {rain_1h:.1f} mm/hr, +6h {f6h:.0f} mm{' + high-tide lock' if tidal_lock else ''}. Model estimate only — verify IMD Mumbai.",
                "priority": "high",
                "category": "weather_alert",
                "target_workspace": "all",
                "report_id": None,
                "incident_id": None,
                "ward": "Greater Mumbai",
                "source_verification_status": "predicted_risk",
                "metadata": {"rainfall1hMm": rain_1h, "forecastNext6hMm": f6h, "tidalLockActive": tidal_lock},
            }
            return notif, recipients, None

        if ev_type == "rescue.sos_created":
            ward = str(payload.get("ward") or "Mumbai")
            landmark = str(payload.get("landmark") or "").strip()
            sev = str(payload.get("hazardSeverity") or "Knee-Deep")
            people = int(payload.get("peopleCount") or 1)
            loc_note = f" near {landmark}" if landmark else ""
            notif = {
                "event_key": ev_key,
                "outbox_event_id": outbox_ev["id"],
                "event_type": ev_type,
                "title": f"Rescue SOS Request (Ward {ward})",
                "message": f"SOS received for {people} person(s) in Ward {ward}{loc_note} ({sev}). Emergency dispatch review required.",
                "priority": "urgent",
                "category": "incident_alert",
                "target_workspace": "emergency",
                "report_id": None,
                "incident_id": None,
                "ward": ward,
                "source_verification_status": "reported",
                "metadata": {"hazardSeverity": sev, "peopleCount": people, "landmark": landmark},
            }
            return notif, [("operator", "emergency_operator")], None

        if ev_type == "rescue.volunteer_assigned":
            ward = str(payload.get("ward") or "Mumbai")
            vol_name = str(payload.get("volunteerName") or "Rescue Volunteer")
            specialty = str(payload.get("specialty") or "Field Response")
            notif = {
                "event_key": ev_key,
                "outbox_event_id": outbox_ev["id"],
                "event_type": ev_type,
                "title": f"Rescue Volunteer Assigned (Ward {ward})",
                "message": f"{vol_name} ({specialty}) has been dispatched in Ward {ward}.",
                "priority": "high",
                "category": "incident_alert",
                "target_workspace": "emergency",
                "report_id": None,
                "incident_id": None,
                "ward": ward,
                "source_verification_status": "verified",
                "metadata": {"volunteerName": vol_name, "specialty": specialty},
            }
            return notif, [("operator", "emergency_operator")], None

        if ev_type == "rescue.all_safe_broadcast":
            ward = str(payload.get("ward") or "Mumbai")
            zone_name = str(payload.get("zoneName") or "Rescue Zone")
            msg = str(payload.get("message") or f"{zone_name} in Ward {ward} has been marked All-Safe.")
            citizen_recs = self._eligible_citizen_subscribers(ward=ward, category="incident_alert")
            recipients = [("operator", "emergency_operator")] + [("citizen_device", cid) for cid in citizen_recs]
            notif = {
                "event_key": ev_key,
                "outbox_event_id": outbox_ev["id"],
                "event_type": ev_type,
                "title": f"All-Safe Broadcast: {zone_name} (Ward {ward})",
                "message": msg,
                "priority": "normal",
                "category": "incident_alert",
                "target_workspace": "all",
                "report_id": None,
                "incident_id": None,
                "ward": ward,
                "source_verification_status": "verified",
                "metadata": {"zoneName": zone_name},
            }
            return notif, recipients, None

        return None, [], f"unsupported_event_type:{ev_type}"

    def process_outbox_event(self, *, outbox_event_id: str | None = None, event_key: str | None = None) -> dict[str, Any]:
        """
        Authoritatively resolve an automation_outbox record via exact indexed lookup,
        enforce notification policy, persist idempotent in-app notifications,
        and enqueue durable Expo push delivery jobs.
        """
        target_ev = outbox_store.get_event(event_id=outbox_event_id, event_key=event_key)
        if target_ev is None:
            raise ValueError("Authoritative automation_outbox event not found.")
        if target_ev.get("deliveryStatus") == "dead_letter":
            return {
                "processed": True,
                "skipped": True,
                "skippedReason": "outbox_event_dead_lettered",
                "notificationId": None,
                "eventKey": target_ev["eventKey"],
                "eventType": target_ev["eventType"],
                "inAppRecipientCount": 0,
                "pushJobsQueued": 0,
            }

        notif_spec, recipients, skip_reason = self._build_notification_plan(target_ev)
        if notif_spec is None:
            return {
                "processed": True,
                "skipped": True,
                "skippedReason": skip_reason or "no_eligible_notification",
                "notificationId": None,
                "eventKey": target_ev["eventKey"],
                "eventType": target_ev["eventType"],
                "inAppRecipientCount": 0,
                "pushJobsQueued": 0,
            }

        # Expand shared operator recipients into isolated per-workspace recipients
        expanded_recipients: list[tuple[str, str]] = []
        tw = str(notif_spec.get("target_workspace") or "all")
        for r_type, r_id in recipients:
            if r_type == "operator":
                if tw in ("all", "operator"):
                    expanded_recipients.append(("operator", "civic_operator"))
                    expanded_recipients.append(("operator", "emergency_operator"))
                elif tw == "emergency":
                    expanded_recipients.append(("operator", "emergency_operator"))
                else:
                    expanded_recipients.append(("operator", "civic_operator"))
            else:
                expanded_recipients.append((r_type, r_id))

        unique_recipients = list(dict.fromkeys(expanded_recipients))
        if not unique_recipients:
            return {
                "processed": True,
                "skipped": True,
                "skippedReason": "no_eligible_recipients",
                "notificationId": None,
                "eventKey": target_ev["eventKey"],
                "eventType": target_ev["eventType"],
                "inAppRecipientCount": 0,
                "pushJobsQueued": 0,
            }

        now_iso = datetime.now(IST).isoformat()
        devices = self._active_devices_for_recipients(unique_recipients)

        if self._client is not None:
            try:
                existing_n = (
                    self._client.table("notifications")
                    .select("*")
                    .eq("event_key", notif_spec["event_key"])
                    .limit(1)
                    .execute()
                ).data or []
                if existing_n:
                    notif_row = existing_n[0]
                    dedup = True
                else:
                    ins = (
                        self._client.table("notifications")
                        .upsert(
                            {**notif_spec, "created_at": now_iso},
                            on_conflict="event_key",
                            ignore_duplicates=True,
                        )
                        .execute()
                    )
                    if ins.data:
                        notif_row = ins.data[0]
                        dedup = False
                    else:
                        recovered = (
                            self._client.table("notifications")
                            .select("*")
                            .eq("event_key", notif_spec["event_key"])
                            .limit(1)
                            .execute()
                        ).data or []
                        if not recovered:
                            raise DatabasePersistenceError("Failed recovering notification after conflict.")
                        notif_row = recovered[0]
                        dedup = True

                nid = str(notif_row["id"])
                for r_type, r_id in unique_recipients:
                    self._client.table("notification_recipients").upsert(
                        {
                            "notification_id": nid,
                            "recipient_type": r_type,
                            "recipient_id": r_id,
                            "created_at": now_iso,
                        },
                        on_conflict="notification_id,recipient_type,recipient_id",
                        ignore_duplicates=True,
                    ).execute()
                    # In-app channel is immediately durable & delivered upon recipient row creation
                    existing_inapp = (
                        self._client.table("notification_deliveries")
                        .select("id")
                        .eq("notification_id", nid)
                        .eq("channel", "in_app")
                        .eq("recipient_id", r_id)
                        .is_("device_id", "null")
                        .limit(1)
                        .execute()
                    ).data or []
                    if not existing_inapp:
                        self._client.table("notification_deliveries").insert(
                            {
                                "notification_id": nid,
                                "recipient_id": r_id,
                                "device_id": None,
                                "channel": "in_app",
                                "delivery_status": "delivered",
                                "attempt_count": 1,
                                "last_attempt_at": now_iso,
                                "delivered_at": now_iso,
                                "created_at": now_iso,
                            }
                        ).execute()

                push_queued = 0
                for dev in devices:
                    did = str(dev["id"])
                    existing_job = (
                        self._client.table("notification_deliveries")
                        .select("id")
                        .eq("notification_id", nid)
                        .eq("channel", "expo_push")
                        .eq("recipient_id", dev["recipient_id"])
                        .eq("device_id", did)
                        .limit(1)
                        .execute()
                    ).data or []
                    if not existing_job:
                        self._client.table("notification_deliveries").insert(
                            {
                                "notification_id": nid,
                                "recipient_id": dev["recipient_id"],
                                "device_id": did,
                                "channel": "expo_push",
                                "delivery_status": "pending",
                                "attempt_count": 0,
                                "next_retry_at": now_iso,
                                "created_at": now_iso,
                            }
                        ).execute()
                        push_queued += 1

                persistence_health.record_db_success("notifications.process_outbox_event")
                return {
                    "processed": True,
                    "skipped": False,
                    "deduplicated": dedup,
                    "notificationId": nid,
                    "eventKey": notif_spec["event_key"],
                    "eventType": notif_spec["event_type"],
                    "inAppRecipientCount": len(unique_recipients),
                    "pushJobsQueued": push_queued,
                }
            except Exception as exc:
                persistence_health.record_db_failure("notifications.process_outbox_event", exc, is_write=True)
                raise DatabasePersistenceError("Failed persisting notification records.") from exc

        if is_production_env():
            raise DatabasePersistenceError("Notification database unavailable in production.")

        with self._lock:
            existing = next((n for n in self._notifications if n["event_key"] == notif_spec["event_key"]), None)
            if existing is not None:
                notif_row = existing
                dedup = True
            else:
                notif_row = {"id": str(uuid.uuid4()), **notif_spec, "created_at": now_iso, "expires_at": None}
                self._notifications.insert(0, notif_row)
                dedup = False

            nid = notif_row["id"]
            for r_type, r_id in unique_recipients:
                if not any(
                    r["notification_id"] == nid and r["recipient_type"] == r_type and r["recipient_id"] == r_id
                    for r in self._recipients
                ):
                    self._recipients.insert(
                        0,
                        {
                            "id": str(uuid.uuid4()),
                            "notification_id": nid,
                            "recipient_type": r_type,
                            "recipient_id": r_id,
                            "is_read": False,
                            "read_at": None,
                            "is_archived": False,
                            "created_at": now_iso,
                        },
                    )
                if not any(
                    dl["notification_id"] == nid and dl["channel"] == "in_app" and dl["recipient_id"] == r_id
                    for dl in self._deliveries
                ):
                    self._deliveries.insert(
                        0,
                        {
                            "id": str(uuid.uuid4()),
                            "notification_id": nid,
                            "recipient_id": r_id,
                            "device_id": None,
                            "channel": "in_app",
                            "delivery_status": "delivered",
                            "attempt_count": 1,
                            "last_attempt_at": now_iso,
                            "next_retry_at": None,
                            "lease_owner": None,
                            "lease_expires_at": None,
                            "expo_ticket_id": None,
                            "expo_receipt_id": None,
                            "last_error": None,
                            "delivered_at": now_iso,
                            "created_at": now_iso,
                        },
                    )

            push_queued = 0
            for dev in devices:
                did = dev["id"]
                if not any(
                    dl["notification_id"] == nid
                    and dl["channel"] == "expo_push"
                    and dl["recipient_id"] == dev["recipient_id"]
                    and dl.get("device_id") == did
                    for dl in self._deliveries
                ):
                    self._deliveries.insert(
                        0,
                        {
                            "id": str(uuid.uuid4()),
                            "notification_id": nid,
                            "recipient_id": dev["recipient_id"],
                            "device_id": did,
                            "channel": "expo_push",
                            "delivery_status": "pending",
                            "attempt_count": 0,
                            "last_attempt_at": None,
                            "next_retry_at": now_iso,
                            "lease_owner": None,
                            "lease_expires_at": None,
                            "expo_ticket_id": None,
                            "expo_receipt_id": None,
                            "last_error": None,
                            "delivered_at": None,
                            "created_at": now_iso,
                        },
                    )
                    push_queued += 1
            self._persist_local()
        return {
            "processed": True,
            "skipped": False,
            "deduplicated": dedup,
            "notificationId": nid,
            "eventKey": notif_spec["event_key"],
            "eventType": notif_spec["event_type"],
            "inAppRecipientCount": len(unique_recipients),
            "pushJobsQueued": push_queued,
        }

    # ------------------------------------------------------------------
    # Inbox Queries & Mutations (Strictly Scoped to Verified Caller)
    # ------------------------------------------------------------------
    @staticmethod
    def _serialize_inbox_item(notif: dict[str, Any], rec: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": str(notif["id"]),
            "recipientRecordId": str(rec["id"]),
            "eventKey": notif["event_key"],
            "eventType": notif["event_type"],
            "title": notif["title"],
            "message": notif["message"],
            "priority": notif["priority"],
            "category": notif["category"],
            "targetWorkspace": notif.get("target_workspace", "all"),
            "reportId": notif.get("report_id"),
            "incidentId": notif.get("incident_id"),
            "ward": notif.get("ward"),
            "sourceVerificationStatus": notif.get("source_verification_status", "predicted_risk"),
            "metadata": notif.get("metadata") or {},
            "isRead": bool(rec.get("is_read", False)),
            "readAt": rec.get("read_at"),
            "isArchived": bool(rec.get("is_archived", False)),
            "createdAt": notif["created_at"],
        }

    def list_inbox(
        self,
        *,
        recipient_type: str,
        recipient_id: str,
        unread_only: bool = False,
        workspace_filter: str | None = None,
        limit: int = 25,
        offset: int = 0,
    ) -> dict[str, Any]:
        if self._client is not None:
            try:
                rec_rows = (
                    self._client.table("notification_recipients")
                    .select("*")
                    .eq("recipient_type", recipient_type)
                    .eq("recipient_id", recipient_id)
                    .eq("is_archived", False)
                    .order("created_at", desc=True)
                    .limit(250)
                    .execute()
                ).data or []
                if not rec_rows:
                    return {"items": [], "unreadCount": 0, "total": 0, "hasMore": False}
                nids = [r["notification_id"] for r in rec_rows]
                n_rows = (
                    self._client.table("notifications")
                    .select("*")
                    .in_("id", nids)
                    .execute()
                ).data or []
                n_map = {str(n["id"]): n for n in n_rows}
                joined = []
                for r in rec_rows:
                    n = n_map.get(str(r["notification_id"]))
                    if not n:
                        continue
                    tw = n.get("target_workspace", "all")
                    if workspace_filter and workspace_filter != "all" and tw not in ("all", "operator", workspace_filter):
                        continue
                    joined.append(self._serialize_inbox_item(n, r))
                unread_count = sum(1 for item in joined if not item["isRead"])
                filtered = [item for item in joined if (not unread_only or not item["isRead"])]
                page = filtered[offset : offset + limit]
                return {
                    "items": page,
                    "unreadCount": unread_count,
                    "total": len(filtered),
                    "hasMore": offset + limit < len(filtered),
                }
            except Exception as exc:
                persistence_health.record_db_failure("notifications.list_inbox", exc, is_write=False)
                raise DatabasePersistenceError("Failed loading notification inbox.") from exc

        with self._lock:
            n_map = {n["id"]: n for n in self._notifications}
            joined = []
            for r in self._recipients:
                if r["recipient_type"] == recipient_type and r["recipient_id"] == recipient_id and not r.get("is_archived"):
                    n = n_map.get(r["notification_id"])
                    if not n:
                        continue
                    tw = n.get("target_workspace", "all")
                    if workspace_filter and workspace_filter != "all" and tw not in ("all", "operator", workspace_filter):
                        continue
                    joined.append(self._serialize_inbox_item(n, r))
        joined.sort(key=lambda x: x["createdAt"], reverse=True)
        unread_count = sum(1 for item in joined if not item["isRead"])
        filtered = [item for item in joined if (not unread_only or not item["isRead"])]
        page = filtered[offset : offset + limit]
        return {
            "items": page,
            "unreadCount": unread_count,
            "total": len(filtered),
            "hasMore": offset + limit < len(filtered),
        }

    def get_inbox_item(self, *, recipient_type: str, recipient_id: str, notification_id: str) -> dict[str, Any] | None:
        res = self.list_inbox(recipient_type=recipient_type, recipient_id=recipient_id, limit=250, offset=0)
        for item in res["items"]:
            if item["id"] == notification_id:
                return item
        return None

    def mark_read(self, *, recipient_type: str, recipient_id: str, notification_id: str) -> dict[str, Any] | None:
        now_iso = datetime.now(IST).isoformat()
        if self._client is not None:
            try:
                res = (
                    self._client.table("notification_recipients")
                    .update({"is_read": True, "read_at": now_iso})
                    .eq("notification_id", notification_id)
                    .eq("recipient_type", recipient_type)
                    .eq("recipient_id", recipient_id)
                    .execute()
                ).data or []
                if not res:
                    return None
                return self.get_inbox_item(recipient_type=recipient_type, recipient_id=recipient_id, notification_id=notification_id)
            except Exception as exc:
                persistence_health.record_db_failure("notifications.mark_read", exc, is_write=True)
                raise DatabasePersistenceError("Failed marking notification read.") from exc

        with self._lock:
            for r in self._recipients:
                if (
                    r["notification_id"] == notification_id
                    and r["recipient_type"] == recipient_type
                    and r["recipient_id"] == recipient_id
                ):
                    r["is_read"] = True
                    r["read_at"] = r.get("read_at") or now_iso
                    self._persist_local()
                    n = next((x for x in self._notifications if x["id"] == notification_id), None)
                    return self._serialize_inbox_item(n, r) if n else None
        return None

    def mark_all_read(self, *, recipient_type: str, recipient_id: str) -> int:
        now_iso = datetime.now(IST).isoformat()
        if self._client is not None:
            try:
                res = (
                    self._client.table("notification_recipients")
                    .update({"is_read": True, "read_at": now_iso})
                    .eq("recipient_type", recipient_type)
                    .eq("recipient_id", recipient_id)
                    .eq("is_read", False)
                    .execute()
                ).data or []
                return len(res)
            except Exception as exc:
                persistence_health.record_db_failure("notifications.mark_all_read", exc, is_write=True)
                raise DatabasePersistenceError("Failed marking notifications read.") from exc

        updated = 0
        with self._lock:
            for r in self._recipients:
                if r["recipient_type"] == recipient_type and r["recipient_id"] == recipient_id and not r.get("is_read"):
                    r["is_read"] = True
                    r["read_at"] = now_iso
                    updated += 1
            if updated:
                self._persist_local()
        return updated

    def archive_item(self, *, recipient_type: str, recipient_id: str, notification_id: str) -> bool:
        if self._client is not None:
            try:
                res = (
                    self._client.table("notification_recipients")
                    .update({"is_archived": True})
                    .eq("notification_id", notification_id)
                    .eq("recipient_type", recipient_type)
                    .eq("recipient_id", recipient_id)
                    .execute()
                ).data or []
                return len(res) > 0
            except Exception as exc:
                persistence_health.record_db_failure("notifications.archive_item", exc, is_write=True)
                raise DatabasePersistenceError("Failed archiving notification.") from exc

        with self._lock:
            for r in self._recipients:
                if (
                    r["notification_id"] == notification_id
                    and r["recipient_type"] == recipient_type
                    and r["recipient_id"] == recipient_id
                ):
                    r["is_archived"] = True
                    self._persist_local()
                    return True
        return False

    # ------------------------------------------------------------------
    # Expo Push Dispatch + Receipt Polling (Backend Only, Bounded)
    # ------------------------------------------------------------------
    def _claim_due_push_jobs(self, *, limit: int, worker_id: str, now: datetime | None = None) -> list[dict[str, Any]]:
        ref_now = now or datetime.now(IST)
        lease_s = max(10, int(settings.push_lease_seconds))
        max_att = max(1, int(settings.push_max_attempts))

        if self._client is not None:
            try:
                rows = (
                    self._client.rpc(
                        "claim_push_delivery_jobs",
                        {
                            "p_worker_id": worker_id[:120],
                            "p_limit": limit,
                            "p_lease_seconds": lease_s,
                            "p_max_attempts": max_att,
                        },
                    ).execute()
                ).data or []
                return list(rows)
            except Exception as exc:
                persistence_health.record_db_failure("notifications.claim_push_jobs", exc, is_write=True)
                return []

        now_iso = ref_now.isoformat()
        lease_until_iso = (ref_now + timedelta(seconds=lease_s)).isoformat()
        claimed: list[dict[str, Any]] = []
        with self._lock:
            for dl in reversed(self._deliveries):
                if len(claimed) >= limit:
                    break
                if dl.get("channel") != "expo_push":
                    continue
                st = dl.get("delivery_status", "pending")
                att = int(dl.get("attempt_count", 0))
                if st in ("delivered", "submitted", "invalid_token", "dead_letter") or att >= max_att:
                    continue
                due = False
                if st == "pending":
                    nxt = _parse_iso(dl.get("next_retry_at"))
                    due = nxt is None or nxt <= ref_now
                elif st == "retry_waiting":
                    nxt = _parse_iso(dl.get("next_retry_at"))
                    due = nxt is not None and nxt <= ref_now
                elif st == "processing":
                    exp = _parse_iso(dl.get("lease_expires_at"))
                    due = exp is not None and exp <= ref_now
                if not due:
                    continue
                dl["delivery_status"] = "processing"
                dl["lease_owner"] = worker_id[:120]
                dl["lease_expires_at"] = lease_until_iso
                dl["last_attempt_at"] = now_iso
                claimed.append(dict(dl))
            if claimed:
                self._persist_local()
        return claimed

    def _update_delivery_row(self, delivery_id: str, fields: dict[str, Any]) -> None:
        if self._client is not None:
            self._client.table("notification_deliveries").update(fields).eq("id", delivery_id).execute()
            return
        with self._lock:
            for dl in self._deliveries:
                if dl["id"] == delivery_id:
                    dl.update(fields)
                    break
            self._persist_local()

    def _invalidate_device_token(self, device_id: str | None, error_note: str) -> None:
        if not device_id:
            return
        now_iso = datetime.now(IST).isoformat()
        if self._client is not None:
            (
                self._client.table("push_device_registrations")
                .update({"token_status": "invalid_token", "revoked_at": now_iso, "last_error": error_note[:200]})
                .eq("id", device_id)
                .execute()
            )
            return
        with self._lock:
            for d in self._devices:
                if d["id"] == device_id:
                    d["token_status"] = "invalid_token"
                    d["revoked_at"] = now_iso
                    d["last_error"] = error_note[:200]
            self._persist_local()

    def _resolve_device_and_notification(self, job: dict[str, Any]) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
        did = job.get("device_id")
        nid = job.get("notification_id")
        dev = None
        notif = None
        if self._client is not None:
            if did:
                d_rows = self._client.table("push_device_registrations").select("*").eq("id", did).limit(1).execute().data or []
                dev = d_rows[0] if d_rows else None
            if nid:
                n_rows = self._client.table("notifications").select("*").eq("id", nid).limit(1).execute().data or []
                notif = n_rows[0] if n_rows else None
            return dev, notif

        with self._lock:
            dev = next((dict(d) for d in self._devices if d["id"] == did), None)
            notif = next((dict(n) for n in self._notifications if n["id"] == nid), None)
        return dev, notif

    async def dispatch_push_jobs(
        self,
        *,
        limit: int = 25,
        worker_id: str = "expo-push-worker",
        now: datetime | None = None,
    ) -> dict[str, Any]:
        ref_now = now or datetime.now(IST)
        now_iso = ref_now.isoformat()
        max_att = max(1, int(settings.push_max_attempts))
        jobs = self._claim_due_push_jobs(limit=limit, worker_id=worker_id, now=ref_now)
        if not jobs:
            return {"claimed": 0, "submitted": 0, "retried": 0, "invalidTokens": 0, "deadLettered": 0}

        sendable: list[tuple[dict[str, Any], dict[str, Any], dict[str, Any]]] = []
        invalid_tokens = 0
        for job in jobs:
            dev, notif = self._resolve_device_and_notification(job)
            if not dev or dev.get("token_status") != "active" or not notif:
                self._update_delivery_row(
                    job["id"],
                    {
                        "delivery_status": "invalid_token" if dev and dev.get("token_status") != "active" else "failed",
                        "last_error": "Device token revoked or inactive.",
                        "lease_owner": None,
                        "lease_expires_at": None,
                    },
                )
                if dev and dev.get("token_status") != "active":
                    invalid_tokens += 1
                continue
            sendable.append((job, dev, notif))

        if not sendable:
            return {"claimed": len(jobs), "submitted": 0, "retried": 0, "invalidTokens": invalid_tokens, "deadLettered": 0}

        submitted = 0
        retried = 0
        dead_lettered = 0

        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if settings.expo_access_token.strip():
            headers["Authorization"] = f"Bearer {settings.expo_access_token.strip()}"

        async with httpx.AsyncClient(timeout=10.0) as client:
            for start in range(0, len(sendable), 100):
                batch = sendable[start : start + 100]
                messages = []
                for _job, dev, notif in batch:
                    body_text = str(notif["message"])[:240]
                    messages.append(
                        {
                            "to": dev["expo_push_token"],
                            "title": str(notif["title"])[:100],
                            "body": body_text,
                            "priority": "high" if notif.get("priority") in ("high", "urgent") else "default",
                            "data": {
                                "notificationId": str(notif["id"]),
                                "eventType": notif["event_type"],
                                "category": notif["category"],
                                "ward": notif.get("ward"),
                                "reportId": notif.get("report_id"),
                                "incidentId": notif.get("incident_id"),
                            },
                        }
                    )

                try:
                    resp = await client.post(settings.expo_push_url, json=messages, headers=headers)
                    if resp.status_code == 429 or resp.status_code >= 500:
                        resp.raise_for_status()
                    resp.raise_for_status()
                    data = resp.json()
                    tickets = data.get("data") if isinstance(data, dict) else None
                    if not isinstance(tickets, list) or len(tickets) != len(batch):
                        raise ValueError("Malformed Expo push response ticket count mismatch.")

                    for (job, dev, _notif), ticket in zip(batch, tickets):
                        attempts = int(job.get("attempt_count", 0)) + 1
                        if isinstance(ticket, dict) and ticket.get("status") == "ok" and ticket.get("id"):
                            self._update_delivery_row(
                                job["id"],
                                {
                                    "delivery_status": "submitted",
                                    "attempt_count": attempts,
                                    "expo_ticket_id": str(ticket["id"]),
                                    "last_error": None,
                                    "lease_owner": None,
                                    "lease_expires_at": None,
                                    "next_retry_at": None,
                                },
                            )
                            submitted += 1
                        else:
                            details = (ticket or {}).get("details") if isinstance(ticket, dict) else {}
                            err_code = str((details or {}).get("error") or "")
                            err_msg = str((ticket or {}).get("message") or err_code or "Expo ticket error")[:260]
                            if err_code == "DeviceNotRegistered":
                                self._invalidate_device_token(dev["id"], "DeviceNotRegistered")
                                self._update_delivery_row(
                                    job["id"],
                                    {
                                        "delivery_status": "invalid_token",
                                        "attempt_count": attempts,
                                        "last_error": err_msg,
                                        "lease_owner": None,
                                        "lease_expires_at": None,
                                        "next_retry_at": None,
                                    },
                                )
                                invalid_tokens += 1
                            elif err_code == "MessageTooBig":
                                self._update_delivery_row(
                                    job["id"],
                                    {
                                        "delivery_status": "dead_letter",
                                        "attempt_count": attempts,
                                        "last_error": err_msg,
                                        "lease_owner": None,
                                        "lease_expires_at": None,
                                        "next_retry_at": None,
                                    },
                                )
                                dead_lettered += 1
                            else:
                                if attempts >= max_att:
                                    self._update_delivery_row(
                                        job["id"],
                                        {
                                            "delivery_status": "dead_letter",
                                            "attempt_count": attempts,
                                            "last_error": err_msg,
                                            "lease_owner": None,
                                            "lease_expires_at": None,
                                            "next_retry_at": None,
                                        },
                                    )
                                    dead_lettered += 1
                                else:
                                    backoff = min(1800, 30 * (2 ** min(attempts - 1, 6)))
                                    self._update_delivery_row(
                                        job["id"],
                                        {
                                            "delivery_status": "retry_waiting",
                                            "attempt_count": attempts,
                                            "last_error": err_msg,
                                            "next_retry_at": (ref_now + timedelta(seconds=backoff)).isoformat(),
                                            "lease_owner": None,
                                            "lease_expires_at": None,
                                        },
                                    )
                                    retried += 1
                except Exception as exc:
                    err_txt = f"{type(exc).__name__}: {exc}"[:260]
                    logger.warning("Expo push batch request failed (%s).", type(exc).__name__)
                    for job, _dev, _notif in batch:
                        attempts = int(job.get("attempt_count", 0)) + 1
                        if attempts >= max_att:
                            self._update_delivery_row(
                                job["id"],
                                {
                                    "delivery_status": "dead_letter",
                                    "attempt_count": attempts,
                                    "last_error": err_txt,
                                    "lease_owner": None,
                                    "lease_expires_at": None,
                                    "next_retry_at": None,
                                },
                            )
                            dead_lettered += 1
                        else:
                            backoff = min(1800, 30 * (2 ** min(attempts - 1, 6)))
                            self._update_delivery_row(
                                job["id"],
                                {
                                    "delivery_status": "retry_waiting",
                                    "attempt_count": attempts,
                                    "last_error": err_txt,
                                    "next_retry_at": (ref_now + timedelta(seconds=backoff)).isoformat(),
                                    "lease_owner": None,
                                    "lease_expires_at": None,
                                },
                            )
                            retried += 1

        return {
            "claimed": len(jobs),
            "submitted": submitted,
            "retried": retried,
            "invalidTokens": invalid_tokens,
            "deadLettered": dead_lettered,
            "checkedAt": now_iso,
        }

    async def check_expo_receipts(self, *, limit: int = 50, now: datetime | None = None) -> dict[str, Any]:
        ref_now = now or datetime.now(IST)
        now_iso = ref_now.isoformat()

        with self._receipt_lock:
            if self._receipt_lease_until is not None and ref_now < self._receipt_lease_until:
                return {"checked": 0, "delivered": 0, "failed": 0, "invalidTokens": 0, "pending": 0, "skippedOverlap": True}
            self._receipt_lease_until = ref_now + timedelta(seconds=25)

        try:
            if self._client is not None:
                submitted_jobs = (
                    self._client.table("notification_deliveries")
                    .select("*")
                    .eq("channel", "expo_push")
                    .eq("delivery_status", "submitted")
                    .order("created_at", desc=False)
                    .limit(limit)
                    .execute()
                ).data or []
            else:
                with self._lock:
                    submitted_jobs = [
                        dict(dl)
                        for dl in self._deliveries
                        if dl.get("channel") == "expo_push"
                        and dl.get("delivery_status") == "submitted"
                        and dl.get("expo_ticket_id")
                    ][:limit]

            # Expire stale submitted tickets beyond Expo's 24h receipt retention window
            cutoff_dt = ref_now - timedelta(hours=24)
            active_jobs: list[dict[str, Any]] = []
            expired = 0
            for job in submitted_jobs:
                ref_ts = _parse_iso(job.get("last_attempt_at") or job.get("created_at"))
                if ref_ts is not None and ref_ts <= cutoff_dt:
                    self._update_delivery_row(
                        job["id"],
                        {
                            "delivery_status": "failed",
                            "last_error": "Expo receipt window expired (>24h) without delivery confirmation.",
                        },
                    )
                    expired += 1
                elif job.get("expo_ticket_id"):
                    active_jobs.append(job)

            if not active_jobs:
                return {"checked": 0, "delivered": 0, "failed": expired, "invalidTokens": 0, "pending": 0, "expired": expired}

            headers = {"Content-Type": "application/json", "Accept": "application/json"}
            if settings.expo_access_token.strip():
                headers["Authorization"] = f"Bearer {settings.expo_access_token.strip()}"

            delivered = 0
            failed = expired
            invalid_tokens = 0
            pending = 0
            checked_total = 0

            async with httpx.AsyncClient(timeout=10.0) as client:
                for start in range(0, len(active_jobs), 100):
                    batch = active_jobs[start : start + 100]
                    batch_ids = [str(j["expo_ticket_id"]) for j in batch]
                    checked_total += len(batch_ids)
                    try:
                        resp = await client.post(settings.expo_receipts_url, json={"ids": batch_ids}, headers=headers)
                        resp.raise_for_status()
                        body = resp.json()
                    except Exception as exc:
                        logger.warning("Expo receipt polling failed (%s).", type(exc).__name__)
                        pending += len(batch_ids)
                        continue

                    receipts = body.get("data") if isinstance(body, dict) and isinstance(body.get("data"), dict) else {}
                    for job in batch:
                        tid = str(job.get("expo_ticket_id") or "")
                        rec = receipts.get(tid)
                        if rec is None:
                            pending += 1
                            continue
                        if rec.get("status") == "ok":
                            self._update_delivery_row(
                                job["id"],
                                {
                                    "delivery_status": "delivered",
                                    "expo_receipt_id": tid,
                                    "delivered_at": now_iso,
                                    "last_error": None,
                                },
                            )
                            if job.get("device_id"):
                                if self._client is not None:
                                    self._client.table("push_device_registrations").update({"last_push_at": now_iso}).eq("id", job["device_id"]).execute()
                                else:
                                    with self._lock:
                                        for d in self._devices:
                                            if d["id"] == job["device_id"]:
                                                d["last_push_at"] = now_iso
                                        self._persist_local()
                            delivered += 1
                        else:
                            details = rec.get("details") if isinstance(rec, dict) else {}
                            err_code = str((details or {}).get("error") or "")
                            err_msg = str(rec.get("message") or err_code or "Expo receipt failure")[:260]
                            if err_code == "DeviceNotRegistered":
                                self._invalidate_device_token(job.get("device_id"), "DeviceNotRegistered (receipt)")
                                self._update_delivery_row(
                                    job["id"],
                                    {
                                        "delivery_status": "invalid_token",
                                        "expo_receipt_id": tid,
                                        "last_error": err_msg,
                                    },
                                )
                                invalid_tokens += 1
                            else:
                                self._update_delivery_row(
                                    job["id"],
                                    {
                                        "delivery_status": "failed",
                                        "expo_receipt_id": tid,
                                        "last_error": err_msg,
                                    },
                                )
                                failed += 1

            return {
                "checked": checked_total,
                "delivered": delivered,
                "failed": failed,
                "invalidTokens": invalid_tokens,
                "pending": pending,
                "expired": expired,
            }
        finally:
            with self._receipt_lock:
                self._receipt_lease_until = None

    def list_delivery_audit(self, *, limit: int = 80) -> dict[str, Any]:
        """Operator inspection view of notification & push deliveries (zero raw push tokens)."""
        if self._client is not None:
            notifs = (self._client.table("notifications").select("id, event_key, event_type, priority, category, ward, source_verification_status, created_at").order("created_at", desc=True).limit(limit).execute()).data or []
            deliveries = (self._client.table("notification_deliveries").select("id, notification_id, channel, delivery_status, attempt_count, expo_ticket_id, expo_receipt_id, last_error, last_attempt_at, next_retry_at, delivered_at, created_at").order("created_at", desc=True).limit(limit).execute()).data or []
        else:
            with self._lock:
                notifs = [
                    {
                        "id": n["id"],
                        "event_key": n["event_key"],
                        "event_type": n["event_type"],
                        "priority": n["priority"],
                        "category": n["category"],
                        "ward": n.get("ward"),
                        "source_verification_status": n.get("source_verification_status"),
                        "created_at": n["created_at"],
                    }
                    for n in self._notifications[:limit]
                ]
                deliveries = [
                    {
                        "id": dl["id"],
                        "notification_id": dl["notification_id"],
                        "channel": dl["channel"],
                        "delivery_status": dl["delivery_status"],
                        "attempt_count": dl.get("attempt_count", 0),
                        "expo_ticket_id": dl.get("expo_ticket_id"),
                        "expo_receipt_id": dl.get("expo_receipt_id"),
                        "last_error": dl.get("last_error"),
                        "last_attempt_at": dl.get("last_attempt_at"),
                        "next_retry_at": dl.get("next_retry_at"),
                        "delivered_at": dl.get("delivered_at"),
                        "created_at": dl["created_at"],
                    }
                    for dl in self._deliveries[:limit]
                ]
        counts: dict[str, int] = {}
        for d in deliveries:
            st = str(d.get("delivery_status", "pending"))
            counts[st] = counts.get(st, 0) + 1
        return {"notifications": notifs, "deliveries": deliveries, "deliverySummary": counts}


notification_store = NotificationStore()
