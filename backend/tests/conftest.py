from __future__ import annotations

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.main import app  # noqa: E402
from app.services.incidents import incident_store  # noqa: E402
from app.services.memory import HISTORICAL_REFERENCE_EVENTS, memory_store  # noqa: E402
from app.services.security import report_rate_limiter  # noqa: E402
from app.services.sensors import sensor_store  # noqa: E402
from app.services.supabase_db import report_store  # noqa: E402
from app.services.weather_tide import reset_weather_cache  # noqa: E402


@pytest.fixture()
def isolated_client(tmp_path: Path):
    """Provide a TestClient with isolated local stores, reset rate-limiter, and clean weather cache."""
    orig_client = report_store._client
    orig_path = report_store._local_path
    orig_mem = list(report_store._memory_reports)

    orig_s_client = sensor_store._client
    orig_s_path = sensor_store._local_path
    orig_s_mem = list(sensor_store._memory_sensors)

    orig_i_client = incident_store._client
    orig_i_path = incident_store._local_path
    orig_i_mem = list(incident_store._incidents)

    orig_m_client = memory_store._client
    orig_m_path = memory_store._local_path
    orig_m_snaps = list(memory_store._snapshots)
    orig_m_arch = list(memory_store._archive)
    orig_m_out = list(memory_store._outcomes)

    report_store._client = None
    report_store._local_path = tmp_path / "test_reports.json"
    report_store._memory_reports = []
    report_store._load_or_seed_local()

    sensor_store._client = None
    sensor_store._local_path = tmp_path / "test_sensors.json"
    sensor_store._memory_sensors = []

    incident_store._client = None
    incident_store._local_path = tmp_path / "test_incidents.json"
    incident_store._incidents = []

    memory_store._client = None
    memory_store._local_path = tmp_path / "test_memory.json"
    memory_store._snapshots = []
    memory_store._archive = list(HISTORICAL_REFERENCE_EVENTS)
    memory_store._outcomes = []

    report_rate_limiter.reset()
    reset_weather_cache()

    with TestClient(app) as client:
        yield client

    report_store._client = orig_client
    report_store._local_path = orig_path
    report_store._memory_reports = orig_mem

    sensor_store._client = orig_s_client
    sensor_store._local_path = orig_s_path
    sensor_store._memory_sensors = orig_s_mem

    incident_store._client = orig_i_client
    incident_store._local_path = orig_i_path
    incident_store._incidents = orig_i_mem

    memory_store._client = orig_m_client
    memory_store._local_path = orig_m_path
    memory_store._snapshots = orig_m_snaps
    memory_store._archive = orig_m_arch
    memory_store._outcomes = orig_m_out

    report_rate_limiter.reset()
    reset_weather_cache()
