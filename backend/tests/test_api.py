"""FastAPI endpoint, JWT auth, SSE streaming, and resume integration tests."""

from __future__ import annotations

import json
from types import SimpleNamespace
from typing import Any

from fastapi.testclient import TestClient
from langgraph.checkpoint.memory import MemorySaver
import pytest

from app import graph, main
from app.db import AuthUser, get_current_user
from app.schemas import BatchExtraction, BriefDraft, ClarityCheck, InsightDraft, SearchPlan


def _parse_sse_events(raw_text: str) -> list[tuple[str, dict[str, Any]]]:
    events: list[tuple[str, dict[str, Any]]] = []
    for block in raw_text.strip().split("\n\n"):
        if not block.strip():
            continue
        event_name = "message"
        data_lines: list[str] = []
        for line in block.splitlines():
            if line.startswith("event:"):
                event_name = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data_lines.append(line.split(":", 1)[1].strip())
        if data_lines:
            events.append((event_name, json.loads("\n".join(data_lines))))
    return events


def test_protected_routes_require_jwt() -> None:
    client = TestClient(main.app)
    resp = client.get("/runs")
    assert resp.status_code == 401
    health = client.get("/health")
    assert health.status_code == 200
    payload = health.json()
    assert payload["status"] == "ok"
    assert isinstance(payload["environment"], str)
    assert isinstance(payload["checkpointer"], str)
    integrations = payload["integrations"]
    assert set(integrations.keys()) == {
        "supabase",
        "supabase_service_role",
        "supabase_jwt_secret",
        "llm_primary",
        "llm_fallback",
        "adzuna",
        "postgres_url",
    }
    assert all(isinstance(flag, bool) for flag in integrations.values())
    for secret in (
        main.settings.SUPABASE_ANON_KEY,
        main.settings.SUPABASE_SERVICE_ROLE_KEY,
        main.settings.SUPABASE_JWT_SECRET,
        main.settings.GOOGLE_API_KEY,
        main.settings.OPENAI_API_KEY,
        main.settings.ADZUNA_APP_KEY,
        main.settings.DATABASE_URL,
    ):
        if secret and len(secret.strip()) > 6:
            assert secret not in health.text


def test_sse_run_interrupt_resume_and_exports(monkeypatch: pytest.MonkeyPatch) -> None:
    sample_postings = [
        {
            "id": f"api-job-{i}",
            "title": f"Data Analyst {i}",
            "company": f"Org {i % 6}",
            "city": "Bengaluru",
            "location": "Bengaluru, India",
            "description": "SQL, Python, Tableau, Power BI required.",
            "salary_min": 900000,
            "salary_max": 1300000,
            "salary_is_predicted": "0",
            "salary_period": "annual",
            "source_currency": "INR",
            "created": "2026-12-05T00:00:00Z",
            "redirect_url": f"https://example.com/jobs/{i}",
        }
        for i in range(18)
    ]

    class FakeLLM:
        def __init__(self, schema: Any = None, tools: Any = None) -> None:
            self.schema = schema

        def invoke(self, messages: Any, config: Any = None) -> Any:
            if self.schema is ClarityCheck:
                return ClarityCheck(
                    is_clear=False,
                    questions=["Which specialization?"],
                    question_suggestions=[["BI", "Product Analytics"]],
                    assumptions=[],
                )
            if self.schema is SearchPlan:
                return SearchPlan(
                    titles=["Data Analyst"],
                    location="Bengaluru",
                    country="in",
                    date_range_days=30,
                    target_n=40,
                )
            if self.schema is BatchExtraction:
                return BatchExtraction(items=[])
            if self.schema is BriefDraft:
                return BriefDraft(
                    summary="Sampled 18 postings for Data Analyst in Bengaluru.",
                    insight_drafts=[
                        InsightDraft(
                            text="SQL and Python appear across most sampled roles.",
                            posting_ids=[f"api-job-{i}" for i in range(12)],
                            agreement_pct=0.8,
                        )
                    ],
                    recommended_titles=["Data Analyst", "BI Analyst"],
                    jd_opener="Seeking a Data Analyst proficient in SQL and Python.",
                    outlook_reason="Moderate employer competition in Bengaluru.",
                )
            return SimpleNamespace(tool_calls=[])

    monkeypatch.setattr(graph, "get_structured_llm", lambda schema: FakeLLM(schema=schema))
    monkeypatch.setattr(graph, "get_tool_llm", lambda tools: FakeLLM(tools=tools))
    monkeypatch.setattr(
        graph,
        "fetch_with_cache_fallback",
        lambda **kwargs: {"postings": sample_postings, "total_available": 18, "from_cache": False},
    )

    test_graph = graph.build_graph(checkpointer=MemorySaver())
    monkeypatch.setattr(main, "app_graph", test_graph)
    main._LOCAL_RUNS.clear()
    main._RUN_STREAMS.clear()

    main.app.dependency_overrides[get_current_user] = lambda: AuthUser(
        user_id="user-123", email="test@example.com", token="fake-jwt"
    )
    try:
        client = TestClient(main.app)

        # 1. Start run -> pauses at clarify
        r1 = client.post(
            "/runs",
            json={
                "role": "Analyst",
                "location": "Bengaluru",
                "seniority": "mid",
                "remote": "any",
                "currency": "INR",
            },
        )
        assert r1.status_code == 200
        ev1 = _parse_sse_events(r1.text)
        names1 = [name for name, _ in ev1]
        assert "run_started" in names1
        assert "interrupt" in names1
        run_id = ev1[0][1]["run_id"]
        int1 = [data for name, data in ev1 if name == "interrupt"][0]
        assert int1["type"] == "clarify"
        assert int1["questions"] == ["Which specialization?"]

        # 2. Resume clarify -> pauses at plan_approval
        r2 = client.post(f"/runs/{run_id}/resume", json={"resume": {"answers": ["BI"]}})
        assert r2.status_code == 200
        ev2 = _parse_sse_events(r2.text)
        int2 = [data for name, data in ev2 if name == "interrupt"][0]
        assert int2["type"] == "plan_approval"
        assert int2["plan"]["titles"] == ["Data Analyst"]

        # 3. Resume plan_approval (frontend nested payload format) -> completes
        r3 = client.post(
            f"/runs/{run_id}/resume",
            json={"resume": {"approved": True, "plan": {"titles": ["Data Analyst", "BI Analyst"]}}},
        )
        assert r3.status_code == 200
        ev3 = _parse_sse_events(r3.text)
        complete_events = [data for name, data in ev3 if name == "complete"]
        assert len(complete_events) == 1
        assert complete_events[0]["brief"]["recommendations"]["recommended_titles"] == [
            "Data Analyst",
            "BI Analyst",
        ]

        # 4. GET /runs/{id} & GET /runs/{id}/brief.md
        detail = client.get(f"/runs/{run_id}")
        assert detail.status_code == 200
        assert detail.json()["status"] == "completed"
        assert detail.json()["stats"]["filtered_count"] == 18

        md = client.get(f"/runs/{run_id}/brief.md")
        assert md.status_code == 200
        assert "Talent Market Brief" in md.text
    finally:
        main.app.dependency_overrides.clear()


def test_stream_reconnect_replays_events_and_resume_409_when_not_paused(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sample_postings = [
        {
            "id": f"stream-job-{i}",
            "title": f"Data Analyst {i}",
            "company": f"Org {i % 5}",
            "city": "Bengaluru",
            "location": "Bengaluru, India",
            "description": "SQL and Python required.",
            "salary_min": 900000,
            "salary_max": 1300000,
            "salary_is_predicted": "0",
            "salary_period": "annual",
            "source_currency": "INR",
            "created": "2026-12-05T00:00:00Z",
            "redirect_url": f"https://example.com/jobs/{i}",
        }
        for i in range(18)
    ]

    class FakeLLM:
        def __init__(self, schema: Any = None, tools: Any = None) -> None:
            self.schema = schema

        def invoke(self, messages: Any, config: Any = None) -> Any:
            if self.schema is ClarityCheck:
                return ClarityCheck(
                    is_clear=False,
                    questions=["Which specialization?"],
                    question_suggestions=[["BI", "Product Analytics"]],
                    assumptions=[],
                )
            if self.schema is SearchPlan:
                return SearchPlan(
                    titles=["Data Analyst"],
                    location="Bengaluru",
                    country="in",
                    date_range_days=30,
                    target_n=40,
                )
            if self.schema is BatchExtraction:
                return BatchExtraction(items=[])
            if self.schema is BriefDraft:
                return BriefDraft(
                    summary="Sampled 18 postings for Data Analyst in Bengaluru.",
                    insight_drafts=[
                        InsightDraft(
                            text="SQL and Python appear across sampled roles.",
                            posting_ids=[f"stream-job-{i}" for i in range(12)],
                            agreement_pct=0.8,
                        )
                    ],
                    recommended_titles=["Data Analyst"],
                    jd_opener="Seeking a Data Analyst.",
                    outlook_reason="Moderate competition.",
                )
            return SimpleNamespace(tool_calls=[])

    monkeypatch.setattr(graph, "get_structured_llm", lambda schema: FakeLLM(schema=schema))
    monkeypatch.setattr(graph, "get_tool_llm", lambda tools: FakeLLM(tools=tools))
    monkeypatch.setattr(
        graph,
        "fetch_with_cache_fallback",
        lambda **kwargs: {"postings": sample_postings, "total_available": 18, "from_cache": False},
    )

    test_graph = graph.build_graph(checkpointer=MemorySaver())
    monkeypatch.setattr(main, "app_graph", test_graph)
    main._LOCAL_RUNS.clear()
    main._RUN_STREAMS.clear()

    main.app.dependency_overrides[get_current_user] = lambda: AuthUser(
        user_id="user-stream", email="stream@example.com", token="fake-jwt"
    )
    try:
        client = TestClient(main.app)

        # Start run -> pauses at clarify
        r1 = client.post(
            "/runs",
            json={
                "role": "Analyst",
                "location": "Bengaluru",
                "seniority": "mid",
                "remote": "any",
                "currency": "INR",
            },
        )
        assert r1.status_code == 200
        ev1 = _parse_sse_events(r1.text)
        run_id = ev1[0][1]["run_id"]

        # Reconnect via GET /runs/{id}/stream -> replays buffered run_started + interrupt
        replay = client.get(f"/runs/{run_id}/stream")
        assert replay.status_code == 200
        replayed_events = _parse_sse_events(replay.text)
        replayed_names = [name for name, _ in replayed_events]
        assert "run_started" in replayed_names
        assert "interrupt" in replayed_names
        assert replayed_events[-1][1]["type"] == "clarify"

        # Resume clarify -> pauses at plan_approval; then approve -> completes
        r2 = client.post(f"/runs/{run_id}/resume", json={"resume": {"answers": ["BI"]}})
        assert r2.status_code == 200
        r3 = client.post(f"/runs/{run_id}/resume", json={"resume": {"approved": True}})
        assert r3.status_code == 200
        assert any(name == "complete" for name, _ in _parse_sse_events(r3.text))

        # Reconnect after broker cleared -> replays terminal complete state from checkpointer/local store
        main._RUN_STREAMS.clear()
        replay_done = client.get(f"/runs/{run_id}/stream")
        assert replay_done.status_code == 200
        done_events = _parse_sse_events(replay_done.text)
        assert done_events[-1][0] == "complete"

        # POST /runs/{id}/resume when completed (not paused) -> 409
        r_conflict = client.post(f"/runs/{run_id}/resume", json={"resume": {"approved": True}})
        assert r_conflict.status_code == 409
        assert "not paused" in r_conflict.json()["detail"].lower()

        # Also verify 409 when status is running with no pending interrupt
        main._LOCAL_RUNS["running-no-int"] = {
            "id": "running-no-int",
            "user_id": "user-stream",
            "request": {"role": "Data Analyst", "location": "Bengaluru"},
            "status": "running",
            "thread_id": "thread_running-no-int",
        }
        r_running_conflict = client.post(
            "/runs/running-no-int/resume", json={"resume": {"approved": True}}
        )
        assert r_running_conflict.status_code == 409
    finally:
        main.app.dependency_overrides.clear()
