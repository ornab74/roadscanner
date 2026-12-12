from __future__ import annotations

import sqlite3
import tempfile
import unittest
from pathlib import Path

from qrs_registration import (
    REGISTRATION_IP_ATTEMPT_LIMIT,
    consume_registration_admission,
    release_registration_admission,
    reserve_registration_admission,
)


class RegistrationAdmissionTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tempdir.name) / "registration.db"
        self.secret = b"registration-test-secret" * 2
        with sqlite3.connect(self.db_path) as db:
            db.executescript(
                """
                CREATE TABLE users (
                    id INTEGER PRIMARY KEY,
                    username TEXT UNIQUE NOT NULL,
                    password TEXT NOT NULL
                );
                CREATE TABLE invite_codes (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    code TEXT UNIQUE NOT NULL,
                    is_used BOOLEAN DEFAULT 0
                );
                CREATE TABLE registration_rate_limits (
                    bucket TEXT PRIMARY KEY,
                    request_count INTEGER NOT NULL DEFAULT 0,
                    window_started INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                CREATE TABLE registration_admissions (
                    token TEXT PRIMARY KEY,
                    ip_bucket TEXT NOT NULL,
                    username TEXT NOT NULL,
                    invite_id INTEGER,
                    expires_at INTEGER NOT NULL,
                    created_at INTEGER NOT NULL
                );
                CREATE UNIQUE INDEX idx_registration_admissions_invite
                ON registration_admissions(invite_id)
                WHERE invite_id IS NOT NULL;
                """
            )

    def tearDown(self):
        self.tempdir.cleanup()

    def reserve(
        self,
        username: str,
        client_address: str,
        *,
        invite_code: str | None = None,
        registration_enabled: bool = True,
        now: int = 1_700_000_000,
    ):
        return reserve_registration_admission(
            self.db_path,
            self.secret,
            client_address,
            username,
            invite_code,
            registration_enabled,
            now=now,
        )

    def test_duplicate_and_invalid_invite_never_receive_hash_slot(self):
        with sqlite3.connect(self.db_path) as db:
            db.execute(
                "INSERT INTO users (username, password) VALUES (?, ?)",
                ("existing", "hash"),
            )
            db.execute(
                "INSERT INTO invite_codes (code, is_used) VALUES (?, 1)",
                ("used-invite",),
            )

        duplicate, duplicate_reason, _ = self.reserve("existing", "192.0.2.1")
        invalid, invalid_reason, _ = self.reserve(
            "new-user",
            "192.0.2.2",
            invite_code="missing-invite",
            registration_enabled=False,
        )
        used, used_reason, _ = self.reserve(
            "new-user",
            "192.0.2.3",
            invite_code="used-invite",
            registration_enabled=False,
        )

        self.assertIsNone(duplicate)
        self.assertIsNone(invalid)
        self.assertIsNone(used)
        self.assertEqual({duplicate_reason, invalid_reason, used_reason}, {"ineligible"})
        with sqlite3.connect(self.db_path) as db:
            self.assertEqual(
                db.execute("SELECT COUNT(*) FROM registration_admissions").fetchone()[0],
                0,
            )

    def test_global_slot_and_per_ip_quota_bound_hash_admission(self):
        first, reason, _ = self.reserve("first", "192.0.2.10")
        self.assertIsNotNone(first)
        self.assertEqual(reason, "admitted")
        blocked, reason, retry_after = self.reserve("second", "192.0.2.11")
        self.assertIsNone(blocked)
        self.assertEqual(reason, "hash_capacity")
        self.assertGreater(retry_after, 0)
        release_registration_admission(self.db_path, first)

        for attempt in range(1, REGISTRATION_IP_ATTEMPT_LIMIT):
            admission, reason, _ = self.reserve(
                f"quota-user-{attempt}",
                "192.0.2.10",
            )
            self.assertIsNotNone(admission)
            self.assertEqual(reason, "admitted")
            release_registration_admission(self.db_path, admission)

        limited, reason, retry_after = self.reserve("limited", "192.0.2.10")
        self.assertIsNone(limited)
        self.assertEqual(reason, "ip_rate_limited")
        self.assertGreater(retry_after, 0)

    def test_invite_is_reserved_then_consumed_with_account(self):
        with sqlite3.connect(self.db_path) as db:
            invite_id = db.execute(
                "INSERT INTO invite_codes (code) VALUES (?)",
                ("valid-invite",),
            ).lastrowid

        admission, reason, _ = self.reserve(
            "invite-user",
            "192.0.2.20",
            invite_code="valid-invite",
            registration_enabled=False,
        )
        self.assertIsNotNone(admission)
        self.assertEqual(reason, "admitted")
        replay, replay_reason, _ = self.reserve(
            "replay-user",
            "192.0.2.21",
            invite_code="valid-invite",
            registration_enabled=False,
        )
        self.assertIsNone(replay)
        self.assertEqual(replay_reason, "ineligible")

        with sqlite3.connect(self.db_path) as db:
            db.execute("BEGIN IMMEDIATE")
            self.assertTrue(
                consume_registration_admission(
                    db,
                    admission,
                    "invite-user",
                    now=1_700_000_001,
                )
            )
            db.execute(
                "INSERT INTO users (username, password) VALUES (?, ?)",
                ("invite-user", "hash"),
            )
            db.commit()

        with sqlite3.connect(self.db_path) as db:
            self.assertEqual(
                db.execute(
                    "SELECT is_used FROM invite_codes WHERE id = ?", (invite_id,)
                ).fetchone()[0],
                1,
            )
            self.assertEqual(
                db.execute("SELECT COUNT(*) FROM registration_admissions").fetchone()[0],
                0,
            )

    def test_public_registration_consumes_slot_with_account(self):
        admission, reason, _ = self.reserve("public-user", "192.0.2.30")
        self.assertIsNotNone(admission)
        self.assertEqual(reason, "admitted")

        with sqlite3.connect(self.db_path) as db:
            db.execute("BEGIN IMMEDIATE")
            self.assertTrue(
                consume_registration_admission(
                    db,
                    admission,
                    "public-user",
                    now=1_700_000_001,
                )
            )
            db.execute(
                "INSERT INTO users (username, password) VALUES (?, ?)",
                ("public-user", "hash"),
            )
            db.commit()

        with sqlite3.connect(self.db_path) as db:
            self.assertEqual(
                db.execute(
                    "SELECT COUNT(*) FROM users WHERE username = ?",
                    ("public-user",),
                ).fetchone()[0],
                1,
            )

    def test_account_rollback_preserves_reserved_invite(self):
        with sqlite3.connect(self.db_path) as db:
            invite_id = db.execute(
                "INSERT INTO invite_codes (code) VALUES (?)",
                ("rollback-invite",),
            ).lastrowid

        admission, reason, _ = self.reserve(
            "rollback-user",
            "192.0.2.40",
            invite_code="rollback-invite",
            registration_enabled=False,
        )
        self.assertIsNotNone(admission)
        self.assertEqual(reason, "admitted")

        with sqlite3.connect(self.db_path) as db:
            db.execute("BEGIN IMMEDIATE")
            self.assertTrue(
                consume_registration_admission(
                    db,
                    admission,
                    "rollback-user",
                    now=1_700_000_001,
                )
            )
            db.rollback()

        with sqlite3.connect(self.db_path) as db:
            self.assertEqual(
                db.execute(
                    "SELECT is_used FROM invite_codes WHERE id = ?", (invite_id,)
                ).fetchone()[0],
                0,
            )
            self.assertEqual(
                db.execute(
                    "SELECT COUNT(*) FROM registration_admissions WHERE token = ?",
                    (admission.token,),
                ).fetchone()[0],
                1,
            )
        release_registration_admission(self.db_path, admission)


if __name__ == "__main__":
    unittest.main()
