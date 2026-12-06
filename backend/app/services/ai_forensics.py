from __future__ import annotations

import base64
import io
import json
import logging
from typing import Any

import httpx

from app.config import settings

logger = logging.getLogger("floodguard.ai_forensics")

_AI_SIGNATURES = (
    b"midjourney",
    b"dall-e",
    b"dall\xc2\xb7e",
    b"stable diffusion",
    b"comfyui",
    b"adobe firefly",
    b"imagen",
    b"synthid",
    b"c2pa",
    b"ai generated",
    b"openai",
    b"invokeai",
)

_SYNTHETIC_SQUARE_DIMS = {(512, 512), (768, 768), (1024, 1024)}


def _decode_b64(photo_base64: str | None) -> tuple[bytes | None, str]:
    if not photo_base64 or not isinstance(photo_base64, str):
        return None, "image/jpeg"
    raw = photo_base64.strip()
    if not raw:
        return None, "image/jpeg"
    mime = "image/jpeg"
    if "," in raw and raw.startswith("data:"):
        header, raw = raw.split(",", 1)
        if ";" in header:
            mime = header[5:].split(";", 1)[0] or "image/jpeg"
    try:
        return base64.b64decode(raw, validate=False), mime
    except Exception:
        return None, mime


async def _run_gemini_vision_check(
    raw_b64: str,
    mime_type: str,
    claim_context: dict[str, Any],
) -> dict[str, Any] | None:
    api_key = settings.gemini_api_key.strip()
    if not api_key:
        return None

    clean_b64 = raw_b64.split(",", 1)[1] if "," in raw_b64 and raw_b64.startswith("data:") else raw_b64
    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key={api_key}"
    prompt = (
        "Analyze this urban flood report image for authenticity and waterlogging. "
        f"Claimed context: location={claim_context.get('locationName', 'Mumbai')}, "
        f"hazard={claim_context.get('hazardType', 'waterlogging')}. "
        'Return STRICT JSON only: {"isAiGenerated": boolean, "showsRealWaterlogging": boolean, '
        '"estimatedDepthCm": integer_or_null, "reason": string}.'
    )
    body = {
        "contents": [
            {
                "parts": [
                    {"text": prompt},
                    {"inline_data": {"mime_type": mime_type, "data": clean_b64}},
                ]
            }
        ],
        "generationConfig": {"temperature": 0.1, "responseMimeType": "application/json"},
    }
    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            resp = await client.post(url, json=body)
        if resp.status_code != 200:
            return None
        data = resp.json()
        text = (
            data.get("candidates", [{}])[0]
            .get("content", {})
            .get("parts", [{}])[0]
            .get("text", "")
        )
        parsed = json.loads(text)
        return parsed if isinstance(parsed, dict) else None
    except Exception as exc:
        logger.debug("Gemini Vision fallback to Stage A (%s)", type(exc).__name__)
        return None


async def analyze_report_image(
    photo_base64: str | None,
    claim_context: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """2-stage AI-generated image forensics pipeline (deterministic EXIF/C2PA + optional Gemini Vision)."""
    ctx = claim_context or {}
    img_bytes, mime_type = _decode_b64(photo_base64)
    if not img_bytes:
        return {
            "aiVerdict": "NO_PHOTO",
            "syntheticRiskScore": 0,
            "forensicEngine": "LOCAL_EXIF_C2PA_FORENSICS",
            "forensicSignals": [],
        }

    risk = 0
    signals: list[str] = []
    capture_source = str(ctx.get("captureSource") or "none")

    # Stage A.1: Binary / XMP / PNG chunk signature scan + pre-canvas client metadata
    lower_bytes = img_bytes.lower()
    matched_sigs = [sig.decode("utf-8", errors="ignore") for sig in _AI_SIGNATURES if sig in lower_bytes]
    pre_meta = ctx.get("imageMetadata") if isinstance(ctx.get("imageMetadata"), dict) else {}
    pre_markers = pre_meta.get("aiMarkers") if isinstance(pre_meta.get("aiMarkers"), list) else []
    for m in pre_markers:
        s_m = str(m).strip().lower()
        if s_m and s_m not in matched_sigs:
            matched_sigs.append(s_m)

    # Stage A.2: Pillow EXIF + dimension + edge-noise variance
    has_camera_exif = bool(pre_meta.get("hasExif"))
    try:
        from PIL import Image, ImageFilter  # type: ignore

        with Image.open(io.BytesIO(img_bytes)) as img:
            w, h = img.size
            info_blob = " ".join(f"{k}:{v}" for k, v in (img.info or {}).items()).lower().encode("utf-8", errors="ignore")
            for sig in _AI_SIGNATURES:
                if sig in info_blob:
                    s_name = sig.decode("utf-8", errors="ignore")
                    if s_name not in matched_sigs:
                        matched_sigs.append(s_name)

            exif = img.getexif()
            # 271=Make, 272=Model, 36867=DateTimeOriginal, 34853=GPSInfo
            if exif and any(tag in exif for tag in (271, 272, 36867, 34853)):
                has_camera_exif = True

            if (w, h) in _SYNTHETIC_SQUARE_DIMS:
                gray = img.convert("L").resize((128, 128))
                edges = gray.filter(ImageFilter.FIND_EDGES)
                vals = list(edges.getdata())
                mean_e = sum(vals) / max(1, len(vals))
                var_e = sum((v - mean_e) ** 2 for v in vals) / max(1, len(vals))
                if var_e < 420.0:
                    risk += 30
                    signals.append(f"Synthetic square dimensions ({w}x{h}) with low edge-noise variance")
                else:
                    risk += 15
                    signals.append(f"Standard AI square dimensions ({w}x{h})")
    except Exception:
        pass

    if matched_sigs:
        risk = max(risk, 88)
        signals.insert(0, f"AI generator / C2PA signature detected ({', '.join(matched_sigs[:3])})")

    if not has_camera_exif and capture_source == "gallery":
        risk += 25
        signals.append("Camera EXIF metadata stripped or absent")
    elif has_camera_exif:
        signals.append("Camera EXIF hardware tags present")

    forensic_engine = "LOCAL_EXIF_C2PA_FORENSICS"

    # Stage B: Optional Gemini Vision cross-check
    if photo_base64:
        vision = await _run_gemini_vision_check(photo_base64, mime_type, ctx)
        if vision is not None:
            forensic_engine = "HYBRID_FORENSICS_PLUS_VISION_LLM"
            if vision.get("isAiGenerated") is True:
                risk = max(risk, 92)
                signals.insert(0, f"Vision LLM flagged synthetic image: {vision.get('reason') or 'AI artifacts'}")
            elif vision.get("reason"):
                signals.append(f"Vision LLM: {str(vision['reason'])[:120]}")

    risk = min(100, max(0, int(risk)))
    if risk >= 75 or matched_sigs:
        verdict = "SUSPECTED_AI_SYNTHETIC"
    elif not has_camera_exif and capture_source == "gallery":
        verdict = "METADATA_STRIPPED"
    else:
        verdict = "AUTHENTIC_CAMERA"

    return {
        "aiVerdict": verdict,
        "syntheticRiskScore": risk,
        "forensicEngine": forensic_engine,
        "forensicSignals": signals,
    }
