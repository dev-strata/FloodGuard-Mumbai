from __future__ import annotations

import json
import logging
from contextlib import asynccontextmanager
from pathlib import Path

import networkx as nx
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.routers import emergency, incidents, memory, reports, risk, routing, sensors
from app.services.security import is_operator_auth_configured
from app.services.storage_utils import persistence_health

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

    if settings.app_env.strip().lower() != "development" and not is_operator_auth_configured():
        logger.warning(
            "Operator auth is DISABLED (fail-closed): set OPERATOR_PASSCODE and OPERATOR_SESSION_SECRET in backend/.env."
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

allowed_origins = [
    origin.strip()
    for origin in settings.cors_allowed_origins.split(",")
    if origin.strip() and origin.strip() != "*"
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-Operator-Token", "X-CSRF-Protection"],
)

app.include_router(risk.router)
app.include_router(routing.router)
app.include_router(emergency.router)
app.include_router(reports.router)
app.include_router(sensors.router)
app.include_router(incidents.router)
app.include_router(memory.router)


@app.get("/health")
async def health():
    supa_configured = bool(
        settings.supabase_url and (settings.supabase_service_role_key or settings.supabase_anon_key)
    )
    pers = persistence_health.snapshot(supabase_configured=supa_configured)
    overall_status = "degraded" if pers["degraded"] else "ok"
    return {
        "status": overall_status,
        "service": "floodguard-mumbai-backend",
        "appEnv": settings.app_env,
        "operatorAuthConfigured": is_operator_auth_configured(),
        "expectedWorkers": settings.expected_workers,
        "nodes": app.state.road_graph.number_of_nodes(),
        "edges": app.state.road_graph.number_of_edges(),
        "hotspots": len(app.state.hotspots),
        "hospitals": len(app.state.hospitals),
        "persistence": pers,
    }
