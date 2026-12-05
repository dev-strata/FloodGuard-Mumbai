from __future__ import annotations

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


class SimulatedSensorStore:
    """
    Software-only virtual IoT water-level sensor repository.
    Every record is permanently tagged `isSimulated = True` and stored
    separately from real citizen reports and real observation counts.
    """

    def __init__(self) -> None:
        self._client = None
        self._local_path = Path(settings.data_dir) / "local_sensors.json"
        self._memory_sensors: list[dict[str, Any]] = []
        self._init_supabase()
        self._load_local()

    def _init_supabase(self) -> None:
        self._client = init_supabase_client("sensors")

    def _load_local(self) -> None:
        data = atomic_read_json(self._local_path, [])
        self._memory_sensors = data if isinstance(data, list) else []

    def _persist_local(self) -> None:
        atomic_write_json(self._local_path, self._memory_sensors)

    def _infer_ward(self, lat: float, lng: float) -> str:
        if lat < 18.95:
            return "A"
        if lat < 19.02:
            return "G/S" if lng < 72.835 else "F/S"
        if lat < 19.06:
            return "H/W" if lng < 72.85 else "F/N"
        if lat < 19.10:
            return "H/W" if lng < 72.855 else "L"
        if lat < 19.15:
            return "K/W" if lng < 72.865 else "S"
        return "P/N" if lat < 19.20 else "R/N"

    @staticmethod
    def _row_to_sensor(row: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": str(row["id"]),
            "deviceId": row["device_id"],
            "locationName": row["location_name"],
            "ward": row.get("ward", "Mumbai"),
            "lat": float(row["lat"]),
            "lng": float(row["lng"]),
            "depthCm": float(row["depth_cm"]),
            "thresholdCm": float(row.get("threshold_cm", 25.0)),
            "thresholdExceeded": bool(row.get("threshold_exceeded", False)),
            "isSimulated": True,
            "source": "simulated_virtual_sensor",
            "label": "Simulated Sensor",
            "createdAt": row["created_at"],
            "expiresAt": row["expires_at"],
        }

    def list_active_sensors(self) -> list[dict[str, Any]]:
        if self._client is not None:
            try:
                now_iso = datetime.now(IST).isoformat()
                res = (
                    self._client.table("simulated_sensor_readings")
                    .select("*")
                    .gt("expires_at", now_iso)
                    .order("created_at", desc=True)
                    .limit(50)
                    .execute()
                )
                return [self._row_to_sensor(row) for row in (res.data or [])]
            except Exception as exc:
                persistence_health.record_db_failure("sensors.list_active_sensors", exc, is_write=False)

        now = datetime.now(IST)
        active = []
        for s in self._memory_sensors:
            try:
                exp = datetime.fromisoformat(s["expiresAt"])
                if exp.tzinfo is None:
                    exp = exp.replace(tzinfo=IST)
                if exp > now:
                    item = dict(s)
                    item["isSimulated"] = True
                    item["source"] = "simulated_virtual_sensor"
                    item["label"] = "Simulated Sensor"
                    active.append(item)
            except Exception:
                continue
        return sorted(active, key=lambda x: x["createdAt"], reverse=True)

    def ingest_reading(self, payload: dict[str, Any], *, actor: str = "civic_operator") -> dict[str, Any]:
        now = datetime.now(IST)
        lat = float(payload["lat"])
        lng = float(payload["lng"])
        depth_cm = round(float(payload["depthCm"]), 1)
        threshold_cm = round(float(payload.get("thresholdCm", 25.0)), 1)
        exceeded = depth_cm >= threshold_cm
        ward = str(payload.get("ward") or self._infer_ward(lat, lng))
        reading_id = f"sim-{str(uuid.uuid4())[:10]}"

        record: dict[str, Any] = {
            "id": reading_id,
            "deviceId": str(payload["deviceId"]).strip()[:64],
            "locationName": str(payload["locationName"]).strip()[:140],
            "ward": ward,
            "lat": lat,
            "lng": lng,
            "depthCm": depth_cm,
            "thresholdCm": threshold_cm,
            "thresholdExceeded": exceeded,
            "isSimulated": True,
            "source": "simulated_virtual_sensor",
            "label": "Simulated Sensor",
            "createdAt": now.isoformat(),
            "expiresAt": (now + timedelta(hours=2)).isoformat(),
        }

        if self._client is not None:
            try:
                res = (
                    self._client.table("simulated_sensor_readings")
                    .insert(
                        {
                            "device_id": record["deviceId"],
                            "location_name": record["locationName"],
                            "ward": ward,
                            "lat": lat,
                            "lng": lng,
                            "depth_cm": depth_cm,
                            "threshold_cm": threshold_cm,
                            "threshold_exceeded": exceeded,
                            "is_simulated": True,
                            "source": "simulated_virtual_sensor",
                            "created_at": record["createdAt"],
                            "expires_at": record["expiresAt"],
                        }
                    )
                    .execute()
                )
                rows = res.data or []
                if rows:
                    record = self._row_to_sensor(rows[0])
                self._client.table("operator_audit_log").insert(
                    {
                        "action": "simulated_sensor_ingest",
                        "target_id": record["id"],
                        "operator_role": actor,
                        "notes": f"{record['deviceId']} ({depth_cm} cm simulated)",
                    }
                ).execute()
                return record
            except Exception:
                # Simulated sensor testbed falls back to quarantined in-memory storage
                # without degrading primary PostgreSQL persistence health.
                pass

        if is_production_env():
            exc = RuntimeError("PostgreSQL simulated sensor client unavailable in production.")
            persistence_health.record_db_failure("sensors.ingest_reading", exc, is_write=True)
            raise DatabasePersistenceError("Database persistence unavailable in production.") from exc

        self._memory_sensors.insert(0, record)
        self._persist_local()
        return record

    def clear(self, *, actor: str = "civic_operator") -> int:
        if self._client is not None:
            try:
                active = self.list_active_sensors()
                count = len(active)
                self._client.table("simulated_sensor_readings").delete().eq("is_simulated", True).execute()
                if count > 0:
                    self._client.table("operator_audit_log").insert(
                        {
                            "action": "simulated_sensors_cleared",
                            "target_id": "all_simulated",
                            "operator_role": actor,
                            "notes": f"Cleared {count} simulated sensor reading(s)",
                        }
                    ).execute()
                self._memory_sensors = []
                self._persist_local()
                return count
            except Exception as exc:
                persistence_health.record_db_failure("sensors.clear", exc, is_write=True)
                raise DatabasePersistenceError("Failed to clear simulated sensors in PostgreSQL.") from exc

        if is_production_env():
            exc = RuntimeError("PostgreSQL simulated sensor client unavailable in production.")
            persistence_health.record_db_failure("sensors.clear", exc, is_write=True)
            raise DatabasePersistenceError("Database persistence unavailable in production.") from exc

        count = len(self._memory_sensors)
        self._memory_sensors = []
        self._persist_local()
        return count


sensor_store = SimulatedSensorStore()
