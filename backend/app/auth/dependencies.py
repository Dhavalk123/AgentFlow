from collections.abc import AsyncIterator
from typing import Annotated
from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from ..ai_core.errors import AuthServiceError
from ..config.env import get_settings
from .concurrency import acquire_ai_concurrency_slot, ai_concurrency_limiter
from .rate_limit import check_ai_rate_limit_for_user
from .security import decode_access_token, verify_csrf_tokens
from .service import (
    AuthenticatedUser,
    CSRF_COOKIE_NAME,
    CSRF_HEADER_NAME,
    REFRESH_COOKIE_NAME,
    get_active_user_by_id,
)

_bearer_scheme = HTTPBearer(auto_error=False)


async def get_current_user(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer_scheme)],
) -> AuthenticatedUser:
    """Authenticates Bearer JWT access token and loads the active user from PostgreSQL."""
    auth_header = request.headers.get("authorization")
    if credentials is None:
        if auth_header:
            raise AuthServiceError(
                "Authorization header must use Bearer scheme.",
                401,
                "INVALID_TOKEN",
                headers={"WWW-Authenticate": "Bearer"},
            )
        raise AuthServiceError(
            "Authentication required. Please sign in.",
            401,
            "AUTHENTICATION_REQUIRED",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise AuthServiceError(
            "Authorization header must use Bearer scheme.",
            401,
            "INVALID_TOKEN",
            headers={"WWW-Authenticate": "Bearer"},
        )

    payload = decode_access_token(credentials.credentials)
    return await get_active_user_by_id(payload["sub"])


CurrentUser = Annotated[AuthenticatedUser, Depends(get_current_user)]


async def require_ai_rate_limited_user(
    request: Request,
    current_user: CurrentUser,
) -> AsyncIterator[AuthenticatedUser]:
    """Authenticated active user dependency combined with rate limiting and concurrency guard."""
    check_ai_rate_limit_for_user(request, current_user.id)
    acquired = acquire_ai_concurrency_slot(current_user.id)
    try:
        yield current_user
    finally:
        if acquired:
            ai_concurrency_limiter.release(current_user.id)


AIRateLimitedUser = Annotated[AuthenticatedUser, Depends(require_ai_rate_limited_user)]


def verify_cookie_csrf(request: Request, *, require_when_cookie_present: bool = True) -> None:
    """Enforces Origin validation + double-submit CSRF token on cookie-authenticated auth routes."""
    cfg = get_settings()

    origin = request.headers.get("origin")
    if origin and origin.strip() not in cfg.cors_origins:
        raise AuthServiceError(
            "Cross-origin request rejected.",
            403,
            "CSRF_VALIDATION_FAILED",
        )

    has_refresh_cookie = bool(request.cookies.get(REFRESH_COOKIE_NAME))
    if require_when_cookie_present and not has_refresh_cookie:
        return

    cookie_csrf = request.cookies.get(CSRF_COOKIE_NAME)
    header_csrf = request.headers.get(CSRF_HEADER_NAME)
    if not verify_csrf_tokens(cookie_csrf, header_csrf):
        raise AuthServiceError(
            "CSRF validation failed. Please refresh the page and try again.",
            403,
            "CSRF_VALIDATION_FAILED",
        )
