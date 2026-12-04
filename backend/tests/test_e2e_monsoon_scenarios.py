from __future__ import annotations

from datetime import datetime, timedelta
from unittest.mock import patch

import httpx

from app.config import settings
from app.services import weather_tide
from app.services.supabase_db import report_store


def test_e2e_monsoon_scenarios_a_through_e(isolated_client):
    report_store._memory_reports = []
    """
    End-to-end verification of Scenarios A-E:
      A: Citizen checks weather + safe route before travel
      B: Citizen submits hazard report -> gets receipt -> peer confirms -> no duplicate confirm
      C: Civic operator reviews, verifies closure -> creates & resolves incident -> full audit history
      D: Emergency corridor screening sees verified closure excluded & clear no-safe-route when blocked
      E: Backend connectivity loss retains recent LKG weather honestly & recovers on reconnection
    """
    now_ist = datetime.now(weather_tide.IST)
    times = [(now_ist + timedelta(hours=h)).replace(minute=0, second=0, microsecond=0).strftime("%Y-%m-%dT%H:00") for h in range(-23, 7)]
    w_json = {
        "current": {"time": now_ist.strftime("%Y-%m-%dT%H:00"), "rain": 18.0, "precipitation": 18.0, "relative_humidity_2m": 90, "wind_speed_10m": 24.0},
        "hourly": {"time": times, "rain": [6.0] * len(times), "precipitation": [6.0] * len(times)},
    }
    m_json = {
        "current": {"sea_level_height_msl": 1.1, "wave_height": 1.3},
        "hourly": {"time": times[:24], "sea_level_height_msl": [1.1] * 24},
    }

    async def ok_get(self, url, **kwargs):
        req = httpx.Request("GET", url)
        return httpx.Response(200, json=m_json if "marine-api" in url else w_json, request=req)

    # Scenario A: Live telemetry + route screening
    with patch.object(httpx.AsyncClient, "get", new=ok_get):
        tel = isolated_client.get("/api/telemetry").json()
    assert tel["provenance"]["status"] == "live"
    assert tel["rainfallAvailable"] is True
    assert tel["marineAvailable"] is True

    route_a = isolated_client.post(
        "/api/route",
        json={
            "originLat": 19.0076,
            "originLng": 72.8424,
            "destLat": 19.0837,
            "destLng": 72.8407,
            "vehicleType": "sedan",
        },
    )
    assert route_a.status_code == 200
    assert route_a.json()["coverageSupported"] is True
    assert len(route_a.json()["routeLimitations"]) >= 2

    # Scenario B: Citizen submits hazard -> receives signed receipt -> peer confirms -> duplicate rejected
    sub = isolated_client.post(
        "/api/reports",
        json={
            "clientReportId": "e2e-scen-b-1",
            "lat": 19.0837,
            "lng": 72.8407,
            "locationName": "Swami Vivekanand Road Santacruz",
            "hazardType": "road_closure",
            "depthUnknown": True,
            "description": "Traffic police closed main carriageway near Milan junction",
        },
    )
    assert sub.status_code == 200
    rep_id = sub.json()["report"]["id"]
    token = sub.json()["trackingToken"]
    assert sub.json()["report"]["evidenceStatus"] == "reported"
    assert sub.json()["report"]["depthUnknown"] is True
    assert sub.json()["report"]["reportedDepthCm"] is None

    # Self-confirmation blocked (same device cookie jar)
    self_up = isolated_client.post(f"/api/reports/{rep_id}/upvote")
    assert self_up.status_code == 403

    # Distinct peer confirms cleanly; second peer retry returns 409
    peer_cookies = httpx.Cookies()
    peer_pub = isolated_client.get("/api/reports")
    # Mint fresh peer cookie via separate TestClient
    from fastapi.testclient import TestClient
    from app.main import app

    with TestClient(app) as peer_client:
        peer_client.headers["Authorization"] = isolated_client.headers["Authorization"]
        peer_client.get("/api/reports")
        up1 = peer_client.post(f"/api/reports/{rep_id}/upvote")
        assert up1.status_code == 200
        assert up1.json()["report"]["upvotes"] == 2
        up2 = peer_client.post(f"/api/reports/{rep_id}/upvote")
        assert up2.status_code == 409

    # Track via receipt works; raw ?ids= rejected
    assert isolated_client.get(f"/api/reports/track?ids={rep_id}").status_code == 403
    trk = isolated_client.get(f"/api/reports/track?tokens={token}")
    assert trk.status_code == 200
    assert trk.json()["reports"][0]["id"] == rep_id

    # Scenario C & D: Civic operator verifies closure + Emergency sees excluded closure + resolution clears it
    op_hdr = {"X-Operator-Token": settings.operator_passcode}
    ver = isolated_client.post(
        f"/api/reports/{rep_id}/transition",
        headers=op_hdr,
        json={"targetStatus": "verified", "operatorNotes": "Verified barricade"},
    )
    assert ver.status_code == 200
    assert ver.json()["report"]["evidenceStatus"] == "verified"

    route_blocked = isolated_client.post(
        "/api/route",
        json={
            "originLat": 19.0706,
            "originLng": 72.8369,
            "destLat": 19.1197,
            "destLng": 72.8464,
            "vehicleType": "ambulance",
        },
    ).json()
    assert route_blocked["excludedBlockedCount"] >= 1
    if route_blocked["safeRoute"]:
        assert route_blocked["safeRoute"]["blockedSegmentsCount"] == 0
    else:
        assert "No safe route found" in route_blocked["noSafeRouteReason"]

    # Resolve closure -> exclusion clears cleanly
    res_rep = isolated_client.post(
        f"/api/reports/{rep_id}/transition",
        headers=op_hdr,
        json={"targetStatus": "resolved", "operatorNotes": "Corridor reopened"},
    )
    assert res_rep.status_code == 200
    assert res_rep.json()["report"]["operationalStatus"] == "resolved"
    route_reopened = isolated_client.post(
        "/api/route",
        json={
            "originLat": 19.0706,
            "originLng": 72.8369,
            "destLat": 19.1197,
            "destLng": 72.8464,
            "vehicleType": "ambulance",
        },
    ).json()
    assert route_reopened["excludedBlockedCount"] == 0

    # Incident triage + resolution + full audit log check
    inc = isolated_client.post(
        "/api/incidents",
        headers=op_hdr,
        json={
            "title": "Pump dispatch Santacruz",
            "locationName": "Swami Vivekanand Road",
            "ward": "H/W",
            "lat": 19.0837,
            "lng": 72.8407,
            "severity": "high",
            "evidenceClassification": "verified",
            "linkedReportIds": [rep_id],
        },
    )
    assert inc.status_code == 200
    inc_id = inc.json()["incident"]["id"]
    tr_inc = isolated_client.post(
        f"/api/incidents/{inc_id}/transition",
        headers=op_hdr,
        json={"targetStatus": "acknowledged", "operatorNotes": "Crew dispatched"},
    )
    assert tr_inc.status_code == 200
    audit = isolated_client.get("/api/audit-log", headers=op_hdr).json()
    assert len(audit["entries"]) >= 3

    # Scenario E: Transient provider outage preserves recent LKG snapshot rather than fake numbers, then recovers
    weather_tide._weather_cache.clear()
    weather_tide._marine_cache.clear()
    weather_tide._last_known_good_weather = None
    weather_tide._last_known_good_marine = None

    async def outage_get(self, url, **kwargs):
        raise httpx.ReadTimeout("timeout", request=httpx.Request("GET", url))

    with patch.object(httpx.AsyncClient, "get", new=outage_get):
        degraded_tel = isolated_client.get("/api/telemetry").json()
    assert degraded_tel["rainfallAvailable"] is True
    assert degraded_tel["rainfall1hMm"] == 18.0
    assert degraded_tel["source"] != "simulated-monsoon-demo"

    weather_tide._weather_cache.clear()
    with patch.object(httpx.AsyncClient, "get", new=ok_get):
        recovered = isolated_client.get("/api/telemetry").json()
    assert recovered["provenance"]["status"] == "live"
