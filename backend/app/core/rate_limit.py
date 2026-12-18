"""In-memory rate limiting.

The API runs as a single process on Render, so a process-local sliding window
is enough. If it is ever scaled to several instances, each keeps its own
counts - limits stay in force, just per instance.

Limits keyed by account (email or user id) cannot be dodged by changing IP
address; IP-keyed limits are a second, coarser layer.
"""

import math
import threading
import time
from collections import deque

from fastapi import Depends, HTTPException, Request, status

from app.api.deps import get_current_user
from app.models.user import User


class RateLimiter:
    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = {}
        self._lock = threading.Lock()
        self._last_sweep = time.monotonic()
        self.enabled = True

    def hit(self, key: str, limit: int, window_seconds: int, message: str | None = None) -> None:
        """Record one request for `key`; raise 429 if it exceeds `limit` per window."""
        if not self.enabled:
            return
        now = time.monotonic()
        with self._lock:
            self._sweep(now)
            hits = self._hits.setdefault(key, deque())
            cutoff = now - window_seconds
            while hits and hits[0] <= cutoff:
                hits.popleft()
            if len(hits) >= limit:
                retry_after = max(1, math.ceil(hits[0] + window_seconds - now))
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=message or f"Too many requests. Please try again in {_human(retry_after)}.",
                    headers={"Retry-After": str(retry_after)},
                )
            hits.append(now)

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()

    def _sweep(self, now: float) -> None:
        # Drop idle keys every few minutes so memory does not grow without bound.
        if now - self._last_sweep < 300:
            return
        self._last_sweep = now
        stale = [k for k, v in self._hits.items() if not v or v[-1] < now - 3600 * 24]
        for k in stale:
            del self._hits[k]


def _human(seconds: int) -> str:
    if seconds < 60:
        return f"{seconds} seconds"
    minutes = math.ceil(seconds / 60)
    return f"{minutes} minute{'s' if minutes != 1 else ''}"


limiter = RateLimiter()


def client_ip(request: Request) -> str:
    """Best-effort client address behind Render's proxy."""
    for header in ("cf-connecting-ip", "true-client-ip"):
        value = request.headers.get(header)
        if value:
            return value.strip()
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def limit_by_ip(name: str, limit: int, window_seconds: int):
    """Dependency: at most `limit` calls per `window_seconds` per client IP."""

    def dependency(request: Request) -> None:
        limiter.hit(f"{name}:ip:{client_ip(request)}", limit, window_seconds)

    return dependency


def limit_by_user(name: str, limit: int, window_seconds: int, message: str | None = None):
    """Dependency: at most `limit` calls per `window_seconds` per signed-in user."""

    def dependency(user: User = Depends(get_current_user)) -> None:
        limiter.hit(f"{name}:user:{user.id}", limit, window_seconds, message)

    return dependency
