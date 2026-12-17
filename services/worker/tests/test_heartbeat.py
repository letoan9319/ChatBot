from contextlib import contextmanager
from types import SimpleNamespace

from study_worker import main as worker_main


def _settings():
    return SimpleNamespace(
        database_url="postgresql://postgres:secret@db.example:5432/postgres",
        ai_provider="ollama",
        chat_fallback="none",
    )


def test_connect_configures_keepalives_and_timeouts(monkeypatch):
    calls = []

    class FakeConn:
        def __init__(self):
            self.executed = []
            self.closed = False

        def execute(self, sql, params=()):
            self.executed.append((sql, params))
            return self

        def close(self):
            self.closed = True

    fake_conn = FakeConn()

    def fake_pg_connect(dsn, **kwargs):
        calls.append((dsn, kwargs))
        return fake_conn

    monkeypatch.setattr(worker_main.psycopg, "connect", fake_pg_connect)
    conn = worker_main.connect(_settings(), lock_timeout="5s", statement_timeout="15s")

    assert conn is fake_conn
    assert len(calls) == 1
    assert calls[0][1]["keepalives"] == 1
    assert calls[0][1]["keepalives_idle"] == 30
    assert calls[0][1]["keepalives_interval"] == 10
    assert calls[0][1]["keepalives_count"] == 3
    assert fake_conn.executed == [
        ("select set_config('idle_in_transaction_session_timeout', '30s', false)", ()),
        ("select set_config('lock_timeout', %s, false)", ("5s",)),
        ("select set_config('statement_timeout', %s, false)", ("15s",)),
    ]


def test_heartbeat_runs_upsert_in_autocommit_and_only_leases_in_transaction(monkeypatch):
    tx_events = []
    connect_kwargs = []

    class FakeConn:
        def __init__(self):
            self.closed = False
            self.in_tx = False
            self.calls = []

        @contextmanager
        def transaction(self):
            self.in_tx = True
            tx_events.append("enter")
            try:
                yield
            finally:
                self.in_tx = False
                tx_events.append("exit")

        def execute(self, sql, params=()):
            self.calls.append((self.in_tx, " ".join(sql.split()), params))
            return SimpleNamespace(fetchone=lambda: {"id": "job-1"})

        def close(self):
            self.closed = True

    fake_conn = FakeConn()
    monkeypatch.setattr(
        worker_main,
        "connect",
        lambda _settings, **kwargs: connect_kwargs.append(kwargs) or fake_conn,
    )

    class TickStop:
        def __init__(self, ticks):
            self.remaining = ticks

        def is_set(self):
            return self.remaining <= 0

        def wait(self, _seconds):
            self.remaining -= 1
            return self.remaining <= 0

    # Idle tick: upsert runs outside any transaction, zero transactions opened.
    hb_idle = worker_main.Heartbeat(_settings())
    hb_idle.worker_id = "learnstep-mineru"
    hb_idle.stopped = TickStop(1)
    hb_idle.run()

    assert connect_kwargs == [{"lock_timeout": "5s", "statement_timeout": "15s"}]
    assert tx_events == []
    idle_upserts = [c for c in fake_conn.calls if "worker_heartbeats" in c[1] and "insert into" in c[1]]
    assert len(idle_upserts) == 1
    assert idle_upserts[0][0] is False

    # Active job tick: upsert still runs in autocommit; job lease extension runs inside transaction.
    fake_conn.calls.clear()
    fake_conn.closed = False
    hb_active = worker_main.Heartbeat(_settings())
    hb_active.worker_id = "learnstep-mineru"
    hb_active.stopped = TickStop(1)
    hb_active.set_active({"id": "job-1", "lease_token": "tok-1", "queue_id": 42})
    hb_active.run()

    assert tx_events == ["enter", "exit"]
    active_upserts = [c for c in fake_conn.calls if "insert into" in c[1]]
    lease_queries = [c for c in fake_conn.calls if "public.jobs" in c[1] or "pgmq.set_vt" in c[1]]
    assert len(active_upserts) == 1
    assert active_upserts[0][0] is False
    assert len(lease_queries) == 2
    assert all(q[0] is True for q in lease_queries)


def test_heartbeat_survives_execute_and_close_errors_and_retries(monkeypatch):
    created = []

    class BrokenThenHealthyConn:
        def __init__(self, should_fail):
            self.should_fail = should_fail
            self.closed = False
            self.upserts = 0

        def execute(self, sql, _params=()):
            if self.should_fail and "insert into public.worker_heartbeats" in sql:
                raise RuntimeError("socket reset")
            if "insert into public.worker_heartbeats" in sql:
                self.upserts += 1
            return SimpleNamespace(fetchone=lambda: None)

        def close(self):
            self.closed = True
            if self.should_fail:
                raise OSError("already closed")

    def fake_connect(_settings, **_kwargs):
        conn = BrokenThenHealthyConn(should_fail=len(created) == 0)
        created.append(conn)
        return conn

    monkeypatch.setattr(worker_main, "connect", fake_connect)

    class TickStop:
        def __init__(self, ticks):
            self.remaining = ticks

        def is_set(self):
            return self.remaining <= 0

        def wait(self, _seconds):
            self.remaining -= 1
            return self.remaining <= 0

    hb = worker_main.Heartbeat(_settings())
    hb.stopped = TickStop(2)
    hb.run()

    assert len(created) == 2
    assert created[0].closed is True
    assert created[1].upserts == 1


def test_heartbeat_reports_deploy_provider_and_ollama_fallback(monkeypatch):
    seen_params = []

    class FakeConn:
        closed = False

        def execute(self, sql, params=()):
            if "insert into public.worker_heartbeats" in sql:
                seen_params.append(params)
            return SimpleNamespace(fetchone=lambda: None)

        def close(self):
            self.closed = True

    monkeypatch.setattr(worker_main, "connect", lambda _settings, **_kwargs: FakeConn())

    class TickStop:
        def __init__(self):
            self.remaining = 1

        def is_set(self):
            return self.remaining <= 0

        def wait(self, _seconds):
            self.remaining -= 1
            return self.remaining <= 0

    hb = worker_main.Heartbeat(
        SimpleNamespace(database_url="db", ai_provider="deploy", chat_fallback="ollama")
    )
    hb.stopped = TickStop()
    hb.run()

    assert seen_params == [("learnstep-worker", "deploy", True)]


def test_heartbeat_tracks_multiple_jobs_with_isolated_lease_loss(monkeypatch):
    valid_tokens = {"job-1": "tok-1"}
    set_vt_calls = []

    class FakeConn:
        closed = False

        @contextmanager
        def transaction(self):
            yield

        def execute(self, sql, params=()):
            if "from public.jobs" in sql:
                job_id, lease_token = params
                match = valid_tokens.get(job_id) == lease_token
                return SimpleNamespace(fetchone=lambda: {"id": job_id} if match else None)
            if "pgmq.set_vt" in sql:
                set_vt_calls.append(params[0])
            return SimpleNamespace(fetchone=lambda: None)

        def close(self):
            self.closed = True

    monkeypatch.setattr(worker_main, "connect", lambda _settings, **_kwargs: FakeConn())

    class TickStop:
        def __init__(self):
            self.remaining = 1

        def is_set(self):
            return self.remaining <= 0

        def wait(self, _seconds):
            self.remaining -= 1
            return self.remaining <= 0

    hb = worker_main.Heartbeat(_settings())
    hb.stopped = TickStop()
    hb.register_active({"id": "job-1", "lease_token": "tok-1", "queue_id": 101})
    hb.register_active({"id": "job-2", "lease_token": "stale", "queue_id": 102})
    hb.run()

    assert set_vt_calls == [101]
    assert hb.is_job_lost("job-1") is False
    assert hb.is_job_lost("job-2") is True
    assert hb.lost.is_set() is False

    hb.unregister_active("job-2")
    assert hb.is_job_lost("job-2") is False
