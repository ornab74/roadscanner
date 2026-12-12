from __future__ import annotations

import ast
import sqlite3
import tempfile
import unittest
from pathlib import Path

from qrs_reverse_geocode import (
    ReverseGeocodeAdmissionPolicy,
    acquire_reverse_geocode_provider,
    get_cached_reverse_geocode,
    initialize_reverse_geocode_storage,
    put_cached_reverse_geocode,
    record_reverse_geocode_provider_result,
    release_reverse_geocode_provider,
    reserve_reverse_geocode_request,
)


class ReverseGeocodeStorageTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.db_path = Path(self.temporary_directory.name) / "limits.db"
        with sqlite3.connect(self.db_path) as db:
            initialize_reverse_geocode_storage(db)
            db.commit()

    def tearDown(self) -> None:
        self.temporary_directory.cleanup()

    def test_admission_reserves_all_scopes_atomically(self) -> None:
        policy = ReverseGeocodeAdmissionPolicy(
            user_limit=1,
            ip_limit=2,
            global_limit=3,
            window_seconds=60,
        )
        self.assertTrue(
            reserve_reverse_geocode_request(
                self.db_path,
                user_id=1,
                client_ip="192.0.2.1",
                policy=policy,
                now=120,
            ).allowed
        )
        denied = reserve_reverse_geocode_request(
            self.db_path,
            user_id=1,
            client_ip="192.0.2.2",
            policy=policy,
            now=120,
        )
        self.assertFalse(denied.allowed)
        self.assertEqual(denied.blocked_scope, "user")

        # The denied request must not consume its IP or global reservations.
        self.assertTrue(
            reserve_reverse_geocode_request(
                self.db_path,
                user_id=2,
                client_ip="192.0.2.2",
                policy=policy,
                now=120,
            ).allowed
        )
        self.assertTrue(
            reserve_reverse_geocode_request(
                self.db_path,
                user_id=3,
                client_ip="192.0.2.3",
                policy=policy,
                now=120,
            ).allowed
        )
        globally_denied = reserve_reverse_geocode_request(
            self.db_path,
            user_id=4,
            client_ip="192.0.2.4",
            policy=policy,
            now=120,
        )
        self.assertFalse(globally_denied.allowed)
        self.assertEqual(globally_denied.blocked_scope, "global")

    def test_equivalent_ipv6_addresses_share_one_ip_bucket(self) -> None:
        policy = ReverseGeocodeAdmissionPolicy(
            user_limit=10,
            ip_limit=1,
            global_limit=10,
            window_seconds=60,
        )
        first = reserve_reverse_geocode_request(
            self.db_path,
            user_id=1,
            client_ip="2001:0db8:0:0:0:0:0:1",
            policy=policy,
            now=120,
        )
        second = reserve_reverse_geocode_request(
            self.db_path,
            user_id=2,
            client_ip="2001:db8::1",
            policy=policy,
            now=120,
        )
        self.assertTrue(first.allowed)
        self.assertFalse(second.allowed)
        self.assertEqual(second.blocked_scope, "ip")

    def test_shared_cache_evicts_beyond_configured_bound(self) -> None:
        for offset, key in enumerate(("first", "second", "third"), start=1):
            self.assertTrue(
                put_cached_reverse_geocode(
                    self.db_path,
                    key,
                    {"address": {"road": key}},
                    ttl_seconds=100,
                    max_entries=2,
                    now=offset,
                )
            )
        self.assertIsNone(get_cached_reverse_geocode(self.db_path, "first", now=4))
        self.assertEqual(
            get_cached_reverse_geocode(self.db_path, "second", now=4),
            {"address": {"road": "second"}},
        )
        with sqlite3.connect(self.db_path) as db:
            count = db.execute("SELECT COUNT(*) FROM reverse_geocode_cache").fetchone()[0]
        self.assertEqual(count, 2)

    def test_provider_capacity_and_circuit_are_shared(self) -> None:
        lease = acquire_reverse_geocode_provider(
            self.db_path,
            "nominatim",
            max_concurrency=1,
            lease_seconds=5,
            now=100,
        )
        self.assertIsNotNone(lease)
        self.assertIsNone(
            acquire_reverse_geocode_provider(
                self.db_path,
                "nominatim",
                max_concurrency=1,
                lease_seconds=5,
                now=100,
            )
        )
        release_reverse_geocode_provider(self.db_path, str(lease))
        for _ in range(3):
            record_reverse_geocode_provider_result(
                self.db_path,
                "nominatim",
                succeeded=False,
                failure_threshold=3,
                circuit_open_seconds=30,
                now=101,
            )
        self.assertIsNone(
            acquire_reverse_geocode_provider(
                self.db_path,
                "nominatim",
                max_concurrency=1,
                lease_seconds=5,
                now=102,
            )
        )


class ReverseGeocodeRouteWiringTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.main_path = Path(__file__).resolve().parents[1] / "main.py"
        cls.source = cls.main_path.read_text(encoding="utf-8")
        cls.tree = ast.parse(cls.source)

    @classmethod
    def function_source(cls, name: str) -> str:
        node = next(
            item
            for item in cls.tree.body
            if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef))
            and item.name == name
        )
        return ast.get_source_segment(cls.source, node) or ""

    def test_route_reserves_before_geocoding_and_disables_models(self) -> None:
        route = self.function_source("reverse_geocode_route")
        self.assertLess(
            route.index("reserve_reverse_geocode_request"),
            route.index("fetch_street_name_llm"),
        )
        self.assertIn("allow_model_provider=False", route)

    def test_provider_slot_precedes_the_only_outbound_request(self) -> None:
        helper = self.function_source("reverse_geocode_nominatim")
        self.assertLess(
            helper.index("acquire_reverse_geocode_provider"),
            helper.index('ac.stream("GET"'),
        )
        self.assertIn("_REVGEOCODE_PROVIDER_RESPONSE_MAX_BYTES", helper)


if __name__ == "__main__":
    unittest.main()
