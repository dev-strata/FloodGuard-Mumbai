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
# Sample threshold for preliminary descriptive screening only (never claims calibrated validation)
MIN_REAL_OUTCOMES_FOR_METRICS = 20

HISTORICAL_REFERENCE_EVENTS: list[dict[str, Any]] = [
    {
        "id": "hist-2019-07-02",
        "eventDate": "2019-07-02",
        "ward": "P/N",
        "corridorName": "Malad Subway & Milan Subway Corridors",
        "lat": None,
        "lng": None,
        "geographicPrecision": "ward_and_corridor_text",
        "coordinatesVerified": False,
        "durationHours": 9.5,
        "peakRainfallMm24h": 375.2,
        "causeSummary": "Extreme 24h monsoon burst coupled with high Arabian Sea spring tide; low-HAND railway subways inundated.",
        "recordType": "historical_reference",
        "verificationStatus": "unverified_historical_reference",
        "sourceAttribution": "Unverified Historical Reference — IMD Santacruz / BMC Monsoon Archive Summary (2019)",
        "sourceOrganization": "IMD / Brihanmumbai Municipal Corporation (Secondary Reference)",
        "sourceTitle": "Mumbai Monsoon 2019 Event Summary (Unverified URL/Page)",
        "sourceUrl": None,
        "retrievalDate": "2026-11-28",
        "limitations": "No primary station log, PDF page number, or surveyed flood footprint coordinates attached.",
        "isSimulated": False,
    },
    {
        "id": "hist-2020-08-05",
        "eventDate": "2020-08-05",
        "ward": "D",
        "corridorName": "Pedder Road, Hindmata & South Mumbai Lowlands",
        "lat": None,
        "lng": None,
        "geographicPrecision": "ward_and_corridor_text",
        "coordinatesVerified": False,
        "durationHours": 7.0,
        "peakRainfallMm24h": 331.8,
        "causeSummary": "Intense Colaba cloudburst + gusting onshore winds overwhelming gravity outfalls.",
        "recordType": "historical_reference",
        "verificationStatus": "unverified_historical_reference",
        "sourceAttribution": "Unverified Historical Reference — IMD Colaba / BMC Monsoon Archive Summary (2020)",
        "sourceOrganization": "IMD / Brihanmumbai Municipal Corporation (Secondary Reference)",
        "sourceTitle": "Mumbai Monsoon 2020 Event Summary (Unverified URL/Page)",
        "sourceUrl": None,
        "retrievalDate": "2026-11-28",
        "limitations": "Textual corridor reference only; exact water-depth hydrographs and extent polygons unavailable.",
        "isSimulated": False,
    },
    {
        "id": "hist-2021-07-18",
        "eventDate": "2021-07-18",
        "ward": "M/W",
        "corridorName": "Chembur Shell Colony, Vikhroli & Kurla LBS",
        "lat": None,
        "lng": None,
        "geographicPrecision": "ward_and_corridor_text",
        "coordinatesVerified": False,
        "durationHours": 8.0,
        "peakRainfallMm24h": 253.0,
        "causeSummary": "Mithi River catchment runoff spike + hill-slope drainage congestion.",
        "recordType": "historical_reference",
        "verificationStatus": "unverified_historical_reference",
        "sourceAttribution": "Unverified Historical Reference — IMD / BMC Monsoon Research Summary (2021)",
        "sourceOrganization": "IMD / BMC (Secondary Literature Reference)",
        "sourceTitle": "Mumbai 2021 Flood Event Reference (Unverified URL/Page)",
        "sourceUrl": None,
        "retrievalDate": "2026-11-28",
        "limitations": "No primary telemetry trace or verified GPS polygon attached.",
        "isSimulated": False,
    },
    {
        "id": "hist-2023-07-26",
        "eventDate": "2023-07-26",
        "ward": "K/W",
        "corridorName": "Andheri Subway & Sion Circle",
        "lat": None,
        "lng": None,
        "geographicPrecision": "ward_and_corridor_text",
        "coordinatesVerified": False,
        "durationHours": 5.5,
        "peakRainfallMm24h": 182.4,
        "causeSummary": "Short-duration intense rainfall peak coinciding with >4.4m high tide.",
        "recordType": "historical_reference",
        "verificationStatus": "unverified_historical_reference",
        "sourceAttribution": "Unverified Historical Reference — Public Media & BMC Advisory Summary (2023)",
        "sourceOrganization": "Public Civic Media Archive (Secondary Reference)",
        "sourceTitle": "July 2023 Mumbai Traffic Advisory Summary (Unverified URL/Page)",
        "sourceUrl": None,
        "retrievalDate": "2026-11-28",
        "limitations": "Public report synthesis; unverified against primary gauge/subway depth logs.",
        "isSimulated": False,
    },
    {
        "id": "hist-2024-07-08",
        "eventDate": "2024-07-08",
        "ward": "F/N",
        "corridorName": "King's Circle, Dadar TT & Mankhurd Link Road",
        "lat": None,
        "lng": None,
        "geographicPrecision": "ward_and_corridor_text",
        "coordinatesVerified": False,
        "durationHours": 6.5,
        "peakRainfallMm24h": 268.0,
        "causeSummary": "Overnight 300mm-class cell over Island City and Eastern Suburbs causing rail/road delays.",
        "recordType": "historical_reference",
        "verificationStatus": "unverified_historical_reference",
        "sourceAttribution": "Unverified Historical Reference — IMD / BMC Monsoon Archive Summary (2024)",
        "sourceOrganization": "IMD / Brihanmumbai Municipal Corporation (Secondary Reference)",
        "sourceTitle": "July 2024 Mumbai Monsoon Summary (Unverified URL/Page)",
        "sourceUrl": None,
        "retrievalDate": "2026-11-28",
        "limitations": "Approximate 24h peak and duration; exact ward-by-ward validation polygons absent.",
        "isSimulated": False,
    },
]

_REF_BY_ID = {ev["id"]: ev for ev in HISTORICAL_REFERENCE_EVENTS}


class FloodMemoryStore:
    """
    Persistent Flood Memory & Evaluation Store.
    Tracks prediction snapshots, historical archive events, and labelled outcomes.
    Uses PostgreSQL when Supabase is configured; strictly excludes simulated records.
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
        self._client = init_supabase_client("memory")

    @staticmethod
    def _enrich_reference_record(ev: dict[str, Any]) -> dict[str, Any]:
        ref = _REF_BY_ID.get(ev.get("id", ""))
        if ref:
            return dict(ref)
        out = dict(ev)
        out.setdefault("lat", None)
        out.setdefault("lng", None)
        out.setdefault("geographicPrecision", "ward_and_corridor_text")
        out.setdefault("coordinatesVerified", False)
        out.setdefault("verificationStatus", "unverified_historical_reference")
        out.setdefault("sourceOrganization", out.get("sourceAttribution", "Unknown"))
        out.setdefault("sourceTitle", out.get("corridorName", "Flood Event"))
        out.setdefault("sourceUrl", None)
        out.setdefault("retrievalDate", "2026-11-28")
        out.setdefault("limitations", "No verified spatial coordinates or gauge trace attached.")
        return out

    def _load_or_seed_local(self) -> None:
        data = atomic_read_json(self._local_path, None)
        if isinstance(data, dict):
            self._snapshots = data.get("snapshots", [])
            raw_arch = data.get("archive", list(HISTORICAL_REFERENCE_EVENTS))
            self._archive = [self._enrich_reference_record(ev) for ev in raw_arch]
            self._outcomes = data.get("outcomes", [])
            return

        self._snapshots = []
        self._archive = [dict(ev) for ev in HISTORICAL_REFERENCE_EVENTS]
        self._outcomes = []
        self._persist_local()

    def _persist_local(self) -> None:
        atomic_write_json(
            self._local_path,
            {
                "snapshots": self._snapshots[-200:],
                "archive": self._archive,
                "outcomes": self._outcomes[-200:],
            },
        )

    def list_snapshots(self) -> list[dict[str, Any]]:
        if self._client is not None:
            try:
                res = (
                    self._client.table("prediction_snapshots")
                    .select("*")
                    .order("created_at", desc=True)
                    .limit(200)
                    .execute()
                )
                return [
                    {
                        "id": str(r["id"]),
                        "ward": r["ward"],
                        "targetName": r["target_name"],
                        "lat": float(r["lat"]),
                        "lng": float(r["lng"]),
                        "riskScore": float(r["risk_score"]),
                        "riskCategory": r["risk_category"],
                        "modelVersion": r["model_version"],
                        "horizon": r.get("horizon", "0-6h"),
                        "dataFreshness": r["data_freshness"],
                        "predictedFlood": bool(r["predicted_flood"]),
                        "isSimulated": bool(r.get("is_simulated", False)),
                        "createdAt": r["created_at"],
                    }
                    for r in (res.data or [])
                ]
            except Exception as exc:
                persistence_health.record_db_failure("memory.list_snapshots", exc, is_write=False)
        return list(self._snapshots)

    def list_outcomes(self) -> list[dict[str, Any]]:
        if self._client is not None:
            try:
                res = (
                    self._client.table("incident_outcomes")
                    .select("*")
                    .order("recorded_at", desc=True)
                    .limit(200)
                    .execute()
                )
                return [
                    {
                        "id": str(r["id"]),
                        "predictionSnapshotId": r.get("prediction_snapshot_id"),
                        "incidentId": r.get("incident_id"),
                        "ward": r["ward"],
                        "locationName": r["location_name"],
                        "predictedRiskScore": float(r["predicted_risk_score"]),
                        "predictedFlood": bool(r["predicted_flood"]),
                        "actualFloodOccurred": bool(r["actual_flood_occurred"]),
                        "outcomeSource": r.get("outcome_source", "operator_outcome"),
                        "isSimulated": bool(r.get("is_simulated", False)),
                        "recordedAt": r["recorded_at"],
                    }
                    for r in (res.data or [])
                ]
            except Exception as exc:
                persistence_health.record_db_failure("memory.list_outcomes", exc, is_write=False)
        return list(self._outcomes)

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
        actor: str = "civic_operator",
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
                self._client.table("operator_audit_log").insert(
                    {
                        "action": "prediction_snapshot_record",
                        "target_id": snap["id"],
                        "operator_role": actor,
                        "notes": f"{ward} {target_name} risk={snap['riskScore']}",
                    }
                ).execute()
            except Exception as exc:
                persistence_health.record_db_failure("memory.record_prediction_snapshot", exc, is_write=True)
                raise DatabasePersistenceError("Failed to persist prediction snapshot to PostgreSQL.") from exc

        if is_production_env():
            exc = RuntimeError("PostgreSQL memory client unavailable in production.")
            persistence_health.record_db_failure("memory.record_prediction_snapshot", exc, is_write=True)
            raise DatabasePersistenceError("Database persistence unavailable in production.") from exc

        self._snapshots.insert(0, snap)
        self._persist_local()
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
        actor: str = "civic_operator",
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
                self._client.table("operator_audit_log").insert(
                    {
                        "action": "incident_outcome_record",
                        "target_id": outcome["id"],
                        "operator_role": actor,
                        "notes": f"{ward} actual={actual_flood_occurred} simulated={is_simulated}",
                    }
                ).execute()
            except Exception as exc:
                persistence_health.record_db_failure("memory.record_outcome", exc, is_write=True)
                raise DatabasePersistenceError("Failed to persist outcome to PostgreSQL.") from exc

        if is_production_env():
            exc = RuntimeError("PostgreSQL memory client unavailable in production.")
            persistence_health.record_db_failure("memory.record_outcome", exc, is_write=True)
            raise DatabasePersistenceError("Database persistence unavailable in production.") from exc

        self._outcomes.insert(0, outcome)

        if not is_simulated and actual_flood_occurred:
            arch_row = {
                "id": f"arch-{outcome['id']}",
                "eventDate": datetime.now(IST).strftime("%Y-%m-%d"),
                "ward": ward,
                "corridorName": location_name,
                "lat": None,
                "lng": None,
                "geographicPrecision": "corridor_text_from_operator_outcome",
                "coordinatesVerified": False,
                "durationHours": 0.0,
                "peakRainfallMm24h": 0.0,
                "causeSummary": f"Recorded outcome ({outcome_source}); modelled risk index {predicted_risk_score:.0f}/100.",
                "recordType": "recorded_outcome",
                "verificationStatus": "operator_recorded_outcome",
                "sourceAttribution": "FloodGuard Operator Outcome Log",
                "sourceOrganization": "FloodGuard Operator Session",
                "sourceTitle": f"Incident/Report Outcome {outcome['id']}",
                "sourceUrl": None,
                "retrievalDate": datetime.now(IST).strftime("%Y-%m-%d"),
                "limitations": "Operator outcome only; no standalone post-event flood hydrograph attached.",
                "isSimulated": False,
            }
            self._archive.insert(0, arch_row)
            if self._client is not None:
                try:
                    self._client.table("flood_archive_events").insert(
                        {
                            "id": arch_row["id"],
                            "event_date": arch_row["eventDate"],
                            "ward": arch_row["ward"],
                            "corridor_name": arch_row["corridorName"],
                            "duration_hours": arch_row["durationHours"],
                            "peak_rainfall_mm_24h": arch_row["peakRainfallMm24h"],
                            "cause_summary": arch_row["causeSummary"],
                            "record_type": "recorded_outcome",
                            "source_attribution": arch_row["sourceAttribution"],
                            "is_simulated": False,
                        }
                    ).execute()
                except Exception as exc:
                    persistence_health.record_db_failure("memory.record_archive_outcome", exc, is_write=True)

        self._persist_local()
        return outcome

    def get_archive(self) -> dict[str, Any]:
        events = list(self._archive)
        if self._client is not None:
            try:
                res = self._client.table("flood_archive_events").select("*").order("event_date", desc=True).limit(100).execute()
                db_events = [
                    self._enrich_reference_record(
                        {
                            "id": str(r["id"]),
                            "eventDate": r["event_date"],
                            "ward": r["ward"],
                            "corridorName": r["corridor_name"],
                            "durationHours": float(r.get("duration_hours", 0.0)),
                            "peakRainfallMm24h": float(r.get("peak_rainfall_mm_24h", 0.0)),
                            "causeSummary": r.get("cause_summary", ""),
                            "recordType": r.get("record_type", "historical_reference"),
                            "sourceAttribution": r.get("source_attribution", ""),
                            "isSimulated": False,
                        }
                    )
                    for r in (res.data or [])
                ]
                seen_ids = {e["id"] for e in db_events}
                events = db_events + [e for e in self._archive if e["id"] not in seen_ids]
            except Exception as exc:
                persistence_health.record_db_failure("memory.get_archive", exc, is_write=False)

        ward_counts: dict[str, int] = {}
        for ev in events:
            if not ev.get("isSimulated", False):
                w = str(ev["ward"])
                ward_counts[w] = ward_counts.get(w, 0) + 1
        top_wards = sorted(
            [{"ward": w, "eventsCount": c} for w, c in ward_counts.items()],
            key=lambda x: x["eventsCount"],
            reverse=True,
        )
        snaps = self.list_snapshots()
        return {
            "events": events,
            "snapshotsCount": len([s for s in snaps if not s.get("isSimulated", False)]),
            "topRecurringWards": top_wards,
        }

    def evaluate_predictions(self) -> dict[str, Any]:
        """
        Compute descriptive screening metrics STRICTLY over non-simulated real
        verified/operator outcomes paired with prediction records.
        Requires >= 20 real outcomes (historical reference records are never counted).
        """
        all_outcomes = self.list_outcomes()
        snapshots_by_id = {s["id"]: s for s in self.list_snapshots() if not s.get("isSimulated", False)}
        real_outcomes = [
            o
            for o in all_outcomes
            if not o.get("isSimulated", False)
            and o.get("outcomeSource") in ("operator_outcome", "verified_report")
        ]
        paired_outcomes = [
            o for o in real_outcomes if o.get("predictionSnapshotId") and o["predictionSnapshotId"] in snapshots_by_id
        ]
        excluded_sim = len([o for o in all_outcomes if o.get("isSimulated", False)])

        if len(real_outcomes) < MIN_REAL_OUTCOMES_FOR_METRICS:
            return {
                "evaluationStatus": "insufficient_data",
                "methodologyStatus": "screening_only_not_calibrated",
                "minimumRequiredOutcomes": MIN_REAL_OUTCOMES_FOR_METRICS,
                "realOutcomesCount": len(real_outcomes),
                "pairedSnapshotOutcomesCount": len(paired_outcomes),
                "excludedSimulatedCount": excluded_sim,
                "precision": None,
                "recall": None,
                "f1Score": None,
                "accuracy": None,
                "confusionMatrix": None,
                "explanation": (
                    f"Insufficient real labelled outcomes ({len(real_outcomes)}/{MIN_REAL_OUTCOMES_FOR_METRICS} required "
                    "with spatiotemporal pairing before reporting performance metrics). Historical references and simulated scenarios are excluded."
                ),
            }

        # Evaluate only using threshold >= 50 on real labelled outcomes
        sample = paired_outcomes if len(paired_outcomes) >= MIN_REAL_OUTCOMES_FOR_METRICS else real_outcomes
        tp = sum(1 for o in sample if o["predictedFlood"] and o["actualFloodOccurred"])
        fp = sum(1 for o in sample if o["predictedFlood"] and not o["actualFloodOccurred"])
        tn = sum(1 for o in sample if not o["predictedFlood"] and not o["actualFloodOccurred"])
        fn = sum(1 for o in sample if not o["predictedFlood"] and o["actualFloodOccurred"])

        precision = round(tp / (tp + fp), 3) if (tp + fp) > 0 else 0.0
        recall = round(tp / (tp + fn), 3) if (tp + fn) > 0 else 0.0
        f1 = (
            round(2 * precision * recall / (precision + recall), 3)
            if (precision + recall) > 0
            else 0.0
        )
        accuracy = round((tp + tn) / len(sample), 3)

        return {
            "evaluationStatus": "computed",
            "methodologyStatus": (
                "spatiotemporal_paired_screening"
                if len(paired_outcomes) >= MIN_REAL_OUTCOMES_FOR_METRICS
                else "unpaired_descriptive_screening"
            ),
            "minimumRequiredOutcomes": MIN_REAL_OUTCOMES_FOR_METRICS,
            "realOutcomesCount": len(real_outcomes),
            "pairedSnapshotOutcomesCount": len(paired_outcomes),
            "excludedSimulatedCount": excluded_sim,
            "precision": precision,
            "recall": recall,
            "f1Score": f1,
            "accuracy": accuracy,
            "confusionMatrix": {"tp": tp, "fp": fp, "tn": tn, "fn": fn},
            "explanation": (
                f"Descriptive evaluation on {len(sample)} non-simulated outcomes "
                f"({len(paired_outcomes)} snapshot-paired; excluded {excluded_sim} simulated records). Threshold: riskScore >= 50."
            ),
        }


memory_store = FloodMemoryStore()
