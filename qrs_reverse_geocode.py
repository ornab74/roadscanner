"""Shared resource controls for reverse-geocoding provider work."""

from __future__ import annotations

import ipaddress
import json
import secrets
import sqlite3
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping


MAX_CACHE_PAYLOAD_BYTES = 128 * 1024


@dataclass(frozen=True)
class ReverseGeocodeAdmissionPolicy:
    user_limit: int
    ip_limit: int
    global_limit: int
    window_seconds: int

    def __post_init__(self) -> None:
        if min(
            self.user_limit,
            self.ip_limit,
            self.global_limit,
            self.window_seconds,
        ) < 1:
            raise ValueError("reverse-geocode admission values must be positive")


@dataclass(frozen=True)
class ReverseGeocodeAdmission:
    allowed: bool
    blocked_scope: str | None = None


def initialize_reverse_geocode_storage(db: sqlite3.Connection) -> None:
    """Create the shared tables used by every application worker."""
    db.execute(
        """
        CREATE TABLE IF NOT EXISTS reverse_geocode_rate_limits (
            scope TEXT NOT NULL,
            bucket TEXT NOT NULL,
            window_started INTEGER NOT NULL,
            request_count INTEGER NOT NULL,
            PRIMARY KEY (scope, bucket)
        )
        """
    )
    db.execute(
        """
        CREATE TABLE IF NOT EXISTS reverse_geocode_cache (
            cache_key TEXT PRIMARY KEY,
            payload TEXT NOT NULL,
            expires_at INTEGER NOT NULL,
            last_access INTEGER NOT NULL
        )
        """
    )
    db.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_reverse_geocode_cache_eviction
        ON reverse_geocode_cache(expires_at, last_access)
        """
    )
    db.execute(
        """
        CREATE TABLE IF NOT EXISTS reverse_geocode_provider_leases (
            lease_token TEXT PRIMARY KEY,
            provider TEXT NOT NULL,
            expires_at INTEGER NOT NULL
        )
        """
    )
    db.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_reverse_geocode_provider_leases
        ON reverse_geocode_provider_leases(provider, expires_at)
        """
    )
    db.execute(
        """
        CREATE TABLE IF NOT EXISTS reverse_geocode_provider_state (
            provider TEXT PRIMARY KEY,
            failure_count INTEGER NOT NULL DEFAULT 0,
            opened_until INTEGER NOT NULL DEFAULT 0
        )
        """
    )


def normalize_client_ip(value: str | None) -> str:
    """Return one stable bucket for equivalent IP address spellings."""
    try:
        address = ipaddress.ip_address(str(value or "").strip())
    except ValueError:
        return "unknown"
    if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped:
        address = address.ipv4_mapped
    return address.compressed


def reserve_reverse_geocode_request(
    db_path: str | Path,
    *,
    user_id: int,
    client_ip: str | None,
    policy: ReverseGeocodeAdmissionPolicy,
    now: int | None = None,
) -> ReverseGeocodeAdmission:
    """Atomically reserve user, IP, and global capacity for one request."""
    current = int(time.time() if now is None else now)
    window = current - (current % policy.window_seconds)
    buckets = (
        ("user", str(int(user_id)), policy.user_limit),
        ("ip", normalize_client_ip(client_ip), policy.ip_limit),
        ("global", "all", policy.global_limit),
    )

    with sqlite3.connect(db_path, timeout=5.0) as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            "DELETE FROM reverse_geocode_rate_limits WHERE window_started < ?",
            (window - policy.window_seconds,),
        )
        pending: list[tuple[str, str, int]] = []
        for scope, bucket, limit in buckets:
            row = db.execute(
                """
                SELECT window_started, request_count
                FROM reverse_geocode_rate_limits
                WHERE scope = ? AND bucket = ?
                """,
                (scope, bucket),
            ).fetchone()
            count = int(row[1]) if row and int(row[0]) == window else 0
            if count >= limit:
                db.commit()
                return ReverseGeocodeAdmission(False, scope)
            pending.append((scope, bucket, count + 1))

        for scope, bucket, count in pending:
            db.execute(
                """
                INSERT INTO reverse_geocode_rate_limits
                    (scope, bucket, window_started, request_count)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(scope, bucket) DO UPDATE SET
                    window_started = excluded.window_started,
                    request_count = excluded.request_count
                """,
                (scope, bucket, window, count),
            )
        db.commit()
    return ReverseGeocodeAdmission(True)


def get_cached_reverse_geocode(
    db_path: str | Path,
    cache_key: str,
    *,
    now: int | None = None,
) -> dict[str, Any] | None:
    current = int(time.time() if now is None else now)
    with sqlite3.connect(db_path, timeout=5.0) as db:
        row = db.execute(
            "SELECT payload, expires_at FROM reverse_geocode_cache WHERE cache_key = ?",
            (cache_key,),
        ).fetchone()
        if not row:
            return None
        if int(row[1]) <= current:
            db.execute(
                "DELETE FROM reverse_geocode_cache WHERE cache_key = ?", (cache_key,)
            )
            db.commit()
            return None
        try:
            payload = json.loads(str(row[0]))
        except (TypeError, ValueError):
            payload = None
        if not isinstance(payload, dict):
            db.execute(
                "DELETE FROM reverse_geocode_cache WHERE cache_key = ?", (cache_key,)
            )
            db.commit()
            return None
        db.execute(
            "UPDATE reverse_geocode_cache SET last_access = ? WHERE cache_key = ?",
            (current, cache_key),
        )
        db.commit()
        return payload


def put_cached_reverse_geocode(
    db_path: str | Path,
    cache_key: str,
    payload: Mapping[str, Any],
    *,
    ttl_seconds: int,
    max_entries: int,
    now: int | None = None,
) -> bool:
    """Store one bounded payload and evict least-recently-used shared entries."""
    if ttl_seconds < 1 or max_entries < 1:
        raise ValueError("reverse-geocode cache bounds must be positive")
    encoded = json.dumps(dict(payload), ensure_ascii=False, separators=(",", ":"))
    if len(encoded.encode("utf-8")) > MAX_CACHE_PAYLOAD_BYTES:
        return False
    current = int(time.time() if now is None else now)
    with sqlite3.connect(db_path, timeout=5.0) as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("DELETE FROM reverse_geocode_cache WHERE expires_at <= ?", (current,))
        db.execute(
            """
            INSERT INTO reverse_geocode_cache
                (cache_key, payload, expires_at, last_access)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(cache_key) DO UPDATE SET
                payload = excluded.payload,
                expires_at = excluded.expires_at,
                last_access = excluded.last_access
            """,
            (cache_key, encoded, current + ttl_seconds, current),
        )
        count = int(db.execute("SELECT COUNT(*) FROM reverse_geocode_cache").fetchone()[0])
        excess = count - max_entries
        if excess > 0:
            db.execute(
                """
                DELETE FROM reverse_geocode_cache
                WHERE cache_key IN (
                    SELECT cache_key FROM reverse_geocode_cache
                    ORDER BY last_access ASC, cache_key ASC
                    LIMIT ?
                )
                """,
                (excess,),
            )
        db.commit()
    return True


def acquire_reverse_geocode_provider(
    db_path: str | Path,
    provider: str,
    *,
    max_concurrency: int,
    lease_seconds: int,
    now: int | None = None,
) -> str | None:
    """Acquire cross-worker capacity unless the provider circuit is open."""
    if max_concurrency < 1 or lease_seconds < 1:
        raise ValueError("reverse-geocode provider bounds must be positive")
    current = int(time.time() if now is None else now)
    token = secrets.token_urlsafe(24)
    with sqlite3.connect(db_path, timeout=5.0) as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            "DELETE FROM reverse_geocode_provider_leases WHERE expires_at <= ?",
            (current,),
        )
        state = db.execute(
            "SELECT opened_until FROM reverse_geocode_provider_state WHERE provider = ?",
            (provider,),
        ).fetchone()
        if state and int(state[0]) > current:
            db.commit()
            return None
        active = int(
            db.execute(
                """
                SELECT COUNT(*) FROM reverse_geocode_provider_leases
                WHERE provider = ? AND expires_at > ?
                """,
                (provider, current),
            ).fetchone()[0]
        )
        if active >= max_concurrency:
            db.commit()
            return None
        db.execute(
            """
            INSERT INTO reverse_geocode_provider_leases
                (lease_token, provider, expires_at)
            VALUES (?, ?, ?)
            """,
            (token, provider, current + lease_seconds),
        )
        db.commit()
    return token


def release_reverse_geocode_provider(
    db_path: str | Path, lease_token: str
) -> None:
    with sqlite3.connect(db_path, timeout=5.0) as db:
        db.execute(
            "DELETE FROM reverse_geocode_provider_leases WHERE lease_token = ?",
            (lease_token,),
        )
        db.commit()


def record_reverse_geocode_provider_result(
    db_path: str | Path,
    provider: str,
    *,
    succeeded: bool,
    failure_threshold: int,
    circuit_open_seconds: int,
    now: int | None = None,
) -> None:
    """Update shared circuit-breaker state after a provider attempt."""
    if failure_threshold < 1 or circuit_open_seconds < 1:
        raise ValueError("reverse-geocode circuit bounds must be positive")
    current = int(time.time() if now is None else now)
    with sqlite3.connect(db_path, timeout=5.0) as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute(
            "SELECT failure_count FROM reverse_geocode_provider_state WHERE provider = ?",
            (provider,),
        ).fetchone()
        failures = 0 if succeeded else (int(row[0]) if row else 0) + 1
        opened_until = (
            current + circuit_open_seconds
            if not succeeded and failures >= failure_threshold
            else 0
        )
        db.execute(
            """
            INSERT INTO reverse_geocode_provider_state
                (provider, failure_count, opened_until)
            VALUES (?, ?, ?)
            ON CONFLICT(provider) DO UPDATE SET
                failure_count = excluded.failure_count,
                opened_until = excluded.opened_until
            """,
            (provider, failures, opened_until),
        )
        db.commit()
