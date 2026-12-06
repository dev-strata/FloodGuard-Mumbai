from __future__ import annotations

import json
import logging
from contextlib import asynccontextmanager
from pathlib import Path

import networkx as nx
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from app.config import settings
from app.routers import automation, emergency, incidents, memory, notifications, rail, reports, rescue, risk, routing, sensors, traffic, weather
from app.services.audit import audit_store
from app.services.incidents import incident_store
from app.services.memory import memory_store
from app.services.security import is_operator_auth_configured, normalize_cors_origins
from app.services.sensors import sensor_store
from app.services.storage_utils import is_production_env, persistence_health
from app.services.supabase_db import report_store
from app.routers import assistant

logger = logging.getLogger("floodguard.app")


def _load_geojson_properties(path: Path) -> list[dict]:
    if not path.exists():
        return []
    fc = json.loads(path.read_text(encoding="utf-8"))
    return [feat["properties"] for feat in fc.get("features", [])]


@asynccontextmanager
async def lifespan(app: FastAPI):
    data_dir = Path(settings.data_dir)
    graph_path = data_dir / "mumbai_roads.graphml"
    hotspots_path = data_dir / "mumbai_hotspots.geojson"
    hospitals_path = data_dir / "mumbai_hospitals.geojson"

    if not graph_path.exists():
        raise RuntimeError(
            f"Missing {graph_path}. Run 'python scripts/build_mumbai_graph.py' first."
        )

    if is_production_env() and not is_operator_auth_configured():
        logger.warning(
            "Operator auth is DISABLED (fail-closed): set OPERATOR_PASSCODE and OPERATOR_SESSION_SECRET in backend/.env."
        )

    if is_production_env() and not (settings.supabase_url.strip() and settings.supabase_service_role_key.strip()):
        logger.error(
            "Privileged Supabase database client DISABLED in production: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY."
        )

    app.state.road_graph = nx.read_graphml(graph_path)
    app.state.hotspots = _load_geojson_properties(hotspots_path)
    app.state.hospitals = _load_geojson_properties(hospitals_path)
    yield


app = FastAPI(
    title="FloodGuard Mumbai API (PS-03)",
    description="Research-Aligned Urban Waterlogging Risk Screening, Hazard-Aware Routing & Incident Triage Engine",
    version="2.1.0",
    lifespan=lifespan,
)

VERCEL_PREVIEW_ORIGIN_REGEX = r"^https://flood-guard-mumbai(?:-[a-z0-9-]+)?\.vercel\.app$"
allowed_origins = normalize_cors_origins(settings.cors_allowed_origins)
if "https://flood-guard-mumbai.vercel.app" not in allowed_origins:
    allowed_origins.append("https://flood-guard-mumbai.vercel.app")

app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_origin_regex=VERCEL_PREVIEW_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=[
        "Content-Type",
        "Authorization",
        "X-Operator-Token",
        "X-CSRF-Protection",
        "X-Notify-Client-Token",
        "X-Automation-Token",
        "X-Webhook-Secret",
    ],
)

app.include_router(risk.router)
app.include_router(routing.router)
app.include_router(emergency.router)
app.include_router(reports.router)
app.include_router(sensors.router)
app.include_router(incidents.router)
app.include_router(memory.router)
app.include_router(automation.router)
app.include_router(weather.router)
app.include_router(notifications.router)
app.include_router(traffic.router)
app.include_router(rail.router)
app.include_router(rescue.router)
app.include_router(assistant.router)


@app.get("/health")
async def health():
    supa_configured = bool(
        settings.supabase_url.strip()
        and settings.supabase_service_role_key.strip()
        and report_store._client is not None
        and audit_store._client is not None
        and incident_store._client is not None
        and sensor_store._client is not None
        and memory_store._client is not None
    )
    pers = persistence_health.snapshot(supabase_configured=supa_configured)
    overall_status = "degraded" if pers["degraded"] else "ok"
    return {
        "status": overall_status,
        "degraded": bool(pers["degraded"]),
        "service": "floodguard-mumbai-backend",
        "appEnv": settings.app_env,
        "operatorAuthConfigured": is_operator_auth_configured(),
        "expectedWorkers": settings.expected_workers,
        "nodes": app.state.road_graph.number_of_nodes(),
        "edges": app.state.road_graph.number_of_edges(),
        "graphLoaded": app.state.road_graph.number_of_nodes() > 0,
        "dbReadFailures": pers["dbReadFailures"],
        "dbWriteFailures": pers["dbWriteFailures"],
        "hotspots": len(app.state.hotspots),
        "hospitals": len(app.state.hospitals),
        "persistence": pers,
    }
