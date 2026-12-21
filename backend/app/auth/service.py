from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hmac
import logging
from typing import Any
import uuid
import psycopg
from psycopg_pool import AsyncConnectionPool
from ..ai_core.errors import AuthServiceError
from ..config.env import get_settings
from ..db.pool import get_db_connection
from .security import (
    MAX_PASSWORD_LENGTH,
    create_access_token,
    generate_csrf_token,
    generate_refresh_token,
    hash_password,
    hash_refresh_token,
    normalize_email,
    normalize_name,
    password_needs_rehash,
    validate_new_password,
    verify_dummy_password,
    verify_password,
)

logger = logging.getLogger(__name__)

REFRESH_COOKIE_NAME = "agentflow_refresh"
CSRF_COOKIE_NAME = "agentflow_csrf"
CSRF_HEADER_NAME = "X-CSRF-Token"
AUTH_COOKIE_PATH = "/api/auth"
MAX_USER_AGENT_LENGTH = 255


def _to_iso(value: Any) -> str:
    if isinstance(value, datetime):
        utc_dt = (
            value.astimezone(timezone.utc)
            if value.tzinfo
            else value.replace(tzinfo=timezone.utc)
        )
        return utc_dt.isoformat(timespec="milliseconds").replace("+00:00", "Z")
    return str(value)


def _bound_user_agent(user_agent: str | None) -> str | None:
    if not user_agent or not isinstance(user_agent, str):
        return None
    cleaned = user_agent.strip()
    return cleaned[:MAX_USER_AGENT_LENGTH] if cleaned else None


def _bound_ip(ip_address: str | None) -> str | None:
    if not ip_address or not isinstance(ip_address, str):
        return None
    cleaned = ip_address.strip()
    return cleaned[:64] if cleaned else None


@dataclass(frozen=True)
class AuthenticatedUser:
    """Verified application user loaded from PostgreSQL."""

    id: str
    name: str
    email: str
    status: str
    created_at: str
    updated_at: str

    @classmethod
    def from_row(cls, row: dict[str, Any]) -> "AuthenticatedUser":
        return cls(
            id=str(row["id"]),
            name=str(row["name"]),
            email=str(row["email"]),
            status=str(row["status"]),
            created_at=_to_iso(row["created_at"]),
            updated_at=_to_iso(row["updated_at"]),
        )

    def to_public_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "email": self.email,
            "status": self.status,
            "createdAt": self.created_at,
            "updatedAt": self.updated_at,
        }


async def _insert_refresh_session(
    conn: Any,
    *,
    user_id: str,
    family_id: str,
    session_id: str | None = None,
    user_agent: str | None = None,
    ip_address: str | None = None,
) -> tuple[str, str]:
    settings = get_settings()
    raw_refresh = generate_refresh_token()
    token_hash = hash_refresh_token(raw_refresh)
    expires_at = datetime.now(timezone.utc) + timedelta(
        days=settings.refresh_token_expire_days
    )
    resolved_id = session_id or str(uuid.uuid4())
    await conn.execute(
        """
        INSERT INTO refresh_sessions (
            id,
            user_id,
            family_id,
            token_hash,
            user_agent,
            ip_address,
            expires_at
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s);
        """,
        (
            resolved_id,
            user_id,
            family_id,
            token_hash,
            _bound_user_agent(user_agent),
            _bound_ip(ip_address),
            expires_at,
        ),
    )
    return resolved_id, raw_refresh


def get_registration_policy() -> dict[str, Any]:
    """Returns safe public account registration policy without exposing invite secrets."""
    cfg = get_settings()
    mode = cfg.registration_mode if cfg.registration_mode in {"open", "invite_only", "closed"} else "closed"
    return {
        "mode": mode,
        "inviteCodeRequired": mode == "invite_only",
    }


def _enforce_registration_policy(invite_code: Any = None) -> None:
    cfg = get_settings()
    mode = cfg.registration_mode
    if mode == "closed":
        raise AuthServiceError(
            "Public account registration is disabled on this server.",
            403,
            "REGISTRATION_DISABLED",
        )
    if mode == "invite_only":
        expected = cfg.registration_invite_code.strip()
        provided = invite_code.strip() if isinstance(invite_code, str) else ""
        if not expected or not provided or not hmac.compare_digest(
            provided.encode("utf-8"), expected.encode("utf-8")
        ):
            raise AuthServiceError(
                "A valid invitation code is required to register.",
                403,
                "INVALID_INVITE_CODE",
            )
    elif mode != "open":
        raise AuthServiceError(
            "Account registration is currently unavailable.",
            403,
            "REGISTRATION_DISABLED",
        )


async def register_user(
    name: Any,
    email: Any,
    password: Any,
    *,
    invite_code: Any = None,
    user_agent: str | None = None,
    ip_address: str | None = None,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    """Creates a new active user, issues an initial JWT access token, and creates a refresh session."""
    _enforce_registration_policy(invite_code)
    clean_name = normalize_name(name)
    clean_email = normalize_email(email)
    valid_password = validate_new_password(password)
    pw_hash = hash_password(valid_password)
    family_id = str(uuid.uuid4())

    try:
        async with get_db_connection(db_pool) as conn:
            async with conn.transaction():
                row = await (
                    await conn.execute(
                        """
                        INSERT INTO users (name, email, password_hash, status)
                        VALUES (%s, %s, %s, 'active')
                        RETURNING id, name, email, status, created_at, updated_at;
                        """,
                        (clean_name, clean_email, pw_hash),
                    )
                ).fetchone()
                user = AuthenticatedUser.from_row(row)
                _, raw_refresh = await _insert_refresh_session(
                    conn,
                    user_id=user.id,
                    family_id=family_id,
                    user_agent=user_agent,
                    ip_address=ip_address,
                )
    except AuthServiceError:
        raise
    except Exception as exc:
        if isinstance(getattr(exc, "__cause__", None), psycopg.errors.UniqueViolation) or isinstance(
            exc, psycopg.errors.UniqueViolation
        ):
            raise AuthServiceError(
                "An account with this email address already exists.",
                409,
                "EMAIL_ALREADY_EXISTS",
            ) from exc
        raise

    access_token, expires_in = create_access_token(user.id)
    csrf_token = generate_csrf_token()
    return {
        "user": user.to_public_dict(),
        "accessToken": access_token,
        "tokenType": "bearer",
        "expiresIn": expires_in,
        "_refreshToken": raw_refresh,
        "_csrfToken": csrf_token,
    }


async def login_user(
    email: Any,
    password: Any,
    *,
    user_agent: str | None = None,
    ip_address: str | None = None,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    """Authenticates email + password and issues a JWT access token and new refresh session."""
    clean_email = normalize_email(email)
    if not isinstance(password, str) or not password or len(password) > MAX_PASSWORD_LENGTH:
        raise AuthServiceError(
            "Invalid email or password.",
            401,
            "INVALID_CREDENTIALS",
        )

    async with get_db_connection(db_pool) as conn:
        row = await (
            await conn.execute(
                """
                SELECT id, name, email, password_hash, status, created_at, updated_at
                FROM users
                WHERE LOWER(email) = %s
                LIMIT 1;
                """,
                (clean_email,),
            )
        ).fetchone()

        if row is None:
            verify_dummy_password()
            raise AuthServiceError(
                "Invalid email or password.",
                401,
                "INVALID_CREDENTIALS",
            )

        if not verify_password(password, str(row["password_hash"])):
            raise AuthServiceError(
                "Invalid email or password.",
                401,
                "INVALID_CREDENTIALS",
            )

        if row["status"] != "active":
            raise AuthServiceError(
                "Your account is disabled.",
                403,
                "ACCOUNT_DISABLED",
            )

        user = AuthenticatedUser.from_row(row)
        family_id = str(uuid.uuid4())
        async with conn.transaction():
            if password_needs_rehash(str(row["password_hash"])):
                new_hash = hash_password(password)
                await conn.execute(
                    "UPDATE users SET password_hash = %s, updated_at = NOW() WHERE id = %s;",
                    (new_hash, user.id),
                )
            _, raw_refresh = await _insert_refresh_session(
                conn,
                user_id=user.id,
                family_id=family_id,
                user_agent=user_agent,
                ip_address=ip_address,
            )

    access_token, expires_in = create_access_token(user.id)
    csrf_token = generate_csrf_token()
    return {
        "user": user.to_public_dict(),
        "accessToken": access_token,
        "tokenType": "bearer",
        "expiresIn": expires_in,
        "_refreshToken": raw_refresh,
        "_csrfToken": csrf_token,
    }


async def refresh_user_session(
    raw_refresh_token: str | None,
    *,
    user_agent: str | None = None,
    ip_address: str | None = None,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, Any]:
    """Atomically rotates a valid refresh session or revokes the family upon replay."""
    if (
        not isinstance(raw_refresh_token, str)
        or not raw_refresh_token.strip()
        or len(raw_refresh_token) > 512
    ):
        raise AuthServiceError(
            "Missing or invalid refresh session.",
            401,
            "INVALID_REFRESH_TOKEN",
        )

    token_hash = hash_refresh_token(raw_refresh_token.strip())
    rejection_error: AuthServiceError | None = None
    rotated_user: AuthenticatedUser | None = None
    new_raw_refresh: str | None = None

    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            session_row = await (
                await conn.execute(
                    """
                    SELECT
                        rs.id,
                        rs.user_id,
                        rs.family_id,
                        rs.expires_at,
                        rs.revoked_at,
                        u.name,
                        u.email,
                        u.status AS user_status,
                        u.created_at AS user_created_at,
                        u.updated_at AS user_updated_at
                    FROM refresh_sessions rs
                    JOIN users u ON u.id = rs.user_id
                    WHERE rs.token_hash = %s
                    FOR UPDATE OF rs;
                    """,
                    (token_hash,),
                )
            ).fetchone()

            if session_row is None:
                rejection_error = AuthServiceError(
                    "Invalid refresh session.",
                    401,
                    "INVALID_REFRESH_TOKEN",
                )
            else:
                session_id = str(session_row["id"])
                family_id = str(session_row["family_id"])
                user_id = str(session_row["user_id"])
                now = datetime.now(timezone.utc)
                expires_at = session_row["expires_at"]
                if isinstance(expires_at, datetime) and expires_at.tzinfo is None:
                    expires_at = expires_at.replace(tzinfo=timezone.utc)

                if session_row["revoked_at"] is not None:
                    # Refresh replay detected: revoke all sessions in this token family and commit.
                    await conn.execute(
                        """
                        UPDATE refresh_sessions
                        SET revoked_at = NOW()
                        WHERE family_id = %s AND revoked_at IS NULL;
                        """,
                        (family_id,),
                    )
                    logger.warning(
                        "[Auth] Refresh token reuse detected for user %s family %s.",
                        user_id,
                        family_id,
                    )
                    rejection_error = AuthServiceError(
                        "Session expired due to token reuse detection. Please sign in again.",
                        401,
                        "REFRESH_TOKEN_REUSE_DETECTED",
                    )
                elif isinstance(expires_at, datetime) and expires_at <= now:
                    await conn.execute(
                        "UPDATE refresh_sessions SET revoked_at = NOW() WHERE id = %s AND revoked_at IS NULL;",
                        (session_id,),
                    )
                    rejection_error = AuthServiceError(
                        "Refresh session has expired. Please sign in again.",
                        401,
                        "REFRESH_TOKEN_EXPIRED",
                    )
                elif session_row["user_status"] != "active":
                    await conn.execute(
                        """
                        UPDATE refresh_sessions
                        SET revoked_at = NOW()
                        WHERE family_id = %s AND revoked_at IS NULL;
                        """,
                        (family_id,),
                    )
                    rejection_error = AuthServiceError(
                        "Your account is disabled.",
                        403,
                        "ACCOUNT_DISABLED",
                    )
                else:
                    next_session_id = str(uuid.uuid4())
                    _, new_raw_refresh = await _insert_refresh_session(
                        conn,
                        user_id=user_id,
                        family_id=family_id,
                        session_id=next_session_id,
                        user_agent=user_agent,
                        ip_address=ip_address,
                    )
                    revoked_prev = await (
                        await conn.execute(
                            """
                            UPDATE refresh_sessions
                            SET revoked_at = NOW(),
                                replaced_by_session_id = %s
                            WHERE id = %s AND revoked_at IS NULL
                            RETURNING id;
                            """,
                            (next_session_id, session_id),
                        )
                    ).fetchone()
                    if revoked_prev is None:
                        rejection_error = AuthServiceError(
                            "Invalid refresh session.",
                            401,
                            "INVALID_REFRESH_TOKEN",
                        )
                    else:
                        rotated_user = AuthenticatedUser(
                            id=user_id,
                            name=str(session_row["name"]),
                            email=str(session_row["email"]),
                            status=str(session_row["user_status"]),
                            created_at=_to_iso(session_row["user_created_at"]),
                            updated_at=_to_iso(session_row["user_updated_at"]),
                        )

    if rejection_error is not None:
        raise rejection_error

    assert rotated_user is not None and new_raw_refresh is not None
    access_token, expires_in = create_access_token(rotated_user.id)
    csrf_token = generate_csrf_token()
    return {
        "user": rotated_user.to_public_dict(),
        "accessToken": access_token,
        "tokenType": "bearer",
        "expiresIn": expires_in,
        "_refreshToken": new_raw_refresh,
        "_csrfToken": csrf_token,
    }


async def logout_user_session(
    raw_refresh_token: str | None,
    *,
    db_pool: AsyncConnectionPool | None = None,
) -> dict[str, bool]:
    """Revokes the current refresh session cleanly if a valid refresh cookie is present."""
    if not isinstance(raw_refresh_token, str) or not raw_refresh_token.strip():
        return {"loggedOut": True}

    token_hash = hash_refresh_token(raw_refresh_token.strip())
    async with get_db_connection(db_pool) as conn:
        async with conn.transaction():
            await conn.execute(
                """
                UPDATE refresh_sessions
                SET revoked_at = NOW()
                WHERE token_hash = %s AND revoked_at IS NULL;
                """,
                (token_hash,),
            )

    return {"loggedOut": True}


async def get_active_user_by_id(
    user_id: str,
    *,
    db_pool: AsyncConnectionPool | None = None,
) -> AuthenticatedUser:
    """Loads an authenticated user by UUID and enforces active account status."""
    try:
        user_uuid = str(uuid.UUID(str(user_id)))
    except ValueError as exc:
        raise AuthServiceError(
            "Invalid authentication subject.",
            401,
            "INVALID_TOKEN",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    async with get_db_connection(db_pool) as conn:
        row = await (
            await conn.execute(
                """
                SELECT id, name, email, status, created_at, updated_at
                FROM users
                WHERE id = %s
                LIMIT 1;
                """,
                (user_uuid,),
            )
        ).fetchone()

    if row is None:
        raise AuthServiceError(
            "Authentication credentials are invalid.",
            401,
            "INVALID_TOKEN",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if row["status"] != "active":
        raise AuthServiceError(
            "Your account is disabled.",
            403,
            "ACCOUNT_DISABLED",
        )

    return AuthenticatedUser.from_row(row)
