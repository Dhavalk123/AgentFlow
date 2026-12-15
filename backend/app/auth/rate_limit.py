from collections import deque
import math
import threading
import time
from fastapi import Depends, Request
from ..ai_core.errors import RateLimitServiceError
from ..config.env import Settings, get_settings

DEFAULT_WINDOW_SECONDS = 60.0
MAX_TRACKED_KEYS = 10_000


class SlidingWindowRateLimiter:
    """Thread-safe, per-process sliding-window rate limiter.

    Note: This in-memory limiter enforces bounds within a single Python backend process
    and is not synchronized across multiple Uvicorn worker processes or hosts.
    """

    def __init__(self, *, max_keys: int = MAX_TRACKED_KEYS) -> None:
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = {}
        self._max_keys = max_keys

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()

    def check_and_record(
        self,
        key: str,
        *,
        limit: int,
        window_seconds: float = DEFAULT_WINDOW_SECONDS,
        now: float | None = None,
    ) -> tuple[bool, int]:
        """Checks quota for key and records hit if allowed. Returns (allowed, retry_after_sec)."""
        if limit <= 0:
            return False, max(1, int(math.ceil(window_seconds)))

        current = time.monotonic() if now is None else now
        cutoff = current - window_seconds

        with self._lock:
            if len(self._buckets) >= self._max_keys and key not in self._buckets:
                stale_keys = [
                    k
                    for k, q in self._buckets.items()
                    if not q or q[-1] <= cutoff
                ]
                for sk in stale_keys:
                    self._buckets.pop(sk, None)
                if len(self._buckets) >= self._max_keys:
                    oldest_key = next(iter(self._buckets))
                    self._buckets.pop(oldest_key, None)

            bucket = self._buckets.pop(key, None)
            if bucket is None:
                bucket = deque()
            self._buckets[key] = bucket

            while bucket and bucket[0] <= cutoff:
                bucket.popleft()

            if len(bucket) >= limit:
                oldest = bucket[0]
                retry_after = max(1, int(math.ceil(oldest + window_seconds - current)))
                return False, retry_after

            bucket.append(current)
            return True, 0


rate_limiter = SlidingWindowRateLimiter()


def extract_client_ip(request: Request, active_settings: Settings | None = None) -> str:
    """Extracts client IP safely without trusting spoofable proxy headers by default."""
    cfg = active_settings or get_settings()
    peer_ip = request.client.host if request.client and request.client.host else "unknown"

    if cfg.trust_proxy_headers and cfg.trusted_proxy_ips and peer_ip in cfg.trusted_proxy_ips:
        forwarded_for = request.headers.get("x-forwarded-for", "")
        if forwarded_for:
            first_hop = forwarded_for.split(",")[0].strip()
            if first_hop:
                return first_hop[:64]

    return peer_ip[:64]


def _enforce_rate_limit(
    bucket_key: str,
    *,
    limit: int,
    message: str,
) -> None:
    allowed, retry_after = rate_limiter.check_and_record(bucket_key, limit=limit)
    if not allowed:
        raise RateLimitServiceError(
            message,
            429,
            "RATE_LIMITED",
            headers={"Retry-After": str(retry_after)},
        )


def make_auth_rate_limit_dependency(action: str):
    """Creates a per-IP sliding-window rate-limit dependency for auth endpoints."""

    async def _limit_auth(request: Request) -> None:
        cfg = get_settings()
        if not cfg.rate_limit_enabled:
            return
        client_ip = extract_client_ip(request, cfg)
        _enforce_rate_limit(
            f"auth:{action}:{client_ip}",
            limit=cfg.auth_rate_limit_per_minute,
            message="Too many authentication attempts. Please wait a moment and try again.",
        )

    return Depends(_limit_auth)


def check_ai_rate_limit_for_user(request: Request, user_id: str) -> None:
    """Enforces per-user AI/execution rate limit cleanly after authentication succeeds."""
    cfg = get_settings()
    if not cfg.rate_limit_enabled:
        return
    _enforce_rate_limit(
        f"ai:{user_id}",
        limit=cfg.ai_rate_limit_per_minute,
        message="Rate limit exceeded for AI requests. Please wait briefly before retrying.",
    )
