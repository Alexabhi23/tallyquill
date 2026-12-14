"""Unit tests for Tallyquill LangGraph routing, Send batching, interrupts, and verify retry."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest
from langgraph.checkpoint.memory import MemorySaver
from langgraph.types import Command, Send

from app import graph, llm
from app.schemas import BatchExtraction, BriefDraft, ClarityCheck, InsightDraft, SearchPlan


def _make_mock_postings(count: int) -> list[dict[str, Any]]:
    return [
        {
            "id": f"job-{i}",
            "title": f"Data Analyst {i}",
            "company": f"Company {i % 12}",
            "city": "Bengaluru",
            "location": "Bengaluru, India",
            "description": "Looking for SQL, Python, and Tableau experience.",
            "salary_min": 800000 + (i % 5) * 100000,
            "salary_max": 1200000 + (i % 5) * 100000,
            "salary_is_predicted": "0",
            "salary_period": "annual",
            "source_currency": "INR",
            "created": "2026-12-01T00:00:00Z",
            "redirect_url": f"https://example.com/jobs/{i}",
        }
        for i in range(count)
    ]


def test_route_clarity_branches() -> None:
    assert graph.route_clarity({"clarity_ok": False, "questions": ["Which city?"]}) == "clarify"
    assert graph.route_clarity({"clarity_ok": True, "questions": []}) == "plan"
    assert graph.route_clarity({"clarity_ok": False, "questions": []}) == "plan"


def test_route_enough_broadens_max_twice_then_proceeds() -> None:
    few_postings = _make_mock_postings(5)
    assert graph.route_enough({"postings": few_postings, "retries": 0}) == "broaden"
    assert graph.route_enough({"postings": few_postings, "retries": 1}) == "broaden"

    sends = graph.route_enough({"postings": few_postings, "retries": 2, "request": {"role": "DA"}})
    assert isinstance(sends, list)
    assert len(sends) == 1
    assert isinstance(sends[0], Send)
    assert sends[0].node == "analyse_batch"
    assert len(sends[0].arg["postings_chunk"]) == 5


def test_send_batch_splitter_250_postings(monkeypatch: pytest.MonkeyPatch) -> None:
    postings_250 = _make_mock_postings(250)

    sends = graph.route_enough(
        {
            "postings": postings_250,
            "retries": 0,
            "request": {"role": "Data Analyst", "location": "Bengaluru", "currency": "INR"},
        }
    )
    assert isinstance(sends, list)
    assert len(sends) == 3
    assert [len(s.arg["postings_chunk"]) for s in sends] == [100, 100, 50]
    assert [s.arg["batch_index"] for s in sends] == [0, 1, 2]
    assert all(s.arg["total_batches"] == 3 for s in sends)

    class FakeLLM:
        def __init__(self, schema: Any = None, tools: Any = None) -> None:
            self.schema = schema

        def invoke(self, messages: Any, config: Any = None) -> Any:
            if self.schema is ClarityCheck:
                return ClarityCheck(is_clear=True, questions=[], question_suggestions=[], assumptions=[])
            if self.schema is SearchPlan:
                return SearchPlan(
                    titles=["Data Analyst"],
                    location="Bengaluru",
                    country="in",
                    date_range_days=30,
                    target_n=150,
                )
            if self.schema is BatchExtraction:
                return BatchExtraction(items=[])
            if self.schema is BriefDraft:
                return BriefDraft(
                    summary="Sampled 250 Data Analyst postings in Bengaluru.",
                    insight_drafts=[
                        InsightDraft(
                            text="SQL and Python appear frequently across sampled postings.",
                            posting_ids=[f"job-{i}" for i in range(35)],
                            agreement_pct=0.85,
                        )
                    ],
                    recommended_titles=["Data Analyst", "Business Data Analyst"],
                    jd_opener="Seeking a Data Analyst skilled in SQL and Python.",
                    outlook_reason="Healthy posting volume across diverse employers.",
                )
            return SimpleNamespace(
                tool_calls=[
                    {
                        "name": "adzuna_search",
                        "args": {
                            "what": "Data Analyst",
                            "where": "Bengaluru",
                            "country": "in",
                            "pages": 2,
                            "max_days_old": 30,
                        },
                    }
                ]
            )

    monkeypatch.setattr(graph, "get_structured_llm", lambda schema: FakeLLM(schema=schema))
    monkeypatch.setattr(graph, "get_tool_llm", lambda tools: FakeLLM(tools=tools))
    monkeypatch.setattr(
        graph,
        "fetch_with_cache_fallback",
        lambda **kwargs: {"postings": postings_250, "total_available": 250, "from_cache": False},
    )

    compiled = graph.build_graph(checkpointer=MemorySaver())
    config = {"configurable": {"thread_id": "test-batch-250"}}

    first = compiled.invoke(
        {
            "user_id": "",
            "run_id": "run-250",
            "request": {"role": "Data Analyst", "location": "Bengaluru", "currency": "INR"},
        },
        config=config,
    )
    assert "__interrupt__" in first
    assert first["__interrupt__"][0].value["type"] == "plan_approval"

    final = compiled.invoke(Command(resume={"approved": True}), config=config)
    assert len(final["batch_results"]) == 250
    assert final["stats"]["total_count"] == 250
    assert final["brief"]["insights"][0]["confidence"] == "High"


def test_clarify_and_plan_approval_interrupts_resume(monkeypatch: pytest.MonkeyPatch) -> None:
    postings_20 = _make_mock_postings(20)

    class FakeLLM:
        def __init__(self, schema: Any = None, tools: Any = None) -> None:
            self.schema = schema

        def invoke(self, messages: Any, config: Any = None) -> Any:
            if self.schema is ClarityCheck:
                return ClarityCheck(
                    is_clear=False,
                    questions=["Which engineering specialization?", "Which Texas city or remote?"],
                    question_suggestions=[["Backend", "Frontend"], ["Austin", "Remote US"]],
                    assumptions=[],
                )
            if self.schema is SearchPlan:
                return SearchPlan(
                    titles=["Data Analyst"],
                    location="Austin, TX",
                    country="us",
                    date_range_days=30,
                    target_n=40,
                )
            if self.schema is BatchExtraction:
                return BatchExtraction(items=[])
            if self.schema is BriefDraft:
                return BriefDraft(
                    summary="Sampled 20 postings.",
                    insight_drafts=[
                        InsightDraft(
                            text="SQL is required in most roles.",
                            posting_ids=[f"job-{i}" for i in range(12)],
                            agreement_pct=0.75,
                        )
                    ],
                    recommended_titles=["Data Analyst"],
                    jd_opener="Hiring a Data Analyst.",
                    outlook_reason="Moderate market competition.",
                )
            return SimpleNamespace(tool_calls=[])

    monkeypatch.setattr(graph, "get_structured_llm", lambda schema: FakeLLM(schema=schema))
    monkeypatch.setattr(graph, "get_tool_llm", lambda tools: FakeLLM(tools=tools))
    monkeypatch.setattr(
        graph,
        "fetch_with_cache_fallback",
        lambda **kwargs: {"postings": postings_20, "total_available": 20, "from_cache": False},
    )

    compiled = graph.build_graph(checkpointer=MemorySaver())
    config = {"configurable": {"thread_id": "test-double-interrupt"}}

    step1 = compiled.invoke(
        {
            "user_id": "",
            "run_id": "run-ambig",
            "request": {"role": "Engineer", "location": "Texas", "currency": "USD"},
        },
        config=config,
    )
    assert step1["__interrupt__"][0].value["type"] == "clarify"
    assert len(step1["__interrupt__"][0].value["questions"]) == 2

    step2 = compiled.invoke(
        Command(resume={"answers": ["Data Analyst", "Austin"]}),
        config=config,
    )
    assert step2["__interrupt__"][0].value["type"] == "plan_approval"
    assert any("Clarifying Q&A:" in note for note in step2["run_notes"])

    step3 = compiled.invoke(
        Command(resume={"titles": ["Data Analyst", "BI Analyst"], "approved": True}),
        config=config,
    )
    assert step3["plan"]["approved"] is True
    assert step3["plan"]["titles"] == ["Data Analyst", "BI Analyst"]
    assert step3["brief"]["insights"][0]["confidence"] == "Medium"


def test_verify_node_retries_at_most_once(monkeypatch: pytest.MonkeyPatch) -> None:
    brief_calls = {"count": 0}
    postings_20 = _make_mock_postings(20)

    class FakeBriefLLM:
        def __init__(self, schema: Any = None, tools: Any = None) -> None:
            self.schema = schema

        def invoke(self, messages: Any, config: Any = None) -> Any:
            if self.schema is ClarityCheck:
                return ClarityCheck(is_clear=True, questions=[], question_suggestions=[], assumptions=[])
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
                brief_calls["count"] += 1
                return BriefDraft(
                    summary="Summary citing unverified number 7777777.",
                    insight_drafts=[],
                    recommended_titles=["Data Analyst"],
                    jd_opener="Seeking a Data Analyst.",
                    outlook_reason="Balanced market.",
                )
            return SimpleNamespace(tool_calls=[])

    monkeypatch.setattr(graph, "get_structured_llm", lambda schema: FakeBriefLLM(schema=schema))
    monkeypatch.setattr(graph, "get_tool_llm", lambda tools: FakeBriefLLM(tools=tools))
    monkeypatch.setattr(
        graph,
        "fetch_with_cache_fallback",
        lambda **kwargs: {"postings": postings_20, "total_available": 20, "from_cache": False},
    )

    compiled = graph.build_graph(checkpointer=MemorySaver())
    config = {"configurable": {"thread_id": "test-verify-retry"}}
    compiled.invoke(
        {
            "user_id": "",
            "run_id": "run-verify",
            "request": {"role": "Data Analyst", "location": "Bengaluru", "currency": "INR"},
        },
        config=config,
    )
    final = compiled.invoke(Command(resume={"approved": True}), config=config)

    # Initial brief + max 1 retry = exactly 2 calls
    assert brief_calls["count"] == 2
    assert final["verify_retries"] == 1
    assert any("Verify completed after max 1 retry" in n for n in final["brief"]["run_notes"])


def test_verify_appends_status_note_to_brief_run_notes_on_pass() -> None:
    brief_dict = {
        "summary": "Sampled 10 Data Analyst postings.",
        "insights": [],
        "recommendations": {
            "recommended_titles": ["Data Analyst"],
            "target_band": "Undisclosed in sampled postings",
            "top_skills": ["SQL"],
            "jd_opener": "Hiring Data Analyst.",
        },
        "outlook": {
            "label": "Competitive",
            "score": 0.5,
            "boxes": 3,
            "reason": "Balanced demand.",
            "factors": {},
        },
        "salary": {
            "currency": "USD",
            "min": None,
            "q25": None,
            "median": None,
            "q75": None,
            "max": None,
            "disclosed_count": 0,
            "total_count": 10,
            "disclosure_pct": 0.0,
            "predicted_excluded_count": 0,
            "fx_rates": {"USD": 1.0},
        },
        "skills": [],
        "evidence": [],
        "run_notes": ["Stats computed in Python."],
    }
    stats_dict = {
        "total_count": 10,
        "unique_employers": 5,
        "fresh_14d_pct": 50.0,
        "salary": brief_dict["salary"],
        "skills": [],
        "remote_counts": {"remote": 0, "hybrid": 0, "onsite": 10},
        "seniority_counts": {"junior": 0, "mid": 10, "senior": 0, "lead": 0},
        "outlook": {"label": "Competitive", "score": 0.5, "boxes": 3, "factors": {}},
        "served_from_cache": False,
    }
    out = graph.verify(
        {
            "brief": brief_dict,
            "stats": stats_dict,
            "verify_retries": 0,
        }
    )
    assert out["verify_feedback"] == ""
    assert any("Verify passed" in n for n in out["run_notes"])
    assert any("Verify passed" in n for n in out["brief"]["run_notes"])
    # Original input brief dict was not mutated in place
    assert len(brief_dict["run_notes"]) == 1


def test_plan_approval_normalizes_uk_and_guards_invalid_ints(monkeypatch: pytest.MonkeyPatch) -> None:
    class FakeLLM:
        def __init__(self, schema: Any = None, tools: Any = None) -> None:
            self.schema = schema

        def invoke(self, messages: Any, config: Any = None) -> Any:
            if self.schema is ClarityCheck:
                return ClarityCheck(is_clear=True, questions=[], question_suggestions=[], assumptions=[])
            if self.schema is SearchPlan:
                return SearchPlan(
                    titles=["Data Analyst"],
                    location="London",
                    country="uk",
                    date_range_days=30,
                    target_n=50,
                )
            return SimpleNamespace(tool_calls=[])

    monkeypatch.setattr(graph, "get_structured_llm", lambda schema: FakeLLM(schema=schema))
    monkeypatch.setattr(graph, "get_tool_llm", lambda tools: FakeLLM(tools=tools))

    compiled = graph.build_graph(checkpointer=MemorySaver())
    config = {"configurable": {"thread_id": "test-plan-uk-invalid-ints"}}

    step1 = compiled.invoke(
        {
            "user_id": "",
            "run_id": "run-uk",
            "request": {"role": "Data Analyst", "location": "London", "currency": "GBP"},
        },
        config=config,
    )
    assert step1["__interrupt__"][0].value["type"] == "plan_approval"
    assert step1["__interrupt__"][0].value["plan"]["country"] == "gb"

    # Resume plan_approval with country="uk" and invalid integer strings; check node directly via update_state/resume
    # Interrupt before fetch by inspecting plan_approval directly via interrupt monkeypatch
    monkeypatch.setattr(
        graph,
        "interrupt",
        lambda payload: {
            "country": "uk",
            "date_range_days": "not-an-int",
            "target_n": "invalid",
            "location": "London",
        },
    )
    approved = graph.plan_approval(
        {
            "plan": {
                "titles": ["Data Analyst"],
                "location": "London",
                "country": "uk",
                "date_range_days": 45,
                "target_n": 60,
            }
        }
    )
    assert approved["plan"]["country"] == "gb"
    assert approved["plan"]["date_range_days"] == 45
    assert approved["plan"]["target_n"] == 60
    assert approved["plan"]["approved"] is True


def test_check_clarity_fallback_and_clarify_refinement(monkeypatch: pytest.MonkeyPatch) -> None:
    class BrokenLLM:
        def invoke(self, messages: Any, config: Any = None) -> Any:
            raise RuntimeError("transient schema failure")

    monkeypatch.setattr(graph, "get_structured_llm", lambda schema: BrokenLLM())
    clarity_res = graph.check_clarity({"request": {"role": "Data Analyst", "location": "Austin"}})
    assert clarity_res["clarity_ok"] is True
    assert clarity_res["questions"] == []

    monkeypatch.setattr(graph, "interrupt", lambda payload: {"answers": ["Backend", "Austin"]})
    clarify_res = graph.clarify(
        {
            "request": {"role": "Engineer", "location": "Texas", "currency": "USD"},
            "questions": ["Which engineering specialization?", "Which Texas city?"],
            "question_suggestions": [],
        }
    )
    assert clarify_res["request"]["role"] == "Backend Engineer"
    assert clarify_res["request"]["location"] == "Austin"
    assert clarify_res["request"]["clarifications"] == [
        {"question": "Which engineering specialization?", "answer": "Backend"},
        {"question": "Which Texas city?", "answer": "Austin"},
    ]
    assert any("Engineer" in n and "Backend Engineer" in n for n in clarify_res["run_notes"])


def test_analyse_batch_preserves_irrelevant_and_rule_signals(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.schemas import PostingExtraction

    postings = [
        {
            "id": "p1",
            "title": "Senior Data Analyst",
            "company": "Acme",
            "location": "Remote",
            "description": "SQL and Python remote role.",
            "salary_min": 100000,
            "salary_max": 120000,
            "salary_is_predicted": "0",
            "source_currency": "USD",
        },
        {
            "id": "p2",
            "title": "Marketing Intern",
            "company": "Beta",
            "location": "New York",
            "description": "Social media intern.",
            "salary_min": 50000,
            "salary_max": 60000,
            "salary_is_predicted": "0",
            "source_currency": "USD",
        },
    ]

    class FakeBatchLLM:
        def invoke(self, messages: Any, config: Any = None) -> Any:
            return BatchExtraction(
                items=[
                    # Leaves schema defaults seniority='mid', remote_type='onsite'
                    PostingExtraction(posting_id="p1", relevant=True, skills=["sql"]),
                    PostingExtraction(posting_id="p2", relevant=False, skills=[]),
                ]
            )

    monkeypatch.setattr(graph, "get_structured_llm", lambda schema: FakeBatchLLM())
    batch_out = graph.analyse_batch({"postings_chunk": postings})
    by_id = {item["posting_id"]: item for item in batch_out["batch_results"]}
    assert by_id["p1"]["seniority"] == "senior"
    assert by_id["p1"]["remote_type"] == "remote"
    assert by_id["p2"]["relevant"] is False

    stats_out = graph.stats(
        {
            "postings": postings,
            "batch_results": batch_out["batch_results"],
            "request": {"role": "Data Analyst", "currency": "USD"},
        }
    )
    assert stats_out["stats"]["total_count"] == 1
    assert [p["id"] for p in stats_out["postings"]] == ["p1"]


def test_llm_placeholders_temperature_and_partial_binding(monkeypatch: pytest.MonkeyPatch) -> None:
    assert llm._is_configured("your-google-api-key") is False
    assert llm._is_configured("[YOUR-GOOGLE-API-KEY]") is False
    assert llm._is_configured("AIzaRealKey123") is True

    captured_kwargs: dict[str, Any] = {}

    class FakeGemini:
        def __init__(self, **kwargs: Any) -> None:
            captured_kwargs.update(kwargs)

    monkeypatch.setattr(
        llm,
        "get_settings",
        lambda: SimpleNamespace(
            GOOGLE_API_KEY="AIzaRealKey123",
            GEMINI_MODEL="gemini-3.5-flash-lite",
            OPENAI_API_KEY="",
            OPENAI_FALLBACK_MODEL="gpt-4o-mini",
        ),
    )
    monkeypatch.setattr(llm, "ChatGoogleGenerativeAI", FakeGemini)
    llm._build_primary_llm()
    assert "temperature" not in captured_kwargs

    class BrokenBind:
        def with_structured_output(self, schema: Any) -> Any:
            raise RuntimeError("schema unsupported")

        def bind_tools(self, tools: Any) -> Any:
            raise RuntimeError("tools unsupported")

    class WorkingBind:
        def with_structured_output(self, schema: Any) -> str:
            return "structured-fallback"

        def bind_tools(self, tools: Any) -> str:
            return "tools-fallback"

    monkeypatch.setattr(llm, "_build_primary_llm", lambda: BrokenBind())
    monkeypatch.setattr(llm, "_build_fallback_llm", lambda: WorkingBind())
    assert llm.get_structured_llm(ClarityCheck)._fallback == "structured-fallback"
    assert llm.get_tool_llm([])._fallback == "tools-fallback"


def test_llm_fallback_and_unconfigured_error(monkeypatch: pytest.MonkeyPatch) -> None:
    class FailingPrimary:
        def invoke(self, data: Any, config: Any = None) -> Any:
            raise RuntimeError("gemini quota exceeded")

    class WorkingFallback:
        def invoke(self, data: Any, config: Any = None) -> str:
            return "fallback-ok"

    runnable = llm.FallbackRunnable(FailingPrimary(), WorkingFallback(), label="test")
    assert runnable.invoke("hello") == "fallback-ok"

    monkeypatch.setattr(llm, "_build_primary_llm", lambda: None)
    monkeypatch.setattr(llm, "_build_fallback_llm", lambda: None)
    with pytest.raises(RuntimeError, match="No LLM provider configured"):
        llm.get_structured_llm(ClarityCheck)
