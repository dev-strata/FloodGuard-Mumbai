from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from app.config import settings
from app.services.audit import audit_store
from app.services.memory import memory_store
from app.services.storage_utils import (
    DatabasePersistenceError,
    atomic_read_json,
    atomic_write_json,
    init_supabase_client,
    is_production_env,
    persistence_health,
)

IST = timezone(timedelta(hours=5, minutes=30))

VALID_INCIDENT_TRANSITIONS: dict[str, set[str]] = {
    "new": {"reviewing", "acknowledged", "rejected"},
    "reviewing": {"acknowledged", "assigned", "rejected"},
    "acknowledged": {"assigned", "in_progress", "resolved", "rejected"},
    "assigned": {"in_progress", "resolved", "rejected"},
    "in_progress": {"resolved", "rejected"},
    "resolved": set(),
    "rejected": set(),
}


class InvalidTransitionError(Exception):
    """Raised when an operator attempts an invalid incident workflow state transition."""


class IncidentStore:
    """
    Persistent Incident Management Workflow:
    new -> reviewing -> acknowledged -> assigned -> in_progress -> resolved | rejected
    Uses PostgreSQL as authoritative source whenever Supabase is configured.
    """

    def __init__(self) -> None:
        self._client = None
        self._local_path = Path(settings.data_dir) / "local_incidents.json"
        self._incidents: list[dict[str, Any]] = []
        self._init_supabase()
        self._load_local()

    def _init_supabase(self) -> None:
        self._client = init_supabase_client("incidents")

    def _load_local(self) -> None:
        data = atomic_read_json(self._local_path, [])
        self._incidents = data if isinstance(data, list) else []

    def _persist_local(self) -> None:
        atomic_write_json(self._local_path, self._incidents)

    def _log_audit(self, action: str, target_id: str, actor: str, notes: str) -> None:
        if self._client is not None:
            self._client.table("operator_audit_log").insert(
                {
                    "action": action,
                    "target_id": target_id,
                    "operator_role": actor,
                    "notes": notes[:400],
                }
            ).execute()
        else:
            audit_store.record_entry(
                action=action,
                target_id=target_id,
                operator_role=actor,
                notes=notes[:400],
            )

    @staticmethod
    def _row_to_incident(row: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": str(row["id"]),
            "title": row["title"],
            "locationName": row["location_name"],
            "ward": row.get("ward", "Mumbai"),
            "lat": float(row["lat"]),
            "lng": float(row["lng"]),
            "severity": row["severity"],
            "triggerReason": row.get("trigger_reason", ""),
            "evidenceClassification": row.get("evidence_classification", "predicted_risk"),
            "dataFreshness": row.get("data_freshness", "live"),
            "linkedReportIds": row.get("linked_report_ids") or [],
            "linkedSensorIds": row.get("linked_sensor_ids") or [],
            "assignedTask": row.get("assigned_task", ""),
            "assignedTeam": row.get("assigned_team", ""),
            "operatorNotes": row.get("operator_notes", ""),
            "status": row["status"],
            "statusHistory": row.get("status_history") or [],
            "isSimulated": bool(row.get("is_simulated", False)),
            "createdAt": row["created_at"],
            "updatedAt": row["updated_at"],
            "resolvedAt": row.get("resolved_at"),
        }

    @staticmethod
    def sanitize_public_incident(inc: dict[str, Any]) -> dict[str, Any]:
        """Return strictly non-sensitive fields for unauthenticated/dispatch public screening."""
        return {
            "id": inc["id"],
            "title": inc["title"],
            "locationName": inc["locationName"],
            "ward": inc["ward"],
            "lat": inc["lat"],
            "lng": inc["lng"],
            "severity": inc["severity"],
            "evidenceClassification": inc["evidenceClassification"],
            "dataFreshness": inc["dataFreshness"],
            "status": inc["status"],
            "isSimulated": bool(inc.get("isSimulated", False)),
            "updatedAt": inc["updatedAt"],
        }

    def list_incidents(self, status_filter: str | None = None) -> list[dict[str, Any]]:
        if self._client is not None:
            try:
                query = self._client.table("incidents").select("*").order("updated_at", desc=True).limit(100)
                if status_filter:
                    query = query.eq("status", status_filter)
                res = query.execute()
                return [self._row_to_incident(row) for row in (res.data or [])]
            except Exception as exc:
                persistence_health.record_db_failure("incidents.list_incidents", exc, is_write=False)

        items = list(self._incidents)
        if status_filter:
            items = [i for i in items if i["status"] == status_filter]
        return sorted(items, key=lambda x: x["updatedAt"], reverse=True)

    def list_public_incidents(self) -> list[dict[str, Any]]:
        if self._client is not None:
            try:
                res = (
                    self._client.table("public_incidents_view")
                    .select("*")
                    .order("updated_at", desc=True)
                    .limit(50)
                    .execute()
                )
                return [
                    {
                        "id": str(row["id"]),
                        "title": row["title"],
                        "locationName": row["location_name"],
                        "ward": row.get("ward", "Mumbai"),
                        "lat": float(row["lat"]),
                        "lng": float(row["lng"]),
                        "severity": row["severity"],
                        "evidenceClassification": row.get("evidence_classification", "predicted_risk"),
                        "dataFreshness": row.get("data_freshness", "live"),
                        "status": row["status"],
                        "isSimulated": bool(row.get("is_simulated", False)),
                        "updatedAt": row["updated_at"],
                    }
                    for row in (res.data or [])
                ]
            except Exception as exc:
                persistence_health.record_db_failure("incidents.list_public_incidents", exc, is_write=False)

        return [self.sanitize_public_incident(i) for i in self.list_incidents() if i["status"] != "rejected"]

    def create_incident(self, payload: dict[str, Any], actor: str = "civic_operator") -> dict[str, Any]:
        now_iso = datetime.now(IST).isoformat()
        inc_id = f"inc-{str(uuid.uuid4())[:10]}"
        record = {
            "id": inc_id,
            "title": str(payload["title"]).strip()[:140],
            "locationName": str(payload["locationName"]).strip()[:140],
            "ward": str(payload.get("ward") or "Mumbai").strip()[:16],
            "lat": float(payload["lat"]),
            "lng": float(payload["lng"]),
            "severity": str(payload.get("severity") or "high"),
            "triggerReason": str(payload.get("triggerReason") or "Manual/Corroborated flood alert").strip()[:300],
            "evidenceClassification": str(payload.get("evidenceClassification") or "predicted_risk"),
            "dataFreshness": str(payload.get("dataFreshness") or "live"),
            "linkedReportIds": list(payload.get("linkedReportIds") or []),
            "linkedSensorIds": list(payload.get("linkedSensorIds") or []),
            "assignedTask": str(payload.get("assignedTask") or "").strip()[:200],
            "assignedTeam": str(payload.get("assignedTeam") or "").strip()[:120],
            "operatorNotes": str(payload.get("operatorNotes") or "").strip()[:400],
            "status": "new",
            "statusHistory": [
                {
                    "status": "new",
                    "timestamp": now_iso,
                    "actor": actor,
                    "notes": payload.get("triggerReason", "Incident ticket created"),
                }
            ],
            "isSimulated": bool(payload.get("isSimulated", False)),
            "createdAt": now_iso,
            "updatedAt": now_iso,
            "resolvedAt": None,
        }

        if self._client is not None:
            try:
                self._client.table("incidents").insert(
                    {
                        "id": inc_id,
                        "title": record["title"],
                        "location_name": record["locationName"],
                        "ward": record["ward"],
                        "lat": record["lat"],
                        "lng": record["lng"],
                        "severity": record["severity"],
                        "trigger_reason": record["triggerReason"],
                        "evidence_classification": record["evidenceClassification"],
                        "data_freshness": record["dataFreshness"],
                        "linked_report_ids": record["linkedReportIds"],
                        "linked_sensor_ids": record["linkedSensorIds"],
                        "assigned_task": record["assignedTask"],
                        "assigned_team": record["assignedTeam"],
                        "operator_notes": record["operatorNotes"],
                        "status": "new",
                        "status_history": record["statusHistory"],
                        "is_simulated": record["isSimulated"],
                        "created_at": now_iso,
                        "updated_at": now_iso,
                    }
                ).execute()
                self._log_audit("incident_create", inc_id, actor, record["title"])
                persistence_health.record_db_success("incidents.create_incident")
                return record
            except Exception as exc:
                persistence_health.record_db_failure("incidents.create_incident", exc, is_write=True)
                raise DatabasePersistenceError("Failed to persist incident to PostgreSQL.") from exc

        if is_production_env():
            exc = RuntimeError("PostgreSQL incident client unavailable in production.")
            persistence_health.record_db_failure("incidents.create_incident", exc, is_write=True)
            raise DatabasePersistenceError("Database persistence unavailable in production.") from exc

        self._incidents.insert(0, record)
        self._persist_local()
        self._log_audit("incident_create", inc_id, actor, record["title"])
        return record

    def transition_incident(
        self,
        incident_id: str,
        target_status: str,
        *,
        actor: str = "civic_operator",
        assigned_task: str | None = None,
        assigned_team: str | None = None,
        operator_notes: str = "",
        observed_flood_outcome: bool | None = None,
    ) -> dict[str, Any] | None:
        inc: dict[str, Any] | None = None
        if self._client is not None:
            try:
                res = self._client.table("incidents").select("*").eq("id", incident_id).limit(1).execute()
                rows = res.data or []
                if rows:
                    inc = self._row_to_incident(rows[0])
            except Exception as exc:
                persistence_health.record_db_failure("incidents.fetch_for_transition", exc, is_write=False)
                raise DatabasePersistenceError("Failed to query incident from PostgreSQL.") from exc
        else:
            if is_production_env():
                exc = RuntimeError("PostgreSQL incident client unavailable in production.")
                persistence_health.record_db_failure("incidents.transition_incident", exc, is_write=True)
                raise DatabasePersistenceError("Database persistence unavailable in production.") from exc
            for item in self._incidents:
                if item["id"] == incident_id:
                    inc = item
                    break

        if inc is None:
            return None

        current = inc["status"]
        allowed = VALID_INCIDENT_TRANSITIONS.get(current, set())
        if target_status not in allowed:
            raise InvalidTransitionError(
                f"Cannot transition incident from '{current}' to '{target_status}'. Allowed: {sorted(allowed)}"
            )

        now_iso = datetime.now(IST).isoformat()
        inc["status"] = target_status
        inc["updatedAt"] = now_iso
        if assigned_task is not None:
            inc["assignedTask"] = assigned_task.strip()[:200]
        if assigned_team is not None:
            inc["assignedTeam"] = assigned_team.strip()[:120]
        if operator_notes:
            inc["operatorNotes"] = operator_notes.strip()[:400]
        if target_status in ("resolved", "rejected"):
            inc["resolvedAt"] = now_iso

        inc["statusHistory"].append(
            {
                "status": target_status,
                "timestamp": now_iso,
                "actor": actor,
                "notes": operator_notes or assigned_task or f"Transitioned to {target_status}",
            }
        )

        if self._client is not None:
            try:
                self._client.table("incidents").update(
                    {
                        "status": inc["status"],
                        "updated_at": inc["updatedAt"],
                        "assigned_task": inc["assignedTask"],
                        "assigned_team": inc["assignedTeam"],
                        "operator_notes": inc["operatorNotes"],
                        "resolved_at": inc.get("resolvedAt"),
                        "status_history": inc["statusHistory"],
                    }
                ).eq("id", incident_id).execute()
                self._log_audit(f"incident_{target_status}", incident_id, actor, operator_notes or inc["assignedTask"])
            except Exception as exc:
                persistence_health.record_db_failure("incidents.transition_incident", exc, is_write=True)
                raise DatabasePersistenceError("Failed to persist incident transition to PostgreSQL.") from exc
        else:
            self._persist_local()
            self._log_audit(
                f"incident_{target_status}",
                incident_id,
                actor,
                operator_notes or inc["assignedTask"],
            )

        # Record outcome ONLY when NOT simulated; incident resolution alone never marks a road clear
        if target_status in ("resolved", "rejected") and observed_flood_outcome is not None and not inc.get("isSimulated", False):
            sev_score = {"low": 18.0, "moderate": 38.0, "high": 65.0, "severe": 85.0}.get(inc["severity"], 60.0)
            memory_store.record_outcome(
                ward=inc["ward"],
                location_name=inc["locationName"],
                predicted_risk_score=sev_score,
                actual_flood_occurred=observed_flood_outcome,
                incident_id=incident_id,
                outcome_source="operator_outcome",
                is_simulated=False,
            )

        return inc


incident_store = IncidentStore()
