"""Load pure helpers without starting the production app or its key store."""
import ast
import contextlib
import html
import io
import os
from pathlib import Path
import re
import secrets
import stat
import tempfile
import unittest
from typing import Any

from flask import Flask, request
from itsdangerous import BadSignature, URLSafeTimedSerializer

ROOT = Path(__file__).resolve().parents[1]


def helpers(file, *names, **context):
    tree = ast.parse((ROOT / file).read_text())
    tree.body = [f for f in tree.body if isinstance(f, (ast.FunctionDef, ast.AsyncFunctionDef)) and f.name in names]
    for f in tree.body:
        f.decorator_list = []
    scope = dict(globals(), **context)
    exec(compile(tree, file, "exec"), scope)
    return scope


class RepairTests(unittest.TestCase):
    def test_cookie_migration_and_reuse(self):
        app = Flask(__name__)
        app.secret_key = secrets.token_bytes(32)
        funcs = helpers("main.py", "ensure_fp", "_attach_cookie", app=app)

        @app.get("/")
        def fingerprint():
            funcs["ensure_fp"]()
            return funcs["_attach_cookie"](app.response_class(request._qrs_uid))

        client = app.test_client()
        client.set_cookie("qrs_fp", "old-value")
        first = client.get("/", base_url="https://localhost")
        cookie = first.headers["Set-Cookie"]
        self.assertNotIn("old-value", cookie)
        for flag in ("Secure", "HttpOnly", "SameSite=Lax"):
            self.assertIn(flag, cookie)
        again = client.get("/", base_url="https://localhost")
        self.assertEqual(first.data, again.data)
        self.assertNotIn("Set-Cookie", again.headers)

    def test_blog_formatting(self):
        import nh3
        funcs = helpers("main.py", "_blog_title_slug", "_blog_tags", "_clean_text_fragment",
                        _html=html, nh3=nh3, _sanitize_html_attr=lambda *args: None,
                        _CLEAN_CONTENT_TAGS={"script", "style"})
        slug = funcs["_blog_title_slug"]
        self.assertEqual(slug("<b>City's</b> Roads &amp; Trails!"), "citys-roads-trails")
        self.assertEqual(slug("abc " * 40), "-".join(["abc"] * 20))
        self.assertEqual(funcs["_blog_tags"](" rain , snow,\t road "), "rain,snow,road")

    def test_private_handoff(self):
        write = helpers("main.py", "_write_bootstrap_keys")["_write_bootstrap_keys"]
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "keys"
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            stdout = io.StringIO()
            with contextlib.redirect_stdout(stdout):
                write(fd, [("QRS_TEST", "example")])
            self.assertEqual(stdout.getvalue(), "")
            self.assertEqual(path.read_text(), "QRS_TEST=example\n")
            with path.open("a") as used, self.assertRaises(ValueError):
                write(used.fileno(), [])

    def test_model_mode(self):
        restrict = helpers("services/llama_scanner/fetch_model.py", "restrict_model",
                           scanner_gid=os.getgid())["restrict_model"]
        with tempfile.TemporaryDirectory() as folder:
            model = Path(folder) / "sample.gguf"
            model.write_bytes(b"sample")
            restrict(model)
            self.assertEqual(stat.S_IMODE(model.stat().st_mode), 0o440)
            self.assertEqual(model.read_bytes(), b"sample")

    def test_public_validation_errors(self):
        import asyncio
        from flask import jsonify
        from qrs_validation import ScanValidationError

        def invalid(*args, **kwargs):
            raise ScanValidationError("internal diagnostic")

        funcs = helpers(
            "main.py", "start_scan_route", "api_v1_scans",
            session={"username": "test"}, get_user_id=lambda _: 1,
            check_rate_limit=lambda _: True, get_user_preferred_model=lambda _: None,
            get_user_preferred_language=lambda _: None, validate_scan_payload=invalid,
            ScanValidationError=ScanValidationError, jsonify=jsonify,
            authenticate_api_key_header=lambda _: {"api_key_id": 1},
            valid_idempotency_key=lambda _: True, check_api_rate_limit=lambda _: True,
            parse_scan_json=invalid,
        )
        for name in ("start_scan_route", "api_v1_scans"):
            with Flask(__name__).test_request_context("/", method="POST", json={}):
                response, status = asyncio.run(funcs[name]())
                self.assertEqual(status, 400)
                self.assertEqual(response.get_json(), {"error": "Invalid scan request."})

    def test_scanner_validation_response_stays_signed(self):
        import json
        import time
        from flask import Response
        from typing import Mapping
        from qrs_internal_auth import sign_response

        key = secrets.token_bytes(32)
        funcs = helpers(
            "services/llama_scanner/app.py", "classify", "_signed_json",
            "_json_object_without_duplicates", Mapping=Mapping, Response=Response,
            json=json, time=time, SHARED_SECRET=key, sign_response=sign_response,
            verify_request=lambda *args: (True, "test"), _claim_nonce=lambda *args: True,
        )
        with Flask(__name__).test_request_context("/", method="POST", json={}):
            response = funcs["classify"]()
            self.assertEqual(response.status_code, 400)
            self.assertEqual(response.get_json(), {"error": "invalid_request"})
            self.assertEqual(response.headers["X-QRS-Response-Signature"],
                             sign_response(key, "test", response.data))
