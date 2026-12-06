from __future__ import annotations

import logging
from typing import Any, Literal

import httpx
from fastapi import APIRouter
from pydantic import BaseModel, Field

from app.config import settings
from app.services import weather_tide

logger = logging.getLogger("floodguard.assistant")

router = APIRouter(prefix="/api/assistant", tags=["assistant"])


class ChatHistoryItem(BaseModel):
    role: str
    content: str


class AssistantChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    ward: str | None = None
    lat: float | None = None
    lng: float | None = None
    history: list[ChatHistoryItem] = Field(default_factory=list)


class QuickAction(BaseModel):
    label: str
    tab: Literal["home", "transit", "travel", "weather", "rescue"]


class AssistantChatResponse(BaseModel):
    reply: str
    engine: Literal["n8n_agent", "fastapi_gemini_grounded", "fastapi_live_grounded"]
    sources: list[str]
    quickActions: list[QuickAction]


_MUMBAI_HOSPITALS = [
    "KEM Hospital (Parel)",
    "Sion Hospital (Sion)",
    "Lilavati Hospital (Bandra West)",
    "Hinduja Hospital (Mahim)",
    "Cooper Hospital (Vile Parle)",
    "Rajawadi Hospital (Ghatkopar)",
]


def _default_quick_actions(message: str) -> list[QuickAction]:
    msg = message.lower()
    actions: list[QuickAction] = []
    if any(k in msg for k in ("train", "rail", "western", "central", "harbour", "local", "transit")):
        actions.append(QuickAction(label="Live Rail Status", tab="transit"))
    if any(k in msg for k in ("weather", "rain", "tide", "monsoon", "forecast")):
        actions.append(QuickAction(label="Weather & Tide", tab="weather"))
    if any(k in msg for k in ("route", "travel", "dadar", "andheri", "csmt", "thane", "bandra", "kurla", "crossing")):
        actions.append(QuickAction(label="Safe Route", tab="travel"))
    if any(k in msg for k in ("sos", "rescue", "hospital", "help", "emergency", "1916", "112", "108")):
        actions.append(QuickAction(label="Rescue & SOS", tab="rescue"))
    if not actions:
        actions = [
            QuickAction(label="Live Flood Map", tab="home"),
            QuickAction(label="Live Rail Status", tab="transit"),
            QuickAction(label="Weather & Tide", tab="weather"),
        ]
    return actions[:4]


async def _gather_live_context(req: AssistantChatRequest) -> tuple[dict[str, Any], list[str]]:
    ctx: dict[str, Any] = {}
    sources: list[str] = []

    try:
        telemetry = await weather_tide.get_live_weather_tide()
        ctx["weather"] = {
            "rainfall1hMm": telemetry.rainfall1hMm,
            "temperatureC": telemetry.temperatureC,
            "tideHeightM": telemetry.tideHeightM,
            "tidalLockActive": telemetry.tidalLockActive,
        }
        sources.append("Open-Meteo Live Weather & Tide")
    except Exception:
        pass

    try:
        from app.routers.rail import get_rail_status

        rail_data = await get_rail_status()
        lines = rail_data.get("lines") or []
        ctx["rail"] = [
            {"name": ln.get("name"), "status": ln.get("status"), "delayMinutes": ln.get("delayMinutes")}
            for ln in lines[:4]
        ]
        sources.append("FloodGuard RailCore")
    except Exception:
        pass

    try:
        from app.routers.risk import get_hotspots

        hs_data = await get_hotspots()
        hotspots = hs_data.get("hotspots") or []
        if req.ward:
            ward_hs = [h for h in hotspots if str(h.get("ward", "")).lower() == req.ward.strip().lower()]
            if ward_hs:
                hotspots = ward_hs
        ctx["hotspots"] = [
            {
                "name": h.get("name"),
                "ward": h.get("ward"),
                "estimatedDepthCm": h.get("estimatedDepthCm"),
                "depthSource": h.get("depthSource"),
                "riskScore": h.get("riskScore"),
            }
            for h in hotspots[:4]
        ]
        sources.append("FloodGuard Hydrological Hotspots")
    except Exception:
        pass

    ctx["helplines"] = {"BMC": "1916", "Emergency": "112", "Ambulance": "108"}
    ctx["hospitals"] = _MUMBAI_HOSPITALS[:4]
    return ctx, sources


def _build_deterministic_reply(req: AssistantChatRequest, ctx: dict[str, Any]) -> str:
    parts: list[str] = []
    w = ctx.get("weather")
    if w:
        tide_note = " (tidal lock active)" if w.get("tidalLockActive") else ""
        parts.append(
            f"Live Mumbai weather: {w.get('rainfall1hMm', 0):.1f} mm/hr rainfall, "
            f"{w.get('temperatureC', 0):.1f}°C, tide {w.get('tideHeightM', 0):.2f} m{tide_note}."
        )
    rail = ctx.get("rail")
    if rail:
        rail_str = "; ".join(f"{r.get('name')}: {r.get('status')}" for r in rail)
        parts.append(f"Suburban rail status: {rail_str}.")
    hs = ctx.get("hotspots")
    if hs:
        top = hs[0]
        parts.append(
            f"Top monitored hotspot: {top.get('name')} (Ward {top.get('ward')}, "
            f"est. depth {top.get('estimatedDepthCm', 0)} cm, source: {top.get('depthSource', 'model')})."
        )
    if any(k in req.message.lower() for k in ("sos", "rescue", "hospital", "emergency", "help")):
        parts.append(
            f"For immediate help call BMC 1916, Emergency 112, or Ambulance 108. "
            f"Major hospitals: {', '.join(ctx.get('hospitals', []))}."
        )
    if not parts:
        parts.append(
            "FloodGuard live telemetry is online. Check the Home map for ward risk, Transit for Western/Central/Harbour rail, "
            "or Rescue for emergency helplines (1916 / 112 / 108)."
        )
    return " ".join(parts)


async def _synthesize_with_gemini(req: AssistantChatRequest, ctx: dict[str, Any]) -> str | None:
    api_key = (settings.gemini_api_key or "").strip()
    if not api_key:
        return None
    system_prompt = (
        "You are FloodGuard Mumbai's Citizen AI Assistant. Answer in 3-5 crisp, helpful sentences grounded ONLY in the "
        "provided live JSON context. Never invent flood probabilities, never override official BMC/IMD warnings, and "
        "never claim unverified citizen reports are verified."
    )
    user_prompt = f"User question: {req.message}\nWard: {req.ward or 'Greater Mumbai'}\nLive context: {ctx}"
    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key={api_key}"
    payload = {
        "system_instruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
        "generationConfig": {"temperature": 0.2, "maxOutputTokens": 260},
    }
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(url, json=payload)
            if resp.status_code == 200:
                data = resp.json()
                text = (
                    data.get("candidates", [{}])[0]
                    .get("content", {})
                    .get("parts", [{}])[0]
                    .get("text", "")
                    .strip()
                )
                if text:
                    return text
    except Exception as exc:
        logger.warning("Gemini assistant fallback failed: %s", exc)
    return None


@router.post("/chat", response_model=AssistantChatResponse)
async def assistant_chat(body: AssistantChatRequest) -> AssistantChatResponse:
    webhook_url = (settings.n8n_ai_assistant_webhook_url or "").strip()
    if webhook_url:
        headers: dict[str, str] = {"Content-Type": "application/json"}
        if settings.n8n_service_token.strip():
            headers["X-Automation-Token"] = settings.n8n_service_token.strip()
        if settings.n8n_webhook_secret.strip():
            headers["X-Webhook-Secret"] = settings.n8n_webhook_secret.strip()
        try:
            async with httpx.AsyncClient(timeout=25.0) as client:
                resp = await client.post(webhook_url, json=body.model_dump(), headers=headers)
                if resp.status_code == 200:
                    data = resp.json()
                    if isinstance(data, dict) and str(data.get("reply") or "").strip():
                        raw_actions = data.get("quickActions") or []
                        actions = [
                            QuickAction(**qa)
                            for qa in raw_actions
                            if isinstance(qa, dict) and qa.get("label") and qa.get("tab") in ("home", "transit", "travel", "weather", "rescue")
                        ] or _default_quick_actions(body.message)
                        sources = [str(s) for s in (data.get("sources") or ["FloodGuard n8n AI Agent"])]
                        return AssistantChatResponse(
                            reply=str(data["reply"]).strip(),
                            engine="n8n_agent",
                            sources=sources,
                            quickActions=actions,
                        )
        except Exception as exc:
            logger.warning("n8n AI assistant webhook failed, falling back to live grounded mode: %s", exc)

    ctx, sources = await _gather_live_context(body)
    gemini_reply = await _synthesize_with_gemini(body, ctx)
    if gemini_reply:
        return AssistantChatResponse(
            reply=gemini_reply,
            engine="fastapi_gemini_grounded",
            sources=sources or ["FloodGuard Live Telemetry"],
            quickActions=_default_quick_actions(body.message),
        )

    return AssistantChatResponse(
        reply=_build_deterministic_reply(body, ctx),
        engine="fastapi_live_grounded",
        sources=sources or ["FloodGuard Live Telemetry"],
        quickActions=_default_quick_actions(body.message),
    )
