from __future__ import annotations

from dataclasses import dataclass
import hashlib
import hmac
from pathlib import Path
import secrets
import sqlite3
import time
from typing import Optional


REGISTRATION_RATE_WINDOW_SECONDS = 15 * 60
REGISTRATION_IP_ATTEMPT_LIMIT = 5
# One 256 MiB maximum-cost hash leaves headroom inside the 768 MiB deployment.
REGISTRATION_HASH_SLOT_LIMIT = 1
REGISTRATION_ADMISSION_TTL_SECONDS = 5 * 60


@dataclass(frozen=True)
class RegistrationAdmission:
    token: str
    username: str
    invite_id: Optional[int]
    expires_at: int


def _registration_ip_bucket(secret: bytes, client_address: str) -> str:
    digest = hmac.new(
        secret,
        f"registration-rate:ip:{client_address}".encode(
            "utf-8", errors="replace"
        ),
        hashlib.sha256,
    ).hexdigest()
    return f"ip:{digest}"


def reserve_registration_admission(
    db_file: str | Path,
    secret: bytes,
    client_address: str,
    username: str,
    invite_code: Optional[str],
    registration_enabled: bool,
    *,
    now: Optional[int] = None,
) -> tuple[Optional[RegistrationAdmission], str, int]:
    """Atomically apply the registration quota and reserve one hash slot."""
    current_time = int(time.time()) if now is None else int(now)
    window_floor = current_time - REGISTRATION_RATE_WINDOW_SECONDS
    ip_bucket = _registration_ip_bucket(secret, client_address)

    with sqlite3.connect(db_file, timeout=5.0) as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            "DELETE FROM registration_admissions WHERE expires_at <= ?",
            (current_time,),
        )
        db.execute(
            "DELETE FROM registration_rate_limits WHERE updated_at < ?",
            (current_time - 24 * 60 * 60,),
        )

        rate_row = db.execute(
            """
            SELECT request_count, window_started
            FROM registration_rate_limits
            WHERE bucket = ?
            """,
            (ip_bucket,),
        ).fetchone()
        if rate_row and int(rate_row[1]) >= window_floor:
            request_count = int(rate_row[0])
            window_started = int(rate_row[1])
        else:
            request_count = 0
            window_started = current_time

        if request_count >= REGISTRATION_IP_ATTEMPT_LIMIT:
            retry_after = max(
                1,
                window_started + REGISTRATION_RATE_WINDOW_SECONDS - current_time,
            )
            db.commit()
            return None, "ip_rate_limited", retry_after

        db.execute(
            """
            INSERT INTO registration_rate_limits
                (bucket, request_count, window_started, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(bucket) DO UPDATE SET
                request_count = excluded.request_count,
                window_started = excluded.window_started,
                updated_at = excluded.updated_at
            """,
            (ip_bucket, request_count + 1, window_started, current_time),
        )

        if db.execute(
            "SELECT 1 FROM users WHERE username = ?",
            (username,),
        ).fetchone():
            db.commit()
            return None, "ineligible", 0

        invite_id: Optional[int] = None
        if not registration_enabled:
            invite_row = db.execute(
                "SELECT id, is_used FROM invite_codes WHERE code = ?",
                (invite_code,),
            ).fetchone()
            if not invite_row or bool(invite_row[1]):
                db.commit()
                return None, "ineligible", 0
            invite_id = int(invite_row[0])
            if db.execute(
                "SELECT 1 FROM registration_admissions WHERE invite_id = ?",
                (invite_id,),
            ).fetchone():
                db.commit()
                return None, "ineligible", 0

        active_slots = int(
            db.execute("SELECT COUNT(*) FROM registration_admissions").fetchone()[0]
        )
        if active_slots >= REGISTRATION_HASH_SLOT_LIMIT:
            next_expiry = db.execute(
                "SELECT MIN(expires_at) FROM registration_admissions"
            ).fetchone()[0]
            retry_after = max(1, int(next_expiry or current_time + 1) - current_time)
            db.commit()
            return None, "hash_capacity", retry_after

        token = secrets.token_urlsafe(32)
        expires_at = current_time + REGISTRATION_ADMISSION_TTL_SECONDS
        db.execute(
            """
            INSERT INTO registration_admissions
                (token, ip_bucket, username, invite_id, expires_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                token,
                ip_bucket,
                username,
                invite_id,
                expires_at,
                current_time,
            ),
        )
        db.commit()

    return (
        RegistrationAdmission(token, username, invite_id, expires_at),
        "admitted",
        0,
    )


def consume_registration_admission(
    db: sqlite3.Connection,
    admission: RegistrationAdmission,
    username: str,
    *,
    now: Optional[int] = None,
) -> bool:
    """Consume the slot and optional invite inside the account transaction."""
    current_time = int(time.time()) if now is None else int(now)
    row = db.execute(
        """
        SELECT username, invite_id, expires_at
        FROM registration_admissions
        WHERE token = ?
        """,
        (admission.token,),
    ).fetchone()
    if (
        not row
        or not hmac.compare_digest(str(row[0]), username)
        or int(row[2]) <= current_time
        or (None if row[1] is None else int(row[1])) != admission.invite_id
    ):
        return False

    if admission.invite_id is not None:
        updated = db.execute(
            """
            UPDATE invite_codes
            SET is_used = 1
            WHERE id = ? AND is_used = 0
            """,
            (admission.invite_id,),
        )
        if updated.rowcount != 1:
            return False

    deleted = db.execute(
        "DELETE FROM registration_admissions WHERE token = ?",
        (admission.token,),
    )
    return deleted.rowcount == 1


def release_registration_admission(
    db_file: str | Path,
    admission: RegistrationAdmission,
) -> None:
    """Release an unconsumed hash slot after a failed registration."""
    with sqlite3.connect(db_file, timeout=5.0) as db:
        db.execute(
            "DELETE FROM registration_admissions WHERE token = ?",
            (admission.token,),
        )
        db.commit()
