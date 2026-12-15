from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import re
import secrets
from typing import Any
import uuid
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
import jwt
from jwt import ExpiredSignatureError, InvalidTokenError
from ..ai_core.errors import AuthServiceError
from ..config.env import Settings, get_settings, is_secret_strong

JWT_ALGORITHM = "HS256"
MIN_PASSWORD_LENGTH = 8
MAX_PASSWORD_LENGTH = 128
MAX_NAME_LENGTH = 120
MAX_EMAIL_LENGTH = 254

_EMAIL_RE = re.compile(
    r"^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$"
)
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]")

_PASSWORD_HASHER = PasswordHasher(
    time_cost=3,
    memory_cost=65536,
    parallelism=4,
    hash_len=32,
    salt_len=16,
)

# Precomputed dummy Argon2id hash used to equalize work when login lookup misses.
_DUMMY_PASSWORD_HASH = _PASSWORD_HASHER.hash("AgentFlow-Dummy-Timing-Guard-9421!")


def normalize_name(raw_name: Any) -> str:
    if not isinstance(raw_name, str):
        raise AuthServiceError(
            'Parameter "name" must be a non-empty string.',
            400,
            "INVALID_AUTH_INPUT",
        )
    if _CONTROL_CHARS_RE.search(raw_name):
        raise AuthServiceError(
            'Parameter "name" contains invalid control characters.',
            400,
            "INVALID_AUTH_INPUT",
        )
    trimmed = raw_name.strip()
    if not trimmed or len(trimmed) > MAX_NAME_LENGTH:
        raise AuthServiceError(
            f'Parameter "name" must be between 1 and {MAX_NAME_LENGTH} characters.',
            400,
            "INVALID_AUTH_INPUT",
        )
    return trimmed


def normalize_email(raw_email: Any) -> str:
    if not isinstance(raw_email, str):
        raise AuthServiceError(
            'Parameter "email" must be a valid email address.',
            400,
            "INVALID_AUTH_INPUT",
        )
    if _CONTROL_CHARS_RE.search(raw_email):
        raise AuthServiceError(
            'Parameter "email" contains invalid characters.',
            400,
            "INVALID_AUTH_INPUT",
        )
    normalized = raw_email.strip().lower()
    if (
        not normalized
        or len(normalized) > MAX_EMAIL_LENGTH
        or " " in normalized
        or not _EMAIL_RE.match(normalized)
    ):
        raise AuthServiceError(
            'Parameter "email" must be a valid email address.',
            400,
            "INVALID_AUTH_INPUT",
        )
    return normalized


def validate_new_password(raw_password: Any) -> str:
    if not isinstance(raw_password, str):
        raise AuthServiceError(
            'Parameter "password" must be a string.',
            400,
            "INVALID_AUTH_INPUT",
        )
    if _CONTROL_CHARS_RE.search(raw_password):
        raise AuthServiceError(
            'Parameter "password" contains invalid control characters.',
            400,
            "INVALID_AUTH_INPUT",
        )
    if len(raw_password) < MIN_PASSWORD_LENGTH:
        raise AuthServiceError(
            f"Password must be at least {MIN_PASSWORD_LENGTH} characters long.",
            400,
            "INVALID_AUTH_INPUT",
        )
    if len(raw_password) > MAX_PASSWORD_LENGTH:
        raise AuthServiceError(
            f"Password cannot exceed {MAX_PASSWORD_LENGTH} characters.",
            400,
            "INVALID_AUTH_INPUT",
        )
    if not raw_password.strip():
        raise AuthServiceError(
            "Password cannot consist solely of whitespace.",
            400,
            "INVALID_AUTH_INPUT",
        )
    return raw_password


def hash_password(plain_password: str) -> str:
    return _PASSWORD_HASHER.hash(plain_password)


def verify_password(plain_password: str, password_hash: str) -> bool:
    if not plain_password or not password_hash or len(plain_password) > MAX_PASSWORD_LENGTH:
        try:
            _PASSWORD_HASHER.verify(_DUMMY_PASSWORD_HASH, "invalid-check")
        except Exception:
            pass
        return False
    try:
        return bool(_PASSWORD_HASHER.verify(password_hash, plain_password))
    except (VerifyMismatchError, InvalidHashError):
        return False


def verify_dummy_password() -> None:
    try:
        _PASSWORD_HASHER.verify(_DUMMY_PASSWORD_HASH, "non-matching-candidate")
    except Exception:
        pass


def password_needs_rehash(password_hash: str) -> bool:
    try:
        return bool(_PASSWORD_HASHER.check_needs_rehash(password_hash))
    except Exception:
        return False


def _resolve_signing_secret(active_settings: Settings | None = None) -> str:
    cfg = active_settings or get_settings()
    secret = cfg.jwt_secret.strip()
    if cfg.is_production and (not cfg.jwt_secret_configured or not is_secret_strong(secret)):
        raise AuthServiceError(
            "Server authentication configuration error.",
            500,
            "AUTH_CONFIGURATION_ERROR",
        )
    if not secret:
        raise AuthServiceError(
            "Authentication signing secret is not configured.",
            500,
            "AUTH_CONFIGURATION_ERROR",
        )
    return secret


def create_access_token(
    user_id: str,
    *,
    active_settings: Settings | None = None,
) -> tuple[str, int]:
    """Creates a signed HS256 JWT access token returning (token, expires_in_seconds)."""
    cfg = active_settings or get_settings()
    secret = _resolve_signing_secret(cfg)

    now = datetime.now(timezone.utc)
    ttl_seconds = int(cfg.access_token_expire_minutes) * 60
    exp = now + timedelta(seconds=ttl_seconds)

    claims = {
        "sub": str(uuid.UUID(str(user_id))),
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
        "iss": cfg.jwt_issuer,
        "aud": cfg.jwt_audience,
        "type": "access",
        "jti": str(uuid.uuid4()),
    }
    token = jwt.encode(claims, secret, algorithm=JWT_ALGORITHM)
    return token, ttl_seconds


def decode_access_token(
    token: str,
    *,
    active_settings: Settings | None = None,
) -> dict[str, Any]:
    """Verifies HS256 signature, issuer, audience, expiry, and access token purpose."""
    if not isinstance(token, str) or not token.strip() or len(token) > 4096:
        raise AuthServiceError(
            "Invalid authentication token.",
            401,
            "INVALID_TOKEN",
            headers={"WWW-Authenticate": "Bearer"},
        )

    cfg = active_settings or get_settings()
    secret = _resolve_signing_secret(cfg)

    try:
        payload = jwt.decode(
            token.strip(),
            secret,
            algorithms=[JWT_ALGORITHM],
            issuer=cfg.jwt_issuer,
            audience=cfg.jwt_audience,
            options={
                "require": ["sub", "iat", "exp", "iss", "aud", "type", "jti"],
                "verify_signature": True,
                "verify_exp": True,
                "verify_iat": True,
                "verify_iss": True,
                "verify_aud": True,
            },
        )
    except ExpiredSignatureError as exc:
        raise AuthServiceError(
            "Access token has expired.",
            401,
            "TOKEN_EXPIRED",
            headers={"WWW-Authenticate": 'Bearer error="invalid_token"'},
        ) from exc
    except InvalidTokenError as exc:
        raise AuthServiceError(
            "Invalid authentication token.",
            401,
            "INVALID_TOKEN",
            headers={"WWW-Authenticate": 'Bearer error="invalid_token"'},
        ) from exc

    if payload.get("type") != "access":
        raise AuthServiceError(
            "Invalid token purpose.",
            401,
            "INVALID_TOKEN_PURPOSE",
            headers={"WWW-Authenticate": 'Bearer error="invalid_token"'},
        )

    sub = payload.get("sub")
    try:
        payload["sub"] = str(uuid.UUID(str(sub)))
    except ValueError as exc:
        raise AuthServiceError(
            "Invalid authentication subject claim.",
            401,
            "INVALID_TOKEN",
            headers={"WWW-Authenticate": 'Bearer error="invalid_token"'},
        ) from exc

    return payload


def generate_refresh_token() -> str:
    return secrets.token_urlsafe(48)


def hash_refresh_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_csrf_token() -> str:
    return secrets.token_urlsafe(24)


def verify_csrf_tokens(cookie_token: str | None, header_token: str | None) -> bool:
    if not cookie_token or not header_token:
        return False
    return hmac.compare_digest(cookie_token.strip(), header_token.strip())
