import asyncio
from contextlib import asynccontextmanager
import logging
from typing import AsyncIterator
import psycopg
from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool, PoolTimeout
from ..ai_core.errors import DatabaseServiceError, ServiceError
from ..config.env import get_settings

logger = logging.getLogger(__name__)

DEFAULT_POOL_MIN_SIZE = 1
DEFAULT_POOL_MAX_SIZE = 5
DEFAULT_POOL_TIMEOUT = 10.0
DEFAULT_POOL_MAX_IDLE = 300.0
DEFAULT_POOL_MAX_LIFETIME = 1800.0
DEFAULT_POOL_RECONNECT_TIMEOUT = 10.0

_pool: AsyncConnectionPool | None = None
_pool_lock: asyncio.Lock | None = None
_pool_dsn: str | None = None


def _get_lock() -> asyncio.Lock:
    global _pool_lock
    if _pool_lock is None:
        _pool_lock = asyncio.Lock()
    return _pool_lock


def require_database_url() -> str:
    """Returns DATABASE_URL or raises DATABASE_NOT_CONFIGURED without exposing secrets."""
    dsn = get_settings().database_url
    if not dsn:
        raise DatabaseServiceError(
            "Database is not configured. Set DATABASE_URL to use knowledge bases.",
            500,
            "DATABASE_NOT_CONFIGURED",
        )
    return dsn


def map_database_error(error: Exception) -> DatabaseServiceError:
    """Maps Psycopg or pool exceptions into safe DatabaseServiceError instances."""
    if isinstance(error, DatabaseServiceError):
        return error

    if isinstance(error, (psycopg.OperationalError, PoolTimeout, TimeoutError)):
        return DatabaseServiceError(
            "Database is temporarily unavailable. Please try again later.",
            503,
            "DATABASE_UNAVAILABLE",
        )

    if isinstance(error, psycopg.Error):
        return DatabaseServiceError(
            "Database operation failed.",
            500,
            "DATABASE_ERROR",
        )

    return DatabaseServiceError(
        "Unexpected database error occurred.",
        500,
        "DATABASE_ERROR",
    )


async def get_db_pool() -> AsyncConnectionPool:
    """Lazily creates and opens a shared AsyncConnectionPool on first use."""
    global _pool, _pool_dsn

    dsn = require_database_url()
    async with _get_lock():
        if _pool is not None and _pool_dsn == dsn:
            return _pool

        if _pool is not None:
            try:
                await _pool.close()
            except Exception:
                pass
            _pool = None
            _pool_dsn = None

        pool = AsyncConnectionPool(
            conninfo=dsn,
            min_size=DEFAULT_POOL_MIN_SIZE,
            max_size=DEFAULT_POOL_MAX_SIZE,
            timeout=DEFAULT_POOL_TIMEOUT,
            max_idle=DEFAULT_POOL_MAX_IDLE,
            max_lifetime=DEFAULT_POOL_MAX_LIFETIME,
            reconnect_timeout=DEFAULT_POOL_RECONNECT_TIMEOUT,
            check=AsyncConnectionPool.check_connection,
            open=False,
            kwargs={"row_factory": dict_row},
        )
        try:
            await pool.open(wait=True, timeout=DEFAULT_POOL_TIMEOUT)
        except Exception as exc:
            try:
                await pool.close()
            except Exception:
                pass
            mapped = map_database_error(exc)
            logger.error("[Database] %s (%s)", mapped.code, mapped.status_code)
            raise mapped from exc

        _pool = pool
        _pool_dsn = dsn
        return _pool


async def close_db_pool() -> None:
    """Closes the global database connection pool if it has been opened."""
    global _pool, _pool_dsn, _pool_lock

    if _pool is not None:
        try:
            await _pool.close()
        except Exception:
            pass
        _pool = None
        _pool_dsn = None
    _pool_lock = None


@asynccontextmanager
async def get_db_connection(
    pool: AsyncConnectionPool | None = None,
) -> AsyncIterator[psycopg.AsyncConnection]:
    """Yields a pooled async PostgreSQL connection and maps driver errors safely."""
    active_pool = pool if pool is not None else await get_db_pool()
    try:
        async with active_pool.connection() as conn:
            yield conn
    except ServiceError:
        raise
    except Exception as exc:
        mapped = map_database_error(exc)
        logger.error("[Database] %s (%s)", mapped.code, mapped.status_code)
        raise mapped from exc
