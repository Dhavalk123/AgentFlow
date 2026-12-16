from collections.abc import Iterator
from contextlib import contextmanager
import threading
from ..ai_core.errors import RateLimitServiceError
from ..config.env import get_settings


class AIConcurrencyLimiter:
    """Thread-safe in-memory concurrency guard for expensive AI & document endpoints.

    Note: Enforces per-user and global active execution slots within a single
    backend process. Active entries are removed immediately when counts return to zero
    so internal tracking state stays bounded to currently executing users.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._global_active: int = 0
        self._per_user_active: dict[str, int] = {}

    def reset(self) -> None:
        with self._lock:
            self._global_active = 0
            self._per_user_active.clear()

    def snapshot(self) -> dict[str, object]:
        with self._lock:
            return {
                "globalActive": self._global_active,
                "activeUsers": len(self._per_user_active),
                "perUserActive": dict(self._per_user_active),
            }

    def try_acquire(
        self,
        user_id: str,
        *,
        per_user_limit: int,
        global_limit: int,
    ) -> None:
        """Attempts to acquire an execution slot; raises 429 fail-fast if limits are reached."""
        if per_user_limit <= 0:
            raise RateLimitServiceError(
                "Concurrent AI execution is currently disabled for user accounts.",
                429,
                "AI_CONCURRENCY_LIMIT",
                headers={"Retry-After": "2"},
            )
        if global_limit <= 0:
            raise RateLimitServiceError(
                "The AI service is currently at peak concurrent capacity. Please retry shortly.",
                429,
                "SYSTEM_CONCURRENCY_LIMIT",
                headers={"Retry-After": "3"},
            )

        with self._lock:
            current_user_active = self._per_user_active.get(user_id, 0)
            if current_user_active >= per_user_limit:
                raise RateLimitServiceError(
                    f"Too many concurrent AI requests are already running for your account (limit: {per_user_limit}). Please wait for an active request to finish.",
                    429,
                    "AI_CONCURRENCY_LIMIT",
                    headers={"Retry-After": "2"},
                )

            if self._global_active >= global_limit:
                raise RateLimitServiceError(
                    "The AI service is currently busy handling other concurrent requests. Please wait a moment and try again.",
                    429,
                    "SYSTEM_CONCURRENCY_LIMIT",
                    headers={"Retry-After": "3"},
                )

            self._global_active += 1
            self._per_user_active[user_id] = current_user_active + 1

    def release(self, user_id: str) -> None:
        """Releases a previously acquired slot and removes zeroed per-user keys."""
        with self._lock:
            if self._global_active > 0:
                self._global_active -= 1
            current = self._per_user_active.get(user_id, 0)
            if current <= 1:
                self._per_user_active.pop(user_id, None)
            else:
                self._per_user_active[user_id] = current - 1

    @contextmanager
    def guard(
        self,
        user_id: str,
        *,
        per_user_limit: int,
        global_limit: int,
    ) -> Iterator[None]:
        self.try_acquire(
            user_id,
            per_user_limit=per_user_limit,
            global_limit=global_limit,
        )
        try:
            yield
        finally:
            self.release(user_id)


ai_concurrency_limiter = AIConcurrencyLimiter()


def acquire_ai_concurrency_slot(user_id: str) -> bool:
    """Acquires per-user and global AI concurrency slots when enabled. Returns True if acquired."""
    cfg = get_settings()
    if not cfg.concurrency_limit_enabled:
        return False
    ai_concurrency_limiter.try_acquire(
        user_id,
        per_user_limit=cfg.max_concurrent_ai_per_user,
        global_limit=cfg.max_concurrent_ai_global,
    )
    return True
