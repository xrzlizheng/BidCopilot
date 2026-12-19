from redis.asyncio import Redis

from app.config import get_settings

_redis_client: Redis | None = None


def get_redis_client() -> Redis:
    """Return a shared async Redis client backed by a connection pool."""
    global _redis_client
    if _redis_client is None:
        settings = get_settings()
        _redis_client = Redis.from_url(
            settings.REDIS_URL,
            socket_connect_timeout=1,
            socket_timeout=1,
            decode_responses=True,
        )
    return _redis_client


async def close_redis_client() -> None:
    """Close and reset the shared async Redis client on app shutdown."""
    global _redis_client
    if _redis_client is not None:
        client = _redis_client
        _redis_client = None
        await client.aclose()
