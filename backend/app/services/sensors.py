from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from app.config import settings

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
                self._memory_sensors = json.loads(self._local_path.read_text(encoding="utf-8"))
                return
            except Exception:
                pass
        self._memory_sensors = []

    def _persist_local(self) -> None:
        try:
            self._local_path.parent.mkdir(parents=True, exist_ok=True)
            self._local_path.write_text(json.dumps(self._memory_sensors, indent=2), encoding="utf-8")
        except Exception:
            pass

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
                rows = res.data or []
                if rows:
                    return [
                        {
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
                        for row in rows
                    ]
            except Exception:
                pass

        now = datetime.now(IST)
        active = []
        for s in self._memory_sensors:
            try:
                if datetime.fromisoformat(s["expiresAt"]) > now:
                    s["isSimulated"] = True
                    s["source"] = "simulated_virtual_sensor"
                    s["label"] = "Simulated Sensor"
                    active.append(s)
            except Exception:
                continue
        return sorted(active, key=lambda x: x["createdAt"], reverse=True)

    def ingest_reading(self, payload: dict[str, Any]) -> dict[str, Any]:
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
                self._client.table("simulated_sensor_readings").insert(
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
                ).execute()
            except Exception:
                pass

        # Replace prior reading from same simulated deviceId so feed stays clean
        self._memory_sensors = [
            s for s in self._memory_sensors if s.get("deviceId") != record["deviceId"]
        ]
        self._memory_sensors.insert(0, record)
        self._persist_local()
        return record

    def clear(self) -> int:
        count = len(self._memory_sensors)
        self._memory_sensors = []
        self._persist_local()
        return count


sensor_store = SimulatedSensorStore()
