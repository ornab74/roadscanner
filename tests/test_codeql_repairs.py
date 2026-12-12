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

    def test_model_install_and_upgrade(self):
        import hashlib
        import hmac
        from types import SimpleNamespace
        from unittest.mock import Mock, call
        from urllib.parse import urlsplit

        content = b"sample model"
        scanner = SimpleNamespace(pw_uid=10001, pw_gid=10001)
        system = SimpleNamespace(**vars(os))
        system.geteuid = Mock()
        system.geteuid.side_effect = [0, scanner.pw_uid] * 3
        # Keep the test process identity intact while exercising real file modes.
        for name in ("chown", "setgroups", "setgid", "setuid"):
            setattr(system, name, Mock())
        http = Mock()
        response = Mock(url="https://example.org/model", headers={})
        response.iter_bytes.return_value = [content]
        http.stream.return_value = contextlib.nullcontext(response)
        funcs = helpers(
            "services/llama_scanner/fetch_model.py", "model_exists", "prepare_model",
            "install_model", "restrict_model", "fail", os=system, httpx=http,
            pwd=SimpleNamespace(getpwnam=lambda _: scanner), hashlib=hashlib,
            hmac=hmac, urlsplit=urlsplit, MODEL_URL=response.url, MAX_BYTES=1024,
            EXPECTED_SHA256=hashlib.sha256(content).hexdigest(),
        )
        with tempfile.TemporaryDirectory() as folder, contextlib.redirect_stdout(io.StringIO()):
            model = Path(folder) / "models" / "sample.gguf"
            for phase in ("new", "legacy", "repeat"):
                if phase == "legacy":
                    model = Path(folder) / "existing" / "sample.gguf"
                    model.parent.mkdir()
                    model.write_bytes(content)
                funcs["install_model"](model)
                self.assertEqual(stat.S_IMODE(model.parent.stat().st_mode), 0o700)
                self.assertEqual(stat.S_IMODE(model.stat().st_mode), 0o400)
                self.assertEqual(model.read_bytes(), content)
                self.assertEqual(http.stream.call_count, 1)
                system.chown.assert_called_with(model.parent, 10001, 10001, follow_symlinks=False)
            self.assertIn(call(model, 10001, 10001, follow_symlinks=False), system.chown.call_args_list)
            self.assertEqual(system.setuid.call_args_list, [call(10001)] * 3)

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
