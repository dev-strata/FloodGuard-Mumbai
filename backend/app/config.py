from __future__ import annotations

from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_env: str = "production"  # Explicitly set APP_ENV=development for local-only dev relaxations
    backend_host: str = "0.0.0.0"
    backend_port: int = 8000
    data_dir: str = str(Path(__file__).resolve().parent.parent / "data")
    cache_ttl_seconds: int = 900  # 15 minutes

    # Backend-only Supabase credentials (SUPABASE_SERVICE_ROLE_KEY must NEVER go in web/ or mobile/)
    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""
    supabase_jwt_secret: str = ""

    # Tightened CORS origins (comma-separated, never '*')
    cors_allowed_origins: str = "http://localhost:3000,http://127.0.0.1:3000"

    # Operator authentication (NO hardcoded fallback password; must be set via backend/.env)
    operator_passcode: str = ""
    emergency_passcode: str = ""
    operator_session_secret: str = ""
    operator_session_ttl_seconds: int = 28800  # 8 hours

    # Trusted proxy & rate-limiting configuration
    # Process-local rate limiter assumes single-worker deployment unless backed by Redis
    expected_workers: int = 1
    trusted_proxies: str = "127.0.0.1,::1"
    report_rate_limit_per_min: int = 12
    auth_rate_limit_per_min: int = 10

    # Greater Mumbai bounding box validation
    mumbai_min_lat: float = 18.85
    mumbai_max_lat: float = 19.35
    mumbai_min_lng: float = 72.70
    mumbai_max_lng: float = 73.05

    # Greater Mumbai Open-Meteo model reference points (modelled weather/marine, not station gauges)
    mumbai_lat: float = 19.0760
    mumbai_lng: float = 72.8777
    mumbai_coast_lat: float = 18.9600
    mumbai_coast_lng: float = 72.7900
    tidal_lock_threshold_m: float = 4.2
    # Approximate MSL -> Chart Datum context offset (provisional proxy only; not Colaba gauge truth)
    mumbai_tide_datum_offset_m: float = 2.55

    # Independent weather & marine provider resilience settings
    weather_timeout_seconds: float = 8.0
    marine_timeout_seconds: float = 8.0
    weather_stale_max_minutes: int = 360
    weather_persist_min_interval_seconds: int = 300

    # Optional n8n external automation readiness (never required for core workflows)
    n8n_service_token: str = ""
    n8n_webhook_url: str = ""
    n8n_ai_assistant_webhook_url: str = ""
    n8n_webhook_secret: str = ""
    n8n_rate_limit_per_min: int = 60
    n8n_webhook_replay_window_seconds: int = 300
    outbox_max_attempts: int = 5
    outbox_lease_seconds: int = 60

    # Expo Mobile Push & Notification Centre settings (backend-only)
    expo_push_url: str = "https://exp.host/--/api/v2/push/send"
    expo_receipts_url: str = "https://exp.host/--/api/v2/push/getReceipts"
    expo_access_token: str = ""
    expo_expected_app_id: str = "in.floodguard.mumbai"
    push_max_attempts: int = 5
    push_lease_seconds: int = 120
    notify_rate_limit_per_min: int = 20

    # Configurable hospital & ambulance screening threshold (0-100 risk index)
    ambulance_max_screening_risk: float = 64.0

    # Optional external traffic & suburban rail feeds (empty = deterministic fallback)
    tomtom_api_key: str = ""
    railcore_api_key: str = ""
    gemini_api_key: str = ""


settings = Settings()

VEHICLE_THRESHOLDS: dict[str, dict] = {
    "pedestrian": {
        "label": "On Foot / Pedestrian",
        "max_safe_cm": 15.0,
        "caution_cm": 8.0,
        "max_screening_risk": 38.0,
        "caution_risk": 22.0,
        "speed_kmh": 4.5,
    },
    "two_wheeler": {
        "label": "2-Wheeler / Scooter",
        "max_safe_cm": 15.0,
        "caution_cm": 10.0,
        "max_screening_risk": 42.0,
        "caution_risk": 24.0,
        "speed_kmh": 24.0,
    },
    "sedan": {
        "label": "Hatchback / Sedan",
        "max_safe_cm": 20.0,
        "caution_cm": 12.0,
        "max_screening_risk": 48.0,
        "caution_risk": 28.0,
        "speed_kmh": 28.0,
    },
    "suv": {
        "label": "SUV / High-Clearance",
        "max_safe_cm": 38.0,
        "caution_cm": 22.0,
        "max_screening_risk": 68.0,
        "caution_risk": 40.0,
        "speed_kmh": 30.0,
    },
    "ambulance": {
        "label": "Emergency Ambulance",
        "max_safe_cm": 35.0,
        "caution_cm": 20.0,
        "max_screening_risk": settings.ambulance_max_screening_risk,
        "caution_risk": 38.0,
        "speed_kmh": 38.0,
    },
    "fire_truck": {
        "label": "Heavy Rescue / BEST",
        "max_safe_cm": 65.0,
        "caution_cm": 40.0,
        "max_screening_risk": 84.0,
        "caution_risk": 55.0,
        "speed_kmh": 26.0,
    },
}
