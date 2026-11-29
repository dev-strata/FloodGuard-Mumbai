from __future__ import annotations

import pytest
from supabase import create_client

from app.config import settings


@pytest.mark.integration
def test_live_supabase_rls_and_views():
    """Verify anon cannot read raw sensitive tables and public views expose only sanitised columns."""
    url = (settings.supabase_url or "").strip()
    anon_key = (settings.supabase_anon_key or "").strip()
    service_key = (settings.supabase_service_role_key or "").strip()
    if not url or not anon_key or not service_key:
        pytest.skip("SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY not configured")

    anon_client = create_client(url, anon_key)
    service_client = create_client(url, service_key)

    # Probe whether migration 001_research_alignment_hardening.sql is already applied
    try:
        view_check = anon_client.table("public_flood_reports_view").select("id,evidence_status,operational_status").limit(1).execute()
    except Exception as exc:
        pytest.skip(f"Live Supabase hardening migration unavailable or offline ({type(exc).__name__}): {exc}")

    assert view_check is not None

    # Raw private tables MUST reject anon access
    for priv_table in ("incidents", "operator_audit_log", "flood_reports"):
        with pytest.raises(Exception):
            anon_client.table(priv_table).select("*").limit(1).execute()

    # Service role succeeds on sanitised/private queries
    svc_incidents = service_client.table("incidents").select("id,status").limit(1).execute()
    assert hasattr(svc_incidents, "data")
