"""In-memory sliding-window rate limiter. Enough for one process, which is how DROP runs."""

from __future__ import annotations

import math
import threading
import time
from collections import defaultdict, deque

from .errors import DropError


class RateLimited(DropError):
    def __init__(self, retry_after: int):
        super().__init__("rate_limited", f"Too many requests. Try again in {retry_after} seconds.", 429)
        self.retry_after = retry_after


class RateLimiter:
    def __init__(self, window: float = 60):
        self._window = window
        self._hits: dict[tuple[str, str], deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def hit(self, client: str, action: str, limit: int, cost: int = 1) -> None:
        now = time.monotonic()
        with self._lock:
            if len(self._hits) > 5000:
                for key in [k for k, v in self._hits.items() if not v or v[-1] < now - self._window]:
                    del self._hits[key]
            hits = self._hits[(client, action)]
            while hits and hits[0] <= now - self._window:
                hits.popleft()
            # A batch larger than the limit is allowed when nothing else is using the window.
            if hits and len(hits) + cost > limit:
                wait = math.ceil(hits[0] - now + self._window)  # in this order, so rounding cannot add a second
                raise RateLimited(max(1, wait))
            hits.extend([now] * cost)
