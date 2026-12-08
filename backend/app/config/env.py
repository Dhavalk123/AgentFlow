from dataclasses import dataclass
import os
from pathlib import Path
from dotenv import load_dotenv

# Load .env from the backend root directory when present without overwriting
# variables already set in the environment.
_BACKEND_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(_BACKEND_ROOT / ".env", override=False)

DEFAULT_PORT = 5000
DEFAULT_CORS_ORIGIN = "http://localhost:5173"
DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
DEFAULT_GEMINI_EMBEDDING_MODEL = "gemini-embedding-001"


def _parse_port(raw_port: str | None) -> int:
    if not raw_port:
        return DEFAULT_PORT
    try:
        parsed = int(raw_port.strip())
        return parsed if parsed > 0 else DEFAULT_PORT
    except ValueError:
        return DEFAULT_PORT


@dataclass(frozen=True)
class Settings:
    port: int
    cors_origin: str
    google_generative_ai_api_key: str
    gemini_model: str
    gemini_embedding_model: str
    database_url: str


def get_settings() -> Settings:
    """Reads current environment configuration safely without caching stale env values."""
    return Settings(
        port=_parse_port(os.getenv("PORT")),
        cors_origin=(os.getenv("CORS_ORIGIN") or DEFAULT_CORS_ORIGIN).strip()
        or DEFAULT_CORS_ORIGIN,
        google_generative_ai_api_key=(
            os.getenv("GOOGLE_GENERATIVE_AI_API_KEY") or ""
        ).strip(),
        gemini_model=(os.getenv("GEMINI_MODEL") or "").strip()
        or DEFAULT_GEMINI_MODEL,
        gemini_embedding_model=(
            os.getenv("GEMINI_EMBEDDING_MODEL") or ""
        ).strip()
        or DEFAULT_GEMINI_EMBEDDING_MODEL,
        database_url=(os.getenv("DATABASE_URL") or "").strip(),
    )


settings = get_settings()

