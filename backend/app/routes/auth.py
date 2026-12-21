from fastapi import APIRouter, Request, Response, status
from fastapi.responses import JSONResponse
from ..ai_core.errors import AuthServiceError
from ..auth.dependencies import CurrentUser, verify_cookie_csrf
from ..auth.rate_limit import extract_client_ip, make_auth_rate_limit_dependency
from ..auth.service import (
    AUTH_COOKIE_PATH,
    CSRF_COOKIE_NAME,
    REFRESH_COOKIE_NAME,
    get_registration_policy,
    login_user,
    logout_user_session,
    refresh_user_session,
    register_user,
)
from ..config.env import get_settings
from ..schemas import (
    AuthLoginRequest,
    AuthLogoutResponse,
    AuthRegisterRequest,
    AuthRegistrationPolicyResponse,
    AuthTokenResponse,
    AuthUserResponse,
    ErrorResponse,
)

router = APIRouter(tags=["Authentication"])


def _set_auth_cookies(
    response: Response,
    *,
    refresh_token: str,
    csrf_token: str,
) -> None:
    cfg = get_settings()
    max_age = cfg.refresh_token_expire_days * 86_400

    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=refresh_token,
        max_age=max_age,
        path=AUTH_COOKIE_PATH,
        httponly=True,
        secure=cfg.cookie_secure,
        samesite=cfg.cookie_samesite,
    )
    response.set_cookie(
        key=CSRF_COOKIE_NAME,
        value=csrf_token,
        max_age=max_age,
        path="/",
        httponly=False,
        secure=cfg.cookie_secure,
        samesite=cfg.cookie_samesite,
    )


def _clear_auth_cookies(response: Response) -> None:
    cfg = get_settings()
    response.delete_cookie(
        key=REFRESH_COOKIE_NAME,
        path=AUTH_COOKIE_PATH,
        secure=cfg.cookie_secure,
        samesite=cfg.cookie_samesite,
        httponly=True,
    )
    response.delete_cookie(
        key=CSRF_COOKIE_NAME,
        path="/",
        secure=cfg.cookie_secure,
        samesite=cfg.cookie_samesite,
        httponly=False,
    )


@router.get(
    "/registration-policy",
    response_model=AuthRegistrationPolicyResponse,
    summary="Get public account registration policy",
    description="Returns whether account registration is open, invite-only, or closed without exposing invite secrets.",
)
async def registration_policy_route() -> AuthRegistrationPolicyResponse:
    return AuthRegistrationPolicyResponse.model_validate(get_registration_policy())


@router.post(
    "/register",
    status_code=status.HTTP_201_CREATED,
    response_model=AuthTokenResponse,
    dependencies=[make_auth_rate_limit_dependency("register")],
    summary="Register a new user account",
    description="Creates a user with Argon2id password hashing and starts an authenticated session.",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid name, email, or password."},
        403: {"model": ErrorResponse, "description": "Registration disabled or invalid invitation code."},
        409: {"model": ErrorResponse, "description": "Email address already registered."},
        429: {"model": ErrorResponse, "description": "Too many registration attempts."},
    },
)
async def register_route(
    request: Request,
    response: Response,
    payload: AuthRegisterRequest,
) -> AuthTokenResponse:
    result = await register_user(
        payload.name,
        payload.email,
        payload.password,
        invite_code=payload.inviteCode,
        user_agent=request.headers.get("user-agent"),
        ip_address=extract_client_ip(request),
    )
    _set_auth_cookies(
        response,
        refresh_token=result.pop("_refreshToken"),
        csrf_token=result.pop("_csrfToken"),
    )
    return AuthTokenResponse.model_validate(result)


@router.post(
    "/login",
    response_model=AuthTokenResponse,
    dependencies=[make_auth_rate_limit_dependency("login")],
    summary="Sign in with email and password",
    description="Verifies credentials and issues a short-lived Bearer JWT plus HttpOnly refresh cookie.",
    responses={
        400: {"model": ErrorResponse, "description": "Invalid request payload."},
        401: {"model": ErrorResponse, "description": "Invalid email or password."},
        403: {"model": ErrorResponse, "description": "Account disabled."},
        429: {"model": ErrorResponse, "description": "Too many login attempts."},
    },
)
async def login_route(
    request: Request,
    response: Response,
    payload: AuthLoginRequest,
) -> AuthTokenResponse:
    result = await login_user(
        payload.email,
        payload.password,
        user_agent=request.headers.get("user-agent"),
        ip_address=extract_client_ip(request),
    )
    _set_auth_cookies(
        response,
        refresh_token=result.pop("_refreshToken"),
        csrf_token=result.pop("_csrfToken"),
    )
    return AuthTokenResponse.model_validate(result)


@router.post(
    "/refresh",
    response_model=AuthTokenResponse,
    dependencies=[make_auth_rate_limit_dependency("refresh")],
    summary="Rotate refresh session and renew access token",
    description="Validates HttpOnly refresh cookie and X-CSRF-Token header to rotate the session.",
    responses={
        401: {"model": ErrorResponse, "description": "Missing, expired, revoked, or replayed refresh session."},
        403: {"model": ErrorResponse, "description": "CSRF validation failed or account disabled."},
        429: {"model": ErrorResponse, "description": "Too many refresh attempts."},
    },
)
async def refresh_route(request: Request, response: Response) -> AuthTokenResponse | JSONResponse:
    verify_cookie_csrf(request, require_when_cookie_present=False)
    try:
        raw_refresh = request.cookies.get(REFRESH_COOKIE_NAME)
        result = await refresh_user_session(
            raw_refresh,
            user_agent=request.headers.get("user-agent"),
            ip_address=extract_client_ip(request),
        )
    except AuthServiceError as exc:
        err_resp = JSONResponse(
            status_code=exc.status_code,
            content={"error": exc.message, "code": exc.code},
            headers=exc.headers,
        )
        _clear_auth_cookies(err_resp)
        return err_resp

    _set_auth_cookies(
        response,
        refresh_token=result.pop("_refreshToken"),
        csrf_token=result.pop("_csrfToken"),
    )
    return AuthTokenResponse.model_validate(result)


@router.post(
    "/logout",
    response_model=AuthLogoutResponse,
    summary="Sign out and revoke current refresh session",
    description="Revokes the active refresh session cookie in PostgreSQL and clears browser auth cookies.",
    responses={
        403: {"model": ErrorResponse, "description": "CSRF validation failed."},
    },
)
async def logout_route(request: Request, response: Response) -> AuthLogoutResponse:
    verify_cookie_csrf(request, require_when_cookie_present=True)
    raw_refresh = request.cookies.get(REFRESH_COOKIE_NAME)
    result = await logout_user_session(raw_refresh)
    _clear_auth_cookies(response)
    return AuthLogoutResponse.model_validate(result)


@router.get(
    "/me",
    response_model=AuthUserResponse,
    summary="Get current authenticated user",
    description="Returns the profile of the active user authenticated by Bearer access token.",
    responses={
        401: {"model": ErrorResponse, "description": "Missing, invalid, or expired access token."},
        403: {"model": ErrorResponse, "description": "Account disabled."},
    },
)
async def current_user_route(current_user: CurrentUser) -> AuthUserResponse:
    return AuthUserResponse.model_validate(current_user.to_public_dict())
