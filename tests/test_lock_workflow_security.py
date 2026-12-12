from __future__ import annotations

import pathlib
import re
import unittest


ROOT = pathlib.Path(__file__).resolve().parents[1]
WORKFLOW = ROOT / ".github" / "workflows" / "lock-requirements.yml"


class LockWorkflowSecurityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workflow = WORKFLOW.read_text(encoding="utf-8")

    def test_generation_job_is_read_only_and_immutable(self):
        self.assertIn("permissions:\n  contents: read", self.workflow)
        self.assertNotIn("contents: write", self.workflow)
        self.assertRegex(
            self.workflow,
            re.compile(r"image: python:3\.12-slim@sha256:[0-9a-f]{64}$", re.MULTILINE),
        )
        self.assertIn("persist-credentials: false", self.workflow)

    def test_generation_job_cannot_publish_trust_material(self):
        self.assertNotIn("python scripts/resign-pq-lock.py", self.workflow)
        self.assertNotIn("git -C", self.workflow)
        self.assertNotRegex(
            self.workflow,
            re.compile(
                r"^\s+(?:-\s+)?(?:lock\.manifest\.pqsig|pq_pubkey\.b64)\s*$",
                re.MULTILINE,
            ),
        )

    def test_unsigned_candidate_generation_remains_available(self):
        self.assertIn("python -m piptools compile", self.workflow)
        self.assertIn("--generate-hashes", self.workflow)
        self.assertIn(
            "name: unsigned-requirements-lock-${{ github.sha }}", self.workflow
        )
        self.assertIn("path: requirements.txt", self.workflow)


if __name__ == "__main__":
    unittest.main()
