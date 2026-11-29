from __future__ import annotations

from app.config import settings

OP_HEADERS = {"X-Operator-Token": settings.operator_passcode}


def test_incident_triage_state_machine_and_operator_guard(isolated_client):
    # Unauthenticated mutation must be rejected
    unauth = isolated_client.post(
        "/api/incidents",
        json={
            "title": "Hindmata Corridor Waterlogging",
            "locationName": "Hindmata Junction",
            "ward": "F/S",
            "lat": 19.0091,
            "lng": 72.8422,
            "severity": "high",
            "evidenceClassification": "corroborated",
        },
    )
    assert unauth.status_code in (401, 403)

    # Operator creates incident -> starts at 'new' with initial statusHistory entry
    created_resp = isolated_client.post(
        "/api/incidents",
        headers=OP_HEADERS,
        json={
            "title": "Hindmata Corridor Waterlogging",
            "locationName": "Hindmata Junction",
            "ward": "F/S",
            "lat": 19.0091,
            "lng": 72.8422,
            "severity": "high",
            "triggerReason": "Corroborated rainfall + drainage exceedance",
            "evidenceClassification": "corroborated",
            "dataFreshness": "live",
        },
    )
    assert created_resp.status_code == 200
    inc = created_resp.json()["incident"]
    inc_id = inc["id"]
    assert inc["status"] == "new"
    assert len(inc["statusHistory"]) == 1
    assert inc["statusHistory"][0]["status"] == "new"

    # Invalid direct jump new -> resolved must return 400
    bad_jump = isolated_client.post(
        f"/api/incidents/{inc_id}/transition",
        headers=OP_HEADERS,
        json={"targetStatus": "resolved", "operatorNotes": "Skipping triage"},
    )
    assert bad_jump.status_code == 400

    # Valid chain: new -> reviewing -> acknowledged -> assigned -> in_progress -> resolved
    steps = [
        ("reviewing", None, None, "Reviewing nearby reports", None),
        ("acknowledged", None, None, "Confirmed risk corridor", None),
        ("assigned", "Inspect gully & pre-position mobile pump", "Ward F/S Field Team", "Assigned task", None),
        ("in_progress", None, None, "Pump staging underway", None),
        ("resolved", None, None, "Water receded cleanly", True),
    ]
    for target, task, team, notes, observed in steps:
        payload: dict = {"targetStatus": target, "operatorNotes": notes}
        if task is not None:
            payload["assignedTask"] = task
        if team is not None:
            payload["assignedTeam"] = team
        if observed is not None:
            payload["observedFloodOutcome"] = observed
        r = isolated_client.post(f"/api/incidents/{inc_id}/transition", headers=OP_HEADERS, json=payload)
        assert r.status_code == 200
        assert r.json()["incident"]["status"] == target

    final_inc = isolated_client.get("/api/incidents", params={"status": "resolved"}).json()["incidents"][0]
    assert len(final_inc["statusHistory"]) == 6
    assert final_inc["assignedTask"] == "Inspect gully & pre-position mobile pump"
    assert final_inc["assignedTeam"] == "Ward F/S Field Team"


def test_emergency_access_and_civic_playbook_rigor(isolated_client):
    med_resp = isolated_client.get(
        "/api/medical-isolation",
        params={"rainfall_mm_hr": 85.0, "tide_height_m": 4.6, "drainage_efficiency_pct": 65.0, "offline_mode": "true"},
    )
    assert med_resp.status_code == 200
    med = med_resp.json()
    assert "Census of India 2011" in med["populationSource"]
    assert med["populationMethodology"]
    assert med["disclaimer"]
    for pin in med["standbyPins"]:
        assert pin["label"] == "Candidate Staging Location (Simulated)"
        assert pin["isSimulated"] is True
        assert pin["screeningCriteria"]

    play_resp = isolated_client.get(
        "/api/civic-playbook",
        headers=OP_HEADERS,
        params={"rainfall_mm_hr": 85.0, "tide_height_m": 4.6, "drainage_efficiency_pct": 65.0, "offline_mode": "true"},
    )
    assert play_resp.status_code == 200
    playbook = play_resp.json()
    assert "RECOMMENDED (SIMULATED)" in playbook["disclaimer"] or "decision-support" in playbook["disclaimer"].lower()
    assert len(playbook["actions"]) > 0
    for act in playbook["actions"]:
        assert act["isRecommendedSimulated"] is True
        assert "RECOMMENDED (SIMULATED)" in act["title"]
        assert act["triggerRule"]
        assert act["supportingEvidence"]


def test_flood_memory_archive_and_honest_evaluation(isolated_client):
    arch = isolated_client.get("/api/memory/archive").json()
    assert len(arch["events"]) >= 5
    assert all(e["recordType"] == "historical_reference" and e["isSimulated"] is False for e in arch["events"])

    # Post 6 simulated outcomes -> MUST NOT count toward real evaluation metrics
    for i in range(6):
        r = isolated_client.post(
            "/api/memory/outcomes",
            headers=OP_HEADERS,
            json={
                "ward": "F/N",
                "locationName": f"Sim Test {i}",
                "predictedRiskScore": 80.0,
                "actualFloodOccurred": True,
                "isSimulated": True,
            },
        )
        assert r.status_code == 200

    ev_low = isolated_client.get("/api/memory/evaluation").json()
    assert ev_low["evaluationStatus"] == "insufficient_data"
    assert ev_low["realOutcomesCount"] == 0
    assert ev_low["excludedSimulatedCount"] == 6
    assert ev_low["precision"] is None
    assert ev_low["recall"] is None

    # Post 5 real labelled outcomes (3 TP, 1 FP, 1 FN -> precision=0.75, recall=0.75, f1=0.75, acc=0.6)
    real_cases = [
        (78.0, True),
        (65.0, True),
        (55.0, True),
        (62.0, False),  # FP
        (30.0, True),   # FN
    ]
    for idx, (score, occurred) in enumerate(real_cases):
        r = isolated_client.post(
            "/api/memory/outcomes",
            headers=OP_HEADERS,
            json={
                "ward": "K/W",
                "locationName": f"Real Verified Corridor {idx}",
                "predictedRiskScore": score,
                "actualFloodOccurred": occurred,
                "outcomeSource": "verified_report",
                "isSimulated": False,
            },
        )
        assert r.status_code == 200

    ev_ok = isolated_client.get("/api/memory/evaluation").json()
    assert ev_ok["evaluationStatus"] == "computed"
    assert ev_ok["realOutcomesCount"] == 5
    assert ev_ok["excludedSimulatedCount"] == 6
    assert ev_ok["confusionMatrix"] == {"tp": 3, "fp": 1, "tn": 0, "fn": 1}
    assert ev_ok["precision"] == 0.75
    assert ev_ok["recall"] == 0.75
    assert ev_ok["f1Score"] == 0.75
    assert ev_ok["accuracy"] == 0.6


def test_what_if_scenario_compare_isolated_from_real_memory(isolated_client):
    before_ev = isolated_client.get("/api/memory/evaluation").json()
    before_arch = isolated_client.get("/api/memory/archive").json()

    resp = isolated_client.post(
        "/api/scenarios/compare",
        json={
            "rainfallMmHr": 110.0,
            "rainfallDurationHours": 4.0,
            "tideHeightM": 4.75,
            "drainageEfficiencyPct": 60.0,
            "drainInterventionBoostPct": 0.0,
            "offlineMode": True,
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["isSimulated"] is True
    assert data["scenarioSummary"]["dataFreshness"] == "simulated"
    assert data["delta"]["avgRiskDelta"] > 0
    assert len(data["variablesChanged"]) >= 3
    assert len(data["topWardDeltas"]) > 0

    # Intervention boost reduces risk compared to unmitigated storm
    resp_boost = isolated_client.post(
        "/api/scenarios/compare",
        json={
            "rainfallMmHr": 110.0,
            "rainfallDurationHours": 4.0,
            "tideHeightM": 4.75,
            "drainageEfficiencyPct": 60.0,
            "drainInterventionBoostPct": 35.0,
            "offlineMode": True,
        },
    )
    assert resp_boost.status_code == 200
    assert resp_boost.json()["scenarioSummary"]["avgRiskScore"] < data["scenarioSummary"]["avgRiskScore"]

    # Confirm scenario runs did not pollute evaluation or snapshots
    after_ev = isolated_client.get("/api/memory/evaluation").json()
    after_arch = isolated_client.get("/api/memory/archive").json()
    assert after_ev["realOutcomesCount"] == before_ev["realOutcomesCount"]
    assert after_ev["excludedSimulatedCount"] == before_ev["excludedSimulatedCount"]
    assert after_arch["snapshotsCount"] == before_arch["snapshotsCount"]
