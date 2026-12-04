from __future__ import annotations

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.config import settings  # noqa: E402
from app.main import app  # noqa: E402
from app.services.audit import audit_store  # noqa: E402
from app.services.automation import outbox_store  # noqa: E402
from app.services.incidents import incident_store  # noqa: E402
from app.services.memory import HISTORICAL_REFERENCE_EVENTS, memory_store  # noqa: E402
from app.services.notifications import notification_store  # noqa: E402
from app.services.security import auth_rate_limiter, automation_rate_limiter, notify_rate_limiter, report_rate_limiter  # noqa: E402
from app.services.sensors import sensor_store  # noqa: E402
from app.services.storage_utils import persistence_health  # noqa: E402
from app.services.supabase_db import report_store  # noqa: E402
from app.services.weather_tide import reset_weather_cache, weather_snapshot_store  # noqa: E402


@pytest.fixture()
def isolated_client(tmp_path: Path):
    """Provide a TestClient with isolated local stores, deterministic dev/test auth config, and clean caches."""
    orig_app_env = settings.app_env
    orig_passcode = settings.operator_passcode
    orig_session_secret = settings.operator_session_secret
    orig_jwt_secret = settings.supabase_jwt_secret

    orig_client = report_store._client
    orig_path = report_store._local_path
    orig_conf_path = report_store._confirmations_path
    orig_mem = list(report_store._memory_reports)
    orig_conf = {k: list(v) for k, v in report_store._confirmations.items()}

    orig_s_client = sensor_store._client
    orig_s_path = sensor_store._local_path
    orig_s_mem = list(sensor_store._memory_sensors)

    orig_i_client = incident_store._client
    orig_i_path = incident_store._local_path
    orig_i_mem = list(incident_store._incidents)

    orig_a_client = audit_store._client
    orig_a_path = audit_store._local_path
    orig_a_mem = list(audit_store._entries)

    orig_m_client = memory_store._client
    orig_m_path = memory_store._local_path
    orig_m_snaps = list(memory_store._snapshots)
    orig_m_arch = list(memory_store._archive)
    orig_m_out = list(memory_store._outcomes)

    orig_w_client = weather_snapshot_store._client
    orig_w_path = weather_snapshot_store._local_path

    orig_o_client = outbox_store._client
    orig_o_path = outbox_store._local_path
    orig_o_events = list(outbox_store._events)
    orig_n8n_tok = settings.n8n_service_token

    orig_n_client = notification_store._client
    orig_n_path = notification_store._local_path

    settings.app_env = "development"
    if not settings.operator_passcode:
        settings.operator_passcode = "test-ops-secret-value"
    if not settings.operator_session_secret:
        settings.operator_session_secret = "test-session-signing-key"

    report_store._client = None
    report_store._local_path = tmp_path / "test_reports.json"
    report_store._confirmations_path = tmp_path / "test_confirmations.json"
    report_store._memory_reports = []
    report_store._confirmations = {}
    report_store._load_or_seed_local()

    sensor_store._client = None
    sensor_store._local_path = tmp_path / "test_sensors.json"
    sensor_store._memory_sensors = []

    incident_store._client = None
    incident_store._local_path = tmp_path / "test_incidents.json"
    incident_store._incidents = []

    audit_store._client = None
    audit_store._local_path = tmp_path / "test_audit.json"
    audit_store._entries = []

    memory_store._client = None
    memory_store._local_path = tmp_path / "test_memory.json"
    memory_store._snapshots = []
    memory_store._archive = list(HISTORICAL_REFERENCE_EVENTS)
    memory_store._outcomes = []

    weather_snapshot_store._client = None
    weather_snapshot_store._local_path = tmp_path / "test_weather_snapshots.json"

    outbox_store._client = None
    outbox_store._local_path = tmp_path / "test_outbox.json"
    outbox_store._events = []

    notification_store._client = None
    notification_store._local_path = tmp_path / "test_notifications.json"
    notification_store.reset_local_state()
    notify_rate_limiter.reset()
    if not settings.n8n_service_token:
        settings.n8n_service_token = "test-n8n-service-token"

    report_rate_limiter.reset()
    auth_rate_limiter.reset()
    automation_rate_limiter.reset()
    persistence_health.reset()
    reset_weather_cache()

    if not settings.supabase_jwt_secret:
        settings.supabase_jwt_secret = "test-supabase-jwt-secret-min-32-chars"
    import time as _t
    import jwt as pyjwt
    default_citizen_jwt = pyjwt.encode(
        {"sub": "test-citizen-user", "aud": "authenticated", "exp": int(_t.time()) + 3600},
        settings.supabase_jwt_secret,
        algorithm="HS256",
    )

    with TestClient(app) as client:
        client.headers["Authorization"] = f"Bearer {default_citizen_jwt}"
        yield client

    settings.app_env = orig_app_env
    settings.operator_passcode = orig_passcode
    settings.operator_session_secret = orig_session_secret
    settings.supabase_jwt_secret = orig_jwt_secret

    report_store._client = orig_client
    report_store._local_path = orig_path
    report_store._confirmations_path = orig_conf_path
    report_store._memory_reports = orig_mem
    report_store._confirmations = orig_conf

    sensor_store._client = orig_s_client
    sensor_store._local_path = orig_s_path
    sensor_store._memory_sensors = orig_s_mem

    incident_store._client = orig_i_client
    incident_store._local_path = orig_i_path
    incident_store._incidents = orig_i_mem

    audit_store._client = orig_a_client
    audit_store._local_path = orig_a_path
    audit_store._entries = orig_a_mem

    memory_store._client = orig_m_client
    memory_store._local_path = orig_m_path
    memory_store._snapshots = orig_m_snaps
    memory_store._archive = orig_m_arch
    memory_store._outcomes = orig_m_out

    weather_snapshot_store._client = orig_w_client
    weather_snapshot_store._local_path = orig_w_path

    outbox_store._client = orig_o_client
    outbox_store._local_path = orig_o_path
    outbox_store._events = orig_o_events
    settings.n8n_service_token = orig_n8n_tok

    notification_store._client = orig_n_client
    notification_store._local_path = orig_n_path
    notification_store._load_local()

    report_rate_limiter.reset()
    auth_rate_limiter.reset()
    automation_rate_limiter.reset()
    persistence_health.reset()
    reset_weather_cache()
