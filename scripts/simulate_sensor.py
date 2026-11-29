"""
Software-Only Simulated Water-Level Sensor Trigger (FloodGuard Mumbai)
======================================================================
Sends clearly tagged `isSimulated=true` virtual sensor readings to
POST /api/sensors/ingest for live demonstration of evidence corroboration.

Example:
  python scripts/simulate_sensor.py --location milan-subway --depth-cm 45
"""

from __future__ import annotations

import argparse
import json
import os
import urllib.request

PRESET_LOCATIONS = {
    "milan-subway": ("SIM-MILAN-01", "Milan Subway Underpass (Simulated Sensor)", 19.0837, 72.8407, "H/W"),
    "andheri-subway": ("SIM-ANDHERI-01", "Andheri Subway Sump (Simulated Sensor)", 19.1197, 72.8464, "K/W"),
    "hindmata": ("SIM-HINDMATA-01", "Hindmata Junction Sump (Simulated Sensor)", 19.0076, 72.8424, "F/S"),
    "sion-circle": ("SIM-SION-01", "Sion Circle Outfall (Simulated Sensor)", 19.0434, 72.8617, "F/N"),
    "mithi-bkc": ("SIM-MITHI-01", "Mithi River BKC Bridge Gauge (Simulated Sensor)", 19.0653, 72.8682, "H/E"),
    "kurla-lbs": ("SIM-KURLA-01", "Kurla LBS Bail Bazar (Simulated Sensor)", 19.0726, 72.8794, "L"),
}


def main() -> None:
    parser = argparse.ArgumentParser(description="Push a simulated water-level sensor event to FloodGuard API.")
    parser.add_argument("--location", choices=list(PRESET_LOCATIONS.keys()), default="milan-subway")
    parser.add_argument("--depth-cm", type=float, default=45.0)
    parser.add_argument("--threshold-cm", type=float, default=25.0)
    parser.add_argument("--api-url", default=os.environ.get("API_BASE_URL", "http://localhost:8000"))
    parser.add_argument("--passcode", default=os.environ.get("OPERATOR_PASSCODE", ""))
    args = parser.parse_args()
    if not args.passcode:
        raise SystemExit("Error: set OPERATOR_PASSCODE env var or pass --passcode explicitly.")

    device_id, loc_name, lat, lng, ward = PRESET_LOCATIONS[args.location]
    payload = {
        "deviceId": device_id,
        "locationName": loc_name,
        "lat": lat,
        "lng": lng,
        "depthCm": args.depth_cm,
        "thresholdCm": args.threshold_cm,
        "ward": ward,
    }
    req = urllib.request.Request(
        f"{args.api_url.rstrip('/')}/api/sensors/ingest",
        data=json.dumps(payload).encode("utf-8"),
        method="POST",
        headers={
            "Content-Type": "application/json",
            "X-Operator-Token": args.passcode,
        },
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        result = json.loads(resp.read().decode("utf-8"))
        print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
