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
