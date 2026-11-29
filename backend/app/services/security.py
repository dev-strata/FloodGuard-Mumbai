from __future__ import annotations

import hmac
import time
from collections import defaultdict, deque

from fastapi import Header, HTTPException, Request, status

from app.config import settings


class SlidingWindowRateLimiter:
    """In-memory per-IP sliding window rate limiter (60s window)."""

    def __init__(self, max_requests_per_min: int) -> None:
        self.max_requests = max(1, max_requests_per_min)
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def reset(self) -> None:
        self._hits.clear()

    def check(self, client_key: str) -> None:
        now = time.monotonic()
        cutoff = now - 60.0
        q = self._hits[client_key]
        while q and q[0] < cutoff:
            q.popleft()
        if len(q) >= self.max_requests:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Rate limit exceeded for hazard reports. Please wait before submitting again.",
            )
        q.append(now)


report_rate_limiter = SlidingWindowRateLimiter(settings.report_rate_limit_per_min)


def rate_limit_reports(request: Request) -> None:
    client_ip = request.client.host if request.client else "unknown"
    report_rate_limiter.check(client_ip)


def _extract_token(authorization: str | None, x_operator_token: str | None) -> str:
    if x_operator_token:
        return x_operator_token.strip()
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return ""


def verify_operator_token(token: str) -> bool:
    expected = settings.operator_passcode.strip()
    if not expected or not token:
        return False
    return hmac.compare_digest(token.encode("utf-8"), expected.encode("utf-8"))


def require_operator(
    authorization: str | None = Header(default=None),
    x_operator_token: str | None = Header(default=None, alias="X-Operator-Token"),
) -> str:
    token = _extract_token(authorization, x_operator_token)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Operator authentication required. Provide X-Operator-Token or Bearer token.",
        )
    if not verify_operator_token(token):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid operator passcode.",
        )
    return "civic_operator"
