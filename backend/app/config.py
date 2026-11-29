from __future__ import annotations

from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    backend_host: str = "0.0.0.0"
    backend_port: int = 8000
    data_dir: str = str(Path(__file__).resolve().parent.parent / "data")
    cache_ttl_seconds: int = 900  # 15 minutes

    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""

    # Greater Mumbai reference coordinate (Colaba / Sion central coastal gauge)
    mumbai_lat: float = 19.0760
    mumbai_lng: float = 72.8777
    mumbai_coast_lat: float = 18.9600
    mumbai_coast_lng: float = 72.7900
    tidal_lock_threshold_m: float = 4.2


settings = Settings()

VEHICLE_THRESHOLDS: dict[str, dict] = {
    "pedestrian": {"label": "On Foot / Pedestrian", "max_safe_cm": 15.0, "caution_cm": 8.0, "speed_kmh": 4.5},
    "two_wheeler": {"label": "2-Wheeler / Scooter", "max_safe_cm": 15.0, "caution_cm": 10.0, "speed_kmh": 24.0},
    "sedan": {"label": "Hatchback / Sedan", "max_safe_cm": 20.0, "caution_cm": 12.0, "speed_kmh": 28.0},
    "suv": {"label": "SUV / High-Clearance", "max_safe_cm": 38.0, "caution_cm": 22.0, "speed_kmh": 30.0},
    "ambulance": {"label": "Emergency Ambulance", "max_safe_cm": 35.0, "caution_cm": 20.0, "speed_kmh": 38.0},
    "fire_truck": {"label": "Heavy Rescue / BEST", "max_safe_cm": 65.0, "caution_cm": 40.0, "speed_kmh": 26.0},
}
