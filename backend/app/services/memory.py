from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from app.config import settings

IST = timezone(timedelta(hours=5, minutes=30))
MIN_REAL_OUTCOMES_FOR_METRICS = 5

HISTORICAL_REFERENCE_EVENTS: list[dict[str, Any]] = [
    {
        "id": "hist-2019-07-02",
        "eventDate": "2019-07-02",
        "ward": "P/N",
        "corridorName": "Malad Subway & Milan Subway Corridors",
        "durationHours": 9.5,
        "peakRainfallMm24h": 375.2,
        "causeSummary": "Extreme 24h monsoon burst coupled with high Arabian Sea spring tide; low-HAND railway subways inundated.",
        "recordType": "historical_reference",
        "sourceAttribution": "Documented IMD Santacruz / BMC Monsoon Archive Reference (2019)",
        "isSimulated": False,
    },
    {
        "id": "hist-2020-08-05",
        "eventDate": "2020-08-05",
        "ward": "D",
        "corridorName": "Pedder Road, Hindmata & South Mumbai Lowlands",
        "durationHours": 7.0,
        "peakRainfallMm24h": 331.8,
        "causeSummary": "Intense Colaba cloudburst + gusting onshore winds overwhelming gravity outfalls.",
        "recordType": "historical_reference",
        "sourceAttribution": "Documented IMD Colaba / BMC Monsoon Archive Reference (2020)",
        "isSimulated": False,
    },
    {
        "id": "hist-2021-07-18",
        "eventDate": "2021-07-18",
        "ward": "M/W",
        "corridorName": "Chembur Shell Colony, Vikhroli & Kurla LBS",
        "durationHours": 8.0,
        "peakRainfallMm24h": 253.0,
        "causeSummary": "Mithi River catchment runoff spike + hill-slope drainage congestion.",
        "recordType": "historical_reference",
        "sourceAttribution": "Documented IMD / BMC Monsoon Research Reference (2021)",
        "isSimulated": False,
    },
    {
        "id": "hist-2023-07-26",
        "eventDate": "2023-07-26",
        "ward": "K/W",
        "corridorName": "Andheri Subway & Sion Circle",
        "durationHours": 5.5,
        "peakRainfallMm24h": 182.4,
        "causeSummary": "Short-duration intense rainfall peak coinciding with >4.4m high tide.",
        "recordType": "historical_reference",
        "sourceAttribution": "Documented Public News & BMC Advisory Reference (2023)",
        "isSimulated": False,
    },
    {
        "id": "hist-2024-07-08",
        "eventDate": "2024-07-08",
        "ward": "F/N",
        "corridorName": "King's Circle, Dadar TT & Mankhurd Link Road",
        "durationHours": 6.5,
        "peakRainfallMm24h": 268.0,
        "causeSummary": "Overnight 300mm-class cell over Island City and Eastern Suburbs causing rail/road delays.",
        "recordType": "historical_reference",
        "sourceAttribution": "Documented IMD / BMC Monsoon Archive Reference (2024)",
        "isSimulated": False,
    },
]


class FloodMemoryStore:
    """
    Persistent Flood Memory & Validation Store.
    Tracks prediction snapshots, historical archive events, and labelled outcomes.
    Strictly excludes `isSimulated=True` records from real evaluation metrics.
    """

    def __init__(self) -> None:
        self._client = None
        self._local_path = Path(settings.data_dir) / "local_memory.json"
        self._snapshots: list[dict[str, Any]] = []
        self._archive: list[dict[str, Any]] = []
        self._outcomes: list[dict[str, Any]] = []
        self._init_supabase()
        self._load_or_seed_local()

    def _init_supabase(self) -> None:
        if settings.supabase_url and (settings.supabase_service_role_key or settings.supabase_anon_key):
            try:
                from supabase import create_client

                key = settings.supabase_service_role_key or settings.supabase_anon_key
                self._client = create_client(settings.supabase_url, key)
            except Exception:
                self._client = None

    def _load_or_seed_local(self) -> None:
        if self._local_path.exists():
            try:
                data = json.loads(self._local_path.read_text(encoding="utf-8"))
                self._snapshots = data.get("snapshots", [])
                self._archive = data.get("archive", list(HISTORICAL_REFERENCE_EVENTS))
                self._outcomes = data.get("outcomes", [])
                return
            except Exception:
                pass
        self._snapshots = []
        self._archive = list(HISTORICAL_REFERENCE_EVENTS)
        self._outcomes = []
        self._persist_local()

    def _persist_local(self) -> None:
        try:
            self._local_path.parent.mkdir(parents=True, exist_ok=True)
            self._local_path.write_text(
                json.dumps(
                    {
                        "snapshots": self._snapshots[-200:],
                        "archive": self._archive,
                        "outcomes": self._outcomes[-200:],
                    },
                    indent=2,
                ),
                encoding="utf-8",
            )
        except Exception:
            pass

    def record_prediction_snapshot(
        self,
        *,
        ward: str,
        target_name: str,
        lat: float,
        lng: float,
        risk_score: float,
        risk_category: str,
        model_version: str,
        horizon: str,
        data_freshness: str,
        is_simulated: bool = False,
    ) -> dict[str, Any]:
        snap = {
            "id": f"snap-{str(uuid.uuid4())[:10]}",
            "ward": ward,
            "targetName": target_name,
            "lat": round(lat, 6),
            "lng": round(lng, 6),
            "riskScore": round(risk_score, 1),
            "riskCategory": risk_category,
            "modelVersion": model_version,
            "horizon": horizon,
            "dataFreshness": data_freshness,
            "predictedFlood": risk_score >= 50.0,
            "isSimulated": bool(is_simulated),
            "createdAt": datetime.now(IST).isoformat(),
        }
        self._snapshots.insert(0, snap)
        self._persist_local()

        if self._client is not None:
            try:
                self._client.table("prediction_snapshots").insert(
                    {
                        "id": snap["id"],
                        "ward": snap["ward"],
                        "target_name": snap["targetName"],
                        "lat": snap["lat"],
                        "lng": snap["lng"],
                        "risk_score": snap["riskScore"],
                        "risk_category": snap["riskCategory"],
                        "model_version": snap["modelVersion"],
                        "horizon": snap["horizon"],
                        "data_freshness": snap["dataFreshness"],
                        "predicted_flood": snap["predictedFlood"],
                        "is_simulated": snap["isSimulated"],
                        "created_at": snap["createdAt"],
                    }
                ).execute()
            except Exception:
                pass
        return snap

    def record_outcome(
        self,
        *,
        ward: str,
        location_name: str,
        predicted_risk_score: float,
        actual_flood_occurred: bool,
        prediction_snapshot_id: str | None = None,
        incident_id: str | None = None,
        outcome_source: str = "operator_outcome",
        is_simulated: bool = False,
    ) -> dict[str, Any]:
        predicted_flood = predicted_risk_score >= 50.0
        outcome = {
            "id": f"out-{str(uuid.uuid4())[:10]}",
            "predictionSnapshotId": prediction_snapshot_id,
            "incidentId": incident_id,
            "ward": ward,
            "locationName": location_name,
            "predictedRiskScore": round(predicted_risk_score, 1),
            "predictedFlood": predicted_flood,
            "actualFloodOccurred": bool(actual_flood_occurred),
            "outcomeSource": outcome_source,
            "isSimulated": bool(is_simulated),
            "recordedAt": datetime.now(IST).isoformat(),
        }
        self._outcomes.insert(0, outcome)

        # Also add real observed flood outcomes into the archive feed
        if not is_simulated and actual_flood_occurred:
            self._archive.insert(
                0,
                {
                    "id": f"arch-{outcome['id']}",
                    "eventDate": datetime.now(IST).strftime("%Y-%m-%d"),
                    "ward": ward,
                    "corridorName": location_name,
                    "durationHours": 2.0,
                    "peakRainfallMm24h": 0.0,
                    "causeSummary": f"Recorded operator outcome ({outcome_source}); predicted risk {predicted_risk_score:.0f}/100.",
                    "recordType": "recorded_outcome",
                    "sourceAttribution": "FloodGuard Operator Outcome Log",
                    "isSimulated": False,
                },
            )
        self._persist_local()

        if self._client is not None:
            try:
                self._client.table("incident_outcomes").insert(
                    {
                        "id": outcome["id"],
                        "prediction_snapshot_id": prediction_snapshot_id,
                        "incident_id": incident_id,
                        "ward": ward,
                        "location_name": location_name,
                        "predicted_risk_score": outcome["predictedRiskScore"],
                        "predicted_flood": predicted_flood,
                        "actual_flood_occurred": bool(actual_flood_occurred),
                        "outcome_source": outcome_source,
                        "is_simulated": bool(is_simulated),
                        "recorded_at": outcome["recordedAt"],
                    }
                ).execute()
            except Exception:
                pass
        return outcome

    def get_archive(self) -> dict[str, Any]:
        # Ward frequency summary from real historical + recorded events
        ward_counts: dict[str, int] = {}
        for ev in self._archive:
            if not ev.get("isSimulated", False):
                w = str(ev["ward"])
                ward_counts[w] = ward_counts.get(w, 0) + 1
        top_wards = sorted(
            [{"ward": w, "eventsCount": c} for w, c in ward_counts.items()],
            key=lambda x: x["eventsCount"],
            reverse=True,
        )
        return {
            "events": self._archive,
            "snapshotsCount": len([s for s in self._snapshots if not s.get("isSimulated", False)]),
            "topRecurringWards": top_wards,
        }

    def evaluate_predictions(self) -> dict[str, Any]:
        """
        Compute precision, recall, F1, and accuracy STRICTLY over real labelled outcomes
        (isSimulated == False). Returns 'insufficient_data' if < 5 real outcomes exist.
        """
        real_outcomes = [o for o in self._outcomes if not o.get("isSimulated", False)]
        excluded_sim = len(self._outcomes) - len(real_outcomes)

        if len(real_outcomes) < MIN_REAL_OUTCOMES_FOR_METRICS:
            return {
                "evaluationStatus": "insufficient_data",
                "minimumRequiredOutcomes": MIN_REAL_OUTCOMES_FOR_METRICS,
                "realOutcomesCount": len(real_outcomes),
                "excludedSimulatedCount": excluded_sim,
                "precision": None,
                "recall": None,
                "f1Score": None,
                "accuracy": None,
                "confusionMatrix": None,
                "explanation": (
                    f"Insufficient real labelled outcomes ({len(real_outcomes)}/{MIN_REAL_OUTCOMES_FOR_METRICS} required). "
                    "Simulated events are strictly excluded and synthetic accuracy figures are never fabricated."
                ),
            }

        tp = sum(1 for o in real_outcomes if o["predictedFlood"] and o["actualFloodOccurred"])
        fp = sum(1 for o in real_outcomes if o["predictedFlood"] and not o["actualFloodOccurred"])
        tn = sum(1 for o in real_outcomes if not o["predictedFlood"] and not o["actualFloodOccurred"])
        fn = sum(1 for o in real_outcomes if not o["predictedFlood"] and o["actualFloodOccurred"])

        precision = round(tp / (tp + fp), 3) if (tp + fp) > 0 else 0.0
        recall = round(tp / (tp + fn), 3) if (tp + fn) > 0 else 0.0
        f1 = (
            round(2 * precision * recall / (precision + recall), 3)
            if (precision + recall) > 0
            else 0.0
        )
        accuracy = round((tp + tn) / len(real_outcomes), 3)

        return {
            "evaluationStatus": "computed",
            "minimumRequiredOutcomes": MIN_REAL_OUTCOMES_FOR_METRICS,
            "realOutcomesCount": len(real_outcomes),
            "excludedSimulatedCount": excluded_sim,
            "precision": precision,
            "recall": recall,
            "f1Score": f1,
            "accuracy": accuracy,
            "confusionMatrix": {"tp": tp, "fp": fp, "tn": tn, "fn": fn},
            "explanation": (
                f"Evaluated on {len(real_outcomes)} real labelled outcomes "
                f"(excluded {excluded_sim} simulated records). Threshold: riskScore >= 50."
            ),
        }


memory_store = FloodMemoryStore()
