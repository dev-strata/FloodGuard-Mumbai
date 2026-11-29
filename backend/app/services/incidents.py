from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from app.config import settings
from app.services.memory import memory_store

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
    """

    def __init__(self) -> None:
        self._client = None
        self._local_path = Path(settings.data_dir) / "local_incidents.json"
        self._incidents: list[dict[str, Any]] = []
        self._init_supabase()
        self._load_local()

    def _init_supabase(self) -> None:
        if settings.supabase_url and (settings.supabase_service_role_key or settings.supabase_anon_key):
            try:
                from supabase import create_client

                key = settings.supabase_service_role_key or settings.supabase_anon_key
                self._client = create_client(settings.supabase_url, key)
            except Exception:
                self._client = None

    def _load_local(self) -> None:
        if self._local_path.exists():
            try:
                self._incidents = json.loads(self._local_path.read_text(encoding="utf-8"))
                return
            except Exception:
                pass
        self._incidents = []

    def _persist_local(self) -> None:
        try:
            self._local_path.parent.mkdir(parents=True, exist_ok=True)
            self._local_path.write_text(json.dumps(self._incidents, indent=2), encoding="utf-8")
        except Exception:
            pass

    def _log_audit(self, action: str, target_id: str, actor: str, notes: str) -> None:
        if self._client is not None:
            try:
                self._client.table("operator_audit_log").insert(
                    {
                        "action": action,
                        "target_id": target_id,
                        "operator_role": actor,
                        "notes": notes[:400],
                    }
                ).execute()
            except Exception:
                pass

    def list_incidents(self, status_filter: str | None = None) -> list[dict[str, Any]]:
        items = list(self._incidents)
        if status_filter:
            items = [i for i in items if i["status"] == status_filter]
        return sorted(items, key=lambda x: x["updatedAt"], reverse=True)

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
        self._incidents.insert(0, record)
        self._persist_local()
        self._log_audit("incident_create", inc_id, actor, record["title"])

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
            except Exception:
                pass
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
        for inc in self._incidents:
            if inc["id"] != incident_id:
                continue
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
            self._persist_local()
            self._log_audit(f"incident_{target_status}", incident_id, actor, operator_notes or inc["assignedTask"])

            # Automatically log prediction-vs-outcome when resolved/rejected with outcome label
            if target_status in ("resolved", "rejected") and observed_flood_outcome is not None:
                sev_score = {"low": 18.0, "moderate": 38.0, "high": 65.0, "severe": 85.0}.get(inc["severity"], 60.0)
                memory_store.record_outcome(
                    ward=inc["ward"],
                    location_name=inc["locationName"],
                    predicted_risk_score=sev_score,
                    actual_flood_occurred=observed_flood_outcome,
                    incident_id=incident_id,
                    outcome_source="operator_outcome",
                    is_simulated=bool(inc.get("isSimulated", False)),
                )

            return inc
        return None


incident_store = IncidentStore()
