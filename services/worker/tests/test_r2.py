from datetime import datetime, timezone

import httpx
import pytest

from study_worker.r2 import R2Client


def test_r2_client_signs_and_executes_head_put_get_delete():
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.method, str(request.url), dict(request.headers), request.content))
        if request.method == "PUT":
            return httpx.Response(200)
        if request.method == "HEAD":
            if request.url.path.endswith("missing.pdf"):
                return httpx.Response(404)
            return httpx.Response(200, headers={"content-length": "5", "content-type": "image/png; charset=binary"})
        if request.method == "GET":
            return httpx.Response(200, content=b"hello")
        if request.method == "DELETE":
            return httpx.Response(204)
        return httpx.Response(405)

    client = R2Client(
        "https://acct123.r2.cloudflarestorage.com",
        "learnstep-documents",
        "AKIA123",
        "SECRET456",
    )
    client.http = httpx.Client(transport=httpx.MockTransport(handler))
    try:
        url, headers = client.sign(
            "GET",
            "user-1/file (1).png",
            now=datetime(2026, 11, 28, 0, 0, 0, tzinfo=timezone.utc),
        )
        assert url == "https://acct123.r2.cloudflarestorage.com/learnstep-documents/user-1/file%20%281%29.png"
        assert "Credential=AKIA123/20261128/auto/s3/aws4_request" in headers["Authorization"]

        client.put_bytes("user-1/a.png", b"hello", "image/png")
        assert client.head("user-1/a.png") == {"size": 5, "content_type": "image/png"}
        assert client.head("user-1/missing.pdf") is None
        with client.stream_get("user-1/a.png") as resp:
            assert resp.read() == b"hello"
        assert client.delete("user-1/a.png").status_code == 204
    finally:
        client.close()

    assert [item[0] for item in seen] == ["PUT", "HEAD", "HEAD", "GET", "DELETE"]


def test_r2_client_requires_https_endpoint():
    with pytest.raises(ValueError, match="HTTPS"):
        R2Client("http://insecure.example", "bucket", "k", "s")


def test_backfill_figures_consumes_r2_quota():
    from contextlib import contextmanager
    import psycopg
    from study_worker import backfill_figures

    class FakePgConn(psycopg.Connection):
        def __init__(self):
            self.calls = []
            self.in_tx = False

        @contextmanager
        def transaction(self):
            self.in_tx = True
            try:
                yield
            finally:
                self.in_tx = False

        def execute(self, sql, params=()):
            self.calls.append((self.in_tx, sql, params))
            return self

    class FakeR2:
        def __init__(self):
            self.events = []

        def stream_get(self, path):
            self.events.append(("get", path))
            return "stream"

        def put_bytes(self, path, data, mime_type):
            self.events.append(("put", path, len(data), mime_type))

    conn = FakePgConn()
    r2 = FakeR2()
    stream = backfill_figures._open_stream(
        {"storage_provider": "r2", "storage_path": "doc.pdf"},
        r2,
        httpx.Client(),
        conn=conn,
    )
    provider = backfill_figures._upload_bytes(
        "figures/doc/fig.png",
        b"pngdata",
        "image/png",
        r2,
        httpx.Client(),
        conn=conn,
    )

    assert stream == "stream"
    assert provider == "r2"
    assert conn.calls == [
        (True, "select app_private.consume_storage_op(%s, %s)", ("class_b", 1)),
        (True, "select app_private.consume_storage_op(%s, %s)", ("class_a", 1)),
    ]
    assert r2.events == [("get", "doc.pdf"), ("put", "figures/doc/fig.png", 7, "image/png")]
