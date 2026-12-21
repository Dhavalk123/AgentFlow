from dataclasses import dataclass
import os
from pathlib import Path
import secrets
from urllib.parse import parse_qs, urlsplit
from dotenv import load_dotenv

# Load .env from the backend root directory when present without overwriting
# variables already set in the environment.
_BACKEND_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(_BACKEND_ROOT / ".env", override=False)

DEFAULT_PORT = 5000
DEFAULT_CORS_ORIGIN = "http://localhost:5173"
DEFAULT_CORS_ORIGINS = ("http://localhost:5173", "http://127.0.0.1:5173")
DEFAULT_ALLOWED_HOSTS = ("localhost", "127.0.0.1", "testserver")
DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
DEFAULT_GEMINI_EMBEDDING_MODEL = "gemini-embedding-001"
DEFAULT_JWT_ISSUER = "agentflow-api"
DEFAULT_JWT_AUDIENCE = "agentflow-client"
DEFAULT_ACCESS_TOKEN_EXPIRE_MINUTES = 15
DEFAULT_REFRESH_TOKEN_EXPIRE_DAYS = 7
DEFAULT_AUTH_RATE_LIMIT_PER_MINUTE = 15
DEFAULT_AI_RATE_LIMIT_PER_MINUTE = 30
DEFAULT_CONCURRENCY_LIMIT_ENABLED = True
DEFAULT_MAX_CONCURRENT_AI_PER_USER = 3
DEFAULT_MAX_CONCURRENT_AI_GLOBAL = 8
MIN_JWT_SECRET_LENGTH = 32
MIN_PROD_INVITE_CODE_LENGTH = 16
VALID_REGISTRATION_MODES = frozenset({"open", "invite_only", "closed"})
VALID_PRODUCTION_SSL_MODES = frozenset({"require", "verify-ca", "verify-full"})

# Per-process fallback used ONLY in non-production development/test runs when JWT_SECRET is omitted.
_EPHEMERAL_DEV_JWT_SECRET = secrets.token_urlsafe(48)

_INSECURE_SECRET_MARKERS = frozenset(
    {
        "changeme",
        "change_me",
        "replace_with_at_least_32_character_random_secret_for_local_dev",
        "secret",
        "dev-secret",
        "development-secret",
        "jwt-secret",
        "your-secret-key",
    }
)


def _parse_port(raw_port: str | None) -> int:
    if not raw_port:
        return DEFAULT_PORT
    try:
        parsed = int(raw_port.strip())
        return parsed if parsed > 0 else DEFAULT_PORT
    except ValueError:
        return DEFAULT_PORT


def _parse_int(raw: str | None, default: int, *, minimum: int, maximum: int) -> int:
    if not raw:
        return default
    try:
        parsed = int(raw.strip())
        return parsed if minimum <= parsed <= maximum else default
    except ValueError:
        return default


def _parse_bool(raw: str | None, default: bool) -> bool:
    if raw is None or not raw.strip():
        return default
    val = raw.strip().lower()
    if val in {"1", "true", "yes", "on"}:
        return True
    if val in {"0", "false", "no", "off"}:
        return False
    return default


def _parse_csv(raw: str | None, fallback: tuple[str, ...]) -> tuple[str, ...]:
    if not raw or not raw.strip():
        return fallback
    items = tuple(part.strip() for part in raw.split(",") if part.strip())
    return items or fallback


@dataclass(frozen=True)
class Settings:
    app_env: str
    port: int
    cors_origin: str
    cors_origins: tuple[str, ...]
    allowed_hosts: tuple[str, ...]
    trust_proxy_headers: bool
    trusted_proxy_ips: tuple[str, ...]
    expose_docs: bool
    google_generative_ai_api_key: str
    gemini_model: str
    gemini_embedding_model: str
    database_url: str
    jwt_secret: str
    jwt_secret_configured: bool
    jwt_issuer: str
    jwt_audience: str
    access_token_expire_minutes: int
    refresh_token_expire_days: int
    cookie_secure: bool
    cookie_samesite: str
    rate_limit_enabled: bool
    auth_rate_limit_per_minute: int
    ai_rate_limit_per_minute: int
    concurrency_limit_enabled: bool
    max_concurrent_ai_per_user: int
    max_concurrent_ai_global: int
    registration_mode: str = "open"
    registration_invite_code: str = ""
    allow_unrestricted_production_signup: bool = False

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"


def is_secret_strong(secret: str) -> bool:
    stripped = secret.strip()
    if len(stripped) < MIN_JWT_SECRET_LENGTH:
        return False
    if stripped.lower() in _INSECURE_SECRET_MARKERS:
        return False
    if "replace_with" in stripped.lower():
        return False
    return True


def _validate_production_database_url(database_url: str) -> None:
    """Validates production DATABASE_URL presence, PostgreSQL scheme, and TLS without logging secrets."""
    dsn = database_url.strip()
    if not dsn:
        raise RuntimeError(
            "Invalid production configuration: DATABASE_URL must be configured."
        )

    lowered = dsn.lower()
    if (
        "username:password@hostname" in lowered
        or "replace_with" in lowered
        or "your_database" in lowered
    ):
        raise RuntimeError(
            "Invalid production configuration: DATABASE_URL cannot use placeholder values."
        )

    try:
        parsed = urlsplit(dsn)
    except ValueError as exc:
        raise RuntimeError(
            "Invalid production configuration: DATABASE_URL is not a valid PostgreSQL URI."
        ) from exc

    if parsed.scheme.lower() not in {"postgresql", "postgres"} or not parsed.hostname:
        raise RuntimeError(
            "Invalid production configuration: DATABASE_URL must be a valid postgresql:// URI with a host."
        )

    if parsed.hostname.lower() == "hostname":
        raise RuntimeError(
            "Invalid production configuration: DATABASE_URL cannot use placeholder hostname."
        )

    query_params = {k.lower(): v for k, v in parse_qs(parsed.query).items()}
    ssl_modes = [
        mode.strip().lower()
        for mode in query_params.get("sslmode", [])
        if mode.strip()
    ]
    if not any(mode in VALID_PRODUCTION_SSL_MODES for mode in ssl_modes):
        raise RuntimeError(
            "Invalid production configuration: DATABASE_URL must enforce TLS (e.g. ?sslmode=require)."
        )


def validate_security_settings(active_settings: Settings) -> None:
    """Validates strict production configuration; fails closed on insecure settings."""
    if "*" in active_settings.cors_origins:
        raise ValueError(
            "Wildcard '*' is not allowed in CORS_ORIGINS when credentialed auth cookies are enabled."
        )

    if active_settings.cookie_samesite == "none" and not active_settings.cookie_secure:
        raise RuntimeError(
            "Invalid cookie configuration: COOKIE_SECURE must be true when COOKIE_SAMESITE is 'none'."
        )

    if active_settings.registration_mode not in VALID_REGISTRATION_MODES:
        raise RuntimeError(
            f'Invalid REGISTRATION_MODE "{active_settings.registration_mode}". '
            "Allowed values: open, invite_only, closed."
        )

    if active_settings.registration_mode == "invite_only":
        code = active_settings.registration_invite_code.strip()
        if not code:
            raise RuntimeError(
                "Invalid configuration: REGISTRATION_INVITE_CODE is required when REGISTRATION_MODE=invite_only."
            )
        if active_settings.is_production and len(code) < MIN_PROD_INVITE_CODE_LENGTH:
            raise RuntimeError(
                f"Invalid production configuration: REGISTRATION_INVITE_CODE must be at least {MIN_PROD_INVITE_CODE_LENGTH} characters."
            )

    if not active_settings.is_production:
        return

    if (
        active_settings.registration_mode == "open"
        and not active_settings.allow_unrestricted_production_signup
    ):
        raise RuntimeError(
            "Invalid production configuration: unrestricted open signup (REGISTRATION_MODE=open) "
            "is blocked by default when sharing a single Gemini API key. Use 'invite_only' or 'closed', "
            "or explicitly set ALLOW_UNRESTRICTED_PRODUCTION_SIGNUP=true."
        )

    if not active_settings.jwt_secret_configured or not is_secret_strong(
        active_settings.jwt_secret
    ):
        raise RuntimeError(
            "Invalid production configuration: JWT_SECRET must be set to a cryptographically strong secret (>= 32 chars)."
        )

    if not active_settings.cookie_secure:
        raise RuntimeError(
            "Invalid production configuration: COOKIE_SECURE must be true in production."
        )

    for origin in active_settings.cors_origins:
        if origin == "*" or not origin.startswith("https://"):
            raise RuntimeError(
                "Invalid production configuration: CORS_ORIGINS entries must use https:// and cannot include wildcards."
            )

    if "*" in active_settings.allowed_hosts:
        raise RuntimeError(
            "Invalid production configuration: ALLOWED_HOSTS cannot include wildcard '*' in production."
        )

    _validate_production_database_url(active_settings.database_url)


def get_settings() -> Settings:
    """Reads current environment configuration safely without caching stale env values."""
    app_env = (os.getenv("APP_ENV") or "development").strip().lower() or "development"
    is_prod = app_env == "production"

    raw_cors_origin = (os.getenv("CORS_ORIGIN") or "").strip()
    if raw_cors_origin:
        if not is_prod and raw_cors_origin.startswith("http://localhost:"):
            suffix = raw_cors_origin.removeprefix("http://localhost:")
            fallback_origins = (raw_cors_origin, f"http://127.0.0.1:{suffix}")
        elif not is_prod and raw_cors_origin.startswith("http://127.0.0.1:"):
            suffix = raw_cors_origin.removeprefix("http://127.0.0.1:")
            fallback_origins = (raw_cors_origin, f"http://localhost:{suffix}")
        else:
            fallback_origins = (raw_cors_origin,)
    else:
        fallback_origins = DEFAULT_CORS_ORIGINS
    cors_origins = _parse_csv(os.getenv("CORS_ORIGINS"), fallback_origins)
    cors_origin = raw_cors_origin or cors_origins[0] or DEFAULT_CORS_ORIGIN

    raw_jwt_secret = (os.getenv("JWT_SECRET") or "").strip()
    jwt_secret_configured = bool(raw_jwt_secret)
    effective_jwt_secret = (
        raw_jwt_secret if jwt_secret_configured else ("" if is_prod else _EPHEMERAL_DEV_JWT_SECRET)
    )

    samesite_raw = (os.getenv("COOKIE_SAMESITE") or "lax").strip().lower()
    cookie_samesite = samesite_raw if samesite_raw in {"lax", "strict", "none"} else "lax"

    raw_reg_mode = (os.getenv("REGISTRATION_MODE") or "").strip().lower()
    registration_mode = raw_reg_mode if raw_reg_mode else ("closed" if is_prod else "open")
    registration_invite_code = (os.getenv("REGISTRATION_INVITE_CODE") or "").strip()
    allow_unrestricted_production_signup = _parse_bool(
        os.getenv("ALLOW_UNRESTRICTED_PRODUCTION_SIGNUP"),
        False,
    )

    return Settings(
        app_env=app_env,
        port=_parse_port(os.getenv("PORT")),
        cors_origin=cors_origin,
        cors_origins=cors_origins,
        allowed_hosts=_parse_csv(os.getenv("ALLOWED_HOSTS"), DEFAULT_ALLOWED_HOSTS),
        trust_proxy_headers=_parse_bool(os.getenv("TRUST_PROXY_HEADERS"), False),
        trusted_proxy_ips=_parse_csv(os.getenv("TRUSTED_PROXY_IPS"), ()),
        expose_docs=_parse_bool(os.getenv("EXPOSE_DOCS"), not is_prod),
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
        jwt_secret=effective_jwt_secret,
        jwt_secret_configured=jwt_secret_configured,
        jwt_issuer=(os.getenv("JWT_ISSUER") or "").strip() or DEFAULT_JWT_ISSUER,
        jwt_audience=(os.getenv("JWT_AUDIENCE") or "").strip() or DEFAULT_JWT_AUDIENCE,
        access_token_expire_minutes=_parse_int(
            os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES"),
            DEFAULT_ACCESS_TOKEN_EXPIRE_MINUTES,
            minimum=1,
            maximum=60,
        ),
        refresh_token_expire_days=_parse_int(
            os.getenv("REFRESH_TOKEN_EXPIRE_DAYS"),
            DEFAULT_REFRESH_TOKEN_EXPIRE_DAYS,
            minimum=1,
            maximum=90,
        ),
        cookie_secure=_parse_bool(os.getenv("COOKIE_SECURE"), is_prod),
        cookie_samesite=cookie_samesite,
        rate_limit_enabled=_parse_bool(os.getenv("RATE_LIMIT_ENABLED"), True),
        auth_rate_limit_per_minute=_parse_int(
            os.getenv("AUTH_RATE_LIMIT_PER_MINUTE"),
            DEFAULT_AUTH_RATE_LIMIT_PER_MINUTE,
            minimum=1,
            maximum=1_000,
        ),
        ai_rate_limit_per_minute=_parse_int(
            os.getenv("AI_RATE_LIMIT_PER_MINUTE"),
            DEFAULT_AI_RATE_LIMIT_PER_MINUTE,
            minimum=1,
            maximum=1_000,
        ),
        concurrency_limit_enabled=_parse_bool(
            os.getenv("CONCURRENCY_LIMIT_ENABLED"),
            DEFAULT_CONCURRENCY_LIMIT_ENABLED,
        ),
        max_concurrent_ai_per_user=_parse_int(
            os.getenv("MAX_CONCURRENT_AI_PER_USER"),
            DEFAULT_MAX_CONCURRENT_AI_PER_USER,
            minimum=1,
            maximum=100,
        ),
        max_concurrent_ai_global=_parse_int(
            os.getenv("MAX_CONCURRENT_AI_GLOBAL"),
            DEFAULT_MAX_CONCURRENT_AI_GLOBAL,
            minimum=1,
            maximum=500,
        ),
        registration_mode=registration_mode,
        registration_invite_code=registration_invite_code,
        allow_unrestricted_production_signup=allow_unrestricted_production_signup,
    )


settings = get_settings()
