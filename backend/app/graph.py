"""LangGraph workflow for Tallyquill talent market intelligence."""

from __future__ import annotations

import json
import logging
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, Send, interrupt

from app.analytics import (
    canonicalize_skill,
    compute_stats,
    dedupe_postings,
    extract_skills_rule_based,
    filter_relevant_postings,
    verify_brief_numbers,
    assemble_brief,
)
from app.config import get_settings
from app.db import get_user_prefs
from app.llm import get_structured_llm, get_tool_llm
from app.schemas import (
    BatchExtraction,
    Brief,
    BriefDraft,
    ClarityCheck,
    SearchPlan,
    TallyquillState,
)
from app.tools import (
    adzuna_histogram,
    adzuna_history,
    adzuna_search,
    country_from_location,
    fetch_with_cache_fallback,
    fx_convert,
)

logger = logging.getLogger(__name__)

MIN_POSTINGS_NEEDED = 15
MAX_BROADEN_RETRIES = 2
BATCH_CHUNK_SIZE = 100
LLM_EXTRACTION_SUBCHUNK = 25

_VALID_ADZUNA_COUNTRIES = {"us", "in", "gb", "ca", "au", "de", "sg"}
_COUNTRY_ALIASES = {
    "uk": "gb",
    "united kingdom": "gb",
    "great britain": "gb",
    "england": "gb",
    "usa": "us",
    "united states": "us",
    "india": "in",
    "canada": "ca",
    "australia": "au",
    "germany": "de",
    "singapore": "sg",
}
_GENERIC_ROLES = {
    "engineer",
    "developer",
    "programmer",
    "manager",
    "analyst",
    "designer",
    "scientist",
    "architect",
    "consultant",
    "specialist",
    "lead",
    "director",
    "intern",
    "associate",
}
_BROAD_LOCATIONS = {
    "us",
    "usa",
    "united states",
    "india",
    "uk",
    "united kingdom",
    "gb",
    "canada",
    "australia",
    "germany",
    "singapore",
    "europe",
    "apac",
    "emea",
    "global",
    "worldwide",
    "anywhere",
    "texas",
    "california",
    "florida",
    "new york",
    "karnataka",
    "maharashtra",
    "ontario",
}

_pg_pool: Any = None
_pg_checkpointer: Any = None


def normalize_adzuna_country(country: str | None, location: str = "") -> str:
    """Normalize country input (including 'uk' -> 'gb') to a valid Adzuna 2-letter code."""
    try:
        from app.tools import normalize_adzuna_country as _tools_normalize

        return _tools_normalize(country, location)
    except ImportError:
        pass
    raw = str(country or "").strip().lower()
    raw = _COUNTRY_ALIASES.get(raw, raw)
    if raw in _VALID_ADZUNA_COUNTRIES:
        return raw
    inferred = country_from_location(location)
    return inferred if inferred in _VALID_ADZUNA_COUNTRIES else "us"


def _safe_int(value: Any, default: int, min_val: int, max_val: int) -> int:
    """Parse an integer safely and clamp it within [min_val, max_val]."""
    try:
        parsed = int(value) if value is not None and str(value).strip() != "" else default
    except (ValueError, TypeError):
        parsed = default
    return max(min_val, min(parsed, max_val))


def make_checkpointer() -> Any:
    """Return initialized async Postgres checkpointer if ready, else MemorySaver."""
    if _pg_checkpointer is not None:
        return _pg_checkpointer
    return MemorySaver()


async def init_async_checkpointer() -> Any | None:
    """Initialize AsyncPostgresSaver with AsyncConnectionPool when CHECKPOINTER=postgres."""
    global _pg_pool, _pg_checkpointer
    settings = get_settings()
    if settings.CHECKPOINTER.strip().lower() != "postgres":
        return None
    if not settings.DATABASE_URL.strip():
        raise RuntimeError("DATABASE_URL must be set when CHECKPOINTER=postgres")
    if _pg_checkpointer is not None:
        return _pg_checkpointer

    from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
    from psycopg_pool import AsyncConnectionPool

    _pg_pool = AsyncConnectionPool(
        conninfo=settings.DATABASE_URL,
        max_size=10,
        open=False,
        kwargs={"autocommit": True, "prepare_threshold": 0},
    )
    await _pg_pool.open()
    saver = AsyncPostgresSaver(_pg_pool)
    await saver.setup()
    _pg_checkpointer = saver
    return saver


async def close_async_checkpointer() -> None:
    """Close AsyncConnectionPool and clear async checkpointer state."""
    global _pg_pool, _pg_checkpointer
    if _pg_pool is not None:
        await _pg_pool.close()
        _pg_pool = None
    _pg_checkpointer = None


def intake(state: TallyquillState) -> dict[str, Any]:
    """Normalize hiring request and merge long-term user_prefs without overwriting prefs."""
    req = dict(state.get("request") or {})
    user_id = str(state.get("user_id") or "")
    token = state.get("auth_token")
    notes: list[str] = []

    if user_id:
        prefs = get_user_prefs(user_id, token=token)
        applied: list[str] = []
        if not str(req.get("currency") or "").strip() and prefs.get("currency"):
            req["currency"] = prefs["currency"]
            applied.append(f"currency={req['currency']}")
        if not str(req.get("location") or "").strip() and prefs.get("default_location"):
            req["location"] = prefs["default_location"]
            applied.append(f"location={req['location']}")
        if not str(req.get("seniority") or "").strip() and prefs.get("seniority"):
            req["seniority"] = prefs["seniority"]
            applied.append(f"seniority={req['seniority']}")
        if applied:
            notes.append(f"Loaded user_prefs: {', '.join(applied)}")

    if not str(req.get("seniority") or "").strip():
        req["seniority"] = "mid"
    if not str(req.get("remote") or "").strip():
        req["remote"] = "any"
    req["currency"] = str(req.get("currency") or "USD").strip().upper()

    return {
        "request": req,
        "retries": int(state.get("retries") or 0),
        "verify_retries": int(state.get("verify_retries") or 0),
        "verify_feedback": "",
        "served_from_cache": bool(state.get("served_from_cache") or False),
        "errors": list(state.get("errors") or []),
        "answers": list(state.get("answers") or []),
        "run_notes": notes,
    }


def check_clarity(state: TallyquillState) -> dict[str, Any]:
    """Assess whether role and location are specific enough or need clarification."""
    req = state.get("request") or {}
    system_prompt = (
        "You evaluate hiring requests for a talent market intelligence search. "
        "Return is_clear=True ONLY when both the job role is concrete (e.g. 'Data Analyst', "
        "'Backend Engineer') and the location is specific enough to query (a city, metro, or explicit "
        "remote country/region). Return is_clear=False if the role is generic (e.g. 'engineer', "
        "'manager', 'developer' without specialization) or location is missing or overly broad "
        "(e.g. an entire large state/country without a city or remote preference). "
        "When is_clear=False, generate 1 to 3 concise clarifying questions and 2-4 chip "
        "suggestions per question in question_suggestions."
    )
    user_prompt = f"Hiring request JSON:\n{json.dumps(req, ensure_ascii=False)}"
    notes: list[str] = []

    try:
        llm = get_structured_llm(ClarityCheck)
        result: ClarityCheck = llm.invoke(
            [SystemMessage(content=system_prompt), HumanMessage(content=user_prompt)]
        )
    except Exception as exc:
        logger.warning("check_clarity LLM call failed (%s); assuming request is clear", exc)
        notes.append(f"Clarity check skipped due to LLM error ({exc}); proceeding to search plan.")
        return {
            "clarity_ok": True,
            "questions": [],
            "question_suggestions": [],
            "run_notes": notes,
        }

    questions = [str(q).strip() for q in (result.questions or []) if str(q).strip()][:3]
    suggestions = list(result.question_suggestions or [])[:3]
    clarity_ok = bool(result.is_clear) or not questions
    if clarity_ok:
        questions = []
        suggestions = []

    if result.assumptions:
        notes.append(f"Assumptions: {'; '.join(result.assumptions)}")
    if not clarity_ok:
        notes.append(f"Clarification needed ({len(questions)} question(s)).")

    return {
        "clarity_ok": clarity_ok,
        "questions": questions,
        "question_suggestions": suggestions,
        "run_notes": notes,
    }


def route_clarity(state: TallyquillState) -> str:
    """Conditional edge: route to clarify when ambiguous, else plan."""
    if not state.get("clarity_ok", True) and state.get("questions"):
        return "clarify"
    return "plan"


def _is_generic_role(role: str) -> bool:
    cleaned = role.strip().lower()
    if not cleaned:
        return True
    tokens = cleaned.split()
    return len(tokens) == 1 and tokens[0] in _GENERIC_ROLES


def _is_vague_location(location: str) -> bool:
    cleaned = location.strip().lower()
    if not cleaned:
        return True
    return cleaned in _BROAD_LOCATIONS


def _classify_question_target(question: str, role_generic: bool, loc_vague: bool) -> str | None:
    q = question.lower()
    loc_kw = ("location", "city", "metro", "state", "country", "region", "where", "remote")
    role_kw = ("role", "title", "special", "discipline", "type of", "kind of", "focus", "domain")
    has_loc = any(k in q for k in loc_kw)
    has_role = any(k in q for k in role_kw)
    if has_role and not has_loc:
        return "role"
    if has_loc and not has_role:
        return "location"
    if role_generic and not loc_vague:
        return "role"
    if loc_vague and not role_generic:
        return "location"
    return None


def clarify(state: TallyquillState) -> dict[str, Any]:
    """Pause via interrupt() for user clarifying answers without prior side effects."""
    questions = list(state.get("questions") or [])
    suggestions = list(state.get("question_suggestions") or [])
    answer_payload = interrupt(
        {
            "type": "clarify",
            "questions": questions,
            "suggestions": suggestions,
        }
    )

    answers_list: list[str] = []
    req_updates: dict[str, Any] = {}
    if isinstance(answer_payload, dict):
        raw_answers = answer_payload.get("answers", [])
        if isinstance(raw_answers, dict):
            answers_list = [str(raw_answers.get(str(i), "")).strip() for i in range(len(questions))]
        elif isinstance(raw_answers, list):
            answers_list = [str(a).strip() for a in raw_answers]
        elif raw_answers:
            answers_list = [str(raw_answers).strip()]
        for key in ("role", "location", "seniority", "remote", "currency"):
            if key in answer_payload and answer_payload[key]:
                req_updates[key] = answer_payload[key]
    elif isinstance(answer_payload, list):
        answers_list = [str(a).strip() for a in answer_payload]
    elif answer_payload is not None:
        answers_list = [str(answer_payload).strip()]

    orig_req = dict(state.get("request") or {})
    orig_role = str(orig_req.get("role") or "").strip()
    orig_loc = str(orig_req.get("location") or "").strip()
    updated_req = {**orig_req, **req_updates}

    qa_pairs = [
        {
            "question": q,
            "answer": answers_list[idx] if idx < len(answers_list) and answers_list[idx] else "skipped",
        }
        for idx, q in enumerate(questions)
    ]
    if not qa_pairs and answers_list:
        qa_pairs = [{"question": "", "answer": a} for a in answers_list if a]
    existing_clarifications = list(updated_req.get("clarifications") or [])
    existing_clarifications.extend(qa_pairs)
    updated_req["clarifications"] = existing_clarifications

    notes: list[str] = []
    role_generic = _is_generic_role(orig_role)
    loc_vague = _is_vague_location(orig_loc)

    if "role" not in req_updates or "location" not in req_updates:
        for idx, q in enumerate(questions):
            ans = answers_list[idx].strip() if idx < len(answers_list) else ""
            if not ans or ans.lower() == "skipped":
                continue
            target = _classify_question_target(q, role_generic, loc_vague)
            if target == "role" and role_generic and "role" not in req_updates:
                if len(ans.split()) == 1 and orig_role and orig_role.lower() not in ans.lower():
                    updated_req["role"] = f"{ans} {orig_role}"
                else:
                    updated_req["role"] = ans
                role_generic = False
            elif target == "location" and loc_vague and "location" not in req_updates:
                updated_req["location"] = ans
                loc_vague = False

    new_role = str(updated_req.get("role") or "").strip()
    new_loc = str(updated_req.get("location") or "").strip()
    if new_role and new_role != orig_role:
        notes.append(f"Refined role from '{orig_role or '(empty)'}' to '{new_role}' via clarification.")
    if new_loc and new_loc != orig_loc:
        notes.append(f"Refined location from '{orig_loc or '(empty)'}' to '{new_loc}' via clarification.")

    pairs = [
        f"{q} -> {answers_list[idx] if idx < len(answers_list) else 'skipped'}"
        for idx, q in enumerate(questions)
    ]
    qa_note = f"Clarifying Q&A: {' | '.join(pairs)}" if pairs else "Clarifying Q&A: provided"
    notes.append(qa_note)

    return {
        "answers": answers_list,
        "request": updated_req,
        "run_notes": notes,
    }


def plan(state: TallyquillState) -> dict[str, Any]:
    """Generate a structured search plan with title variants and Adzuna country."""
    req = state.get("request") or {}
    llm = get_structured_llm(SearchPlan)
    system_prompt = (
        "Create a job-market search plan for Adzuna. Provide 2 to 4 relevant title variants in "
        "'titles' (incorporating any user clarifications), clean 'location', 2-letter lowercase "
        "'country' code (us, in, gb, ca, au, de, sg), 'date_range_days' (default 30), and "
        "'target_n' (default 50). Always set approved=False."
    )
    user_prompt = f"Hiring request & clarifications:\n{json.dumps(req, ensure_ascii=False)}"
    plan_obj: SearchPlan = llm.invoke(
        [SystemMessage(content=system_prompt), HumanMessage(content=user_prompt)]
    )

    location = (plan_obj.location or req.get("location") or "").strip()
    country = normalize_adzuna_country(plan_obj.country, location)
    titles = [t.strip() for t in (plan_obj.titles or []) if t and t.strip()]
    if not titles and req.get("role"):
        titles = [str(req["role"]).strip()]

    plan_dict = SearchPlan(
        titles=titles[:5],
        location=location,
        country=country,
        date_range_days=_safe_int(plan_obj.date_range_days, 30, 7, 90),
        target_n=_safe_int(plan_obj.target_n, 50, 20, 150),
        approved=False,
    ).model_dump()

    note = (
        f"Search plan drafted: titles={plan_dict['titles']}, "
        f"location='{plan_dict['location']}' ({plan_dict['country']}), "
        f"window={plan_dict['date_range_days']}d"
    )
    return {"plan": plan_dict, "run_notes": [note]}


def plan_approval(state: TallyquillState) -> dict[str, Any]:
    """Pause via interrupt() so the user can review or edit search titles/params."""
    current_plan = dict(state.get("plan") or {})
    approval = interrupt(
        {
            "type": "plan_approval",
            "plan": current_plan,
        }
    )

    updated = dict(current_plan)
    plan_payload = (
        approval.get("plan")
        if isinstance(approval, dict) and isinstance(approval.get("plan"), dict)
        else approval
    )
    if isinstance(plan_payload, dict):
        if isinstance(plan_payload.get("titles"), list):
            cleaned_titles = [str(t).strip() for t in plan_payload["titles"] if str(t).strip()]
            if cleaned_titles:
                updated["titles"] = cleaned_titles
        if plan_payload.get("location") is not None and str(plan_payload.get("location")).strip():
            updated["location"] = str(plan_payload["location"]).strip()
        if plan_payload.get("country"):
            updated["country"] = normalize_adzuna_country(
                str(plan_payload["country"]), str(updated.get("location") or "")
            )
        if "date_range_days" in plan_payload and plan_payload["date_range_days"] is not None:
            current_days = _safe_int(updated.get("date_range_days"), 30, 7, 90)
            updated["date_range_days"] = _safe_int(
                plan_payload["date_range_days"], current_days, 7, 90
            )
        if "target_n" in plan_payload and plan_payload["target_n"] is not None:
            current_target = _safe_int(updated.get("target_n"), 50, 20, 150)
            updated["target_n"] = _safe_int(plan_payload["target_n"], current_target, 20, 150)

    updated["country"] = normalize_adzuna_country(
        updated.get("country"), str(updated.get("location") or "")
    )
    updated["date_range_days"] = _safe_int(updated.get("date_range_days"), 30, 7, 90)
    updated["target_n"] = _safe_int(updated.get("target_n"), 50, 20, 150)
    updated["approved"] = True
    note = (
        f"Plan approved: titles={updated.get('titles', [])}, "
        f"location='{updated.get('location', '')}' ({updated.get('country', 'us')}), "
        f"window={updated.get('date_range_days', 30)}d"
    )
    return {"plan": updated, "run_notes": [note]}


def fetch(state: TallyquillState) -> dict[str, Any]:
    """Let tool-bound LLM select Adzuna tool calls, execute with cache fallback, and dedupe."""
    plan_data = state.get("plan") or {}
    titles = list(plan_data.get("titles") or [])
    location = str(plan_data.get("location") or "")
    country = normalize_adzuna_country(plan_data.get("country"), location)
    days = _safe_int(plan_data.get("date_range_days"), 30, 7, 90)
    target_n = _safe_int(plan_data.get("target_n"), 50, 20, 150)
    pages_per_title = max(1, min(2, (target_n + 49) // 50))
    retries = int(state.get("retries") or 0)
    is_broaden_retry = retries > 0

    notes: list[str] = []
    tool_calls: list[dict[str, Any]] = []
    system_prompt = (
        "You are fetching job postings for a talent market brief. "
        "Call `adzuna_search` once for each planned title variant using the approved location, "
        "country, max_days_old, and pages."
    )
    user_prompt = (
        f"Approved plan: titles={titles}, where='{location}', country='{country}', "
        f"max_days_old={days}, pages={pages_per_title}."
    )
    try:
        tool_llm = get_tool_llm([adzuna_search, adzuna_histogram, adzuna_history, fx_convert])
        ai_msg = tool_llm.invoke([SystemMessage(content=system_prompt), HumanMessage(content=user_prompt)])
        tool_calls = list(getattr(ai_msg, "tool_calls", None) or [])
    except Exception as exc:
        logger.warning("tool_llm.invoke failed in fetch (%s); using deterministic titles loop", exc)
        notes.append(f"Tool planner fallback used due to LLM error ({exc}).")

    search_calls = [tc for tc in tool_calls if tc.get("name") == "adzuna_search"]
    if not search_calls:
        for title in titles or [str((state.get("request") or {}).get("role") or "")]:
            if title:
                tool_calls.append(
                    {
                        "name": "adzuna_search",
                        "args": {
                            "what": title,
                            "where": location,
                            "country": country,
                            "pages": pages_per_title,
                            "max_days_old": days,
                        },
                    }
                )

    raw_collected: list[dict[str, Any]] = []
    # Preserve prior raw postings across broaden retries so earlier matches aren't lost
    if is_broaden_retry and state.get("raw_postings"):
        raw_collected.extend(state.get("raw_postings") or [])

    used_cache = bool(state.get("served_from_cache", False))
    errors = list(state.get("errors") or [])
    user_id = state.get("user_id")
    token = state.get("auth_token")

    tool_map = {
        "adzuna_histogram": adzuna_histogram,
        "adzuna_history": adzuna_history,
        "fx_convert": fx_convert,
    }

    for call in tool_calls:
        name = call.get("name")
        args = dict(call.get("args") or {})
        if name == "adzuna_search":
            if is_broaden_retry:
                call_where = location
                call_country = country
                call_days = days
            else:
                call_where = str(args.get("where", location) if args.get("where") is not None else location)
                call_country = normalize_adzuna_country(args.get("country") or country, call_where or location)
                call_days = _safe_int(args.get("max_days_old"), days, 7, 90)
            call_pages = _safe_int(args.get("pages"), pages_per_title, 1, 5)
            res = fetch_with_cache_fallback(
                what=str(args.get("what") or ""),
                where=call_where,
                country=call_country,
                pages=call_pages,
                max_days_old=call_days,
                user_id=user_id,
                token=token,
            )
            raw_collected.extend(res.get("postings") or [])
            if res.get("from_cache"):
                used_cache = True
            if res.get("error"):
                errors.append(f"adzuna_search({args.get('what')}): {res['error']}")
        elif name in tool_map:
            try:
                tool_res = tool_map[name].invoke(args)
                if isinstance(tool_res, dict):
                    if name == "adzuna_histogram" and tool_res.get("histogram"):
                        hist = tool_res["histogram"]
                        notes.append(
                            f"Adzuna salary histogram retrieved ({len(hist)} salary buckets, country={tool_res.get('country', country)})."
                        )
                    elif name == "adzuna_history" and tool_res.get("month"):
                        months = tool_res["month"]
                        sorted_months = sorted(months.items())
                        latest = f"{sorted_months[-1][0]}={sorted_months[-1][1]}" if sorted_months else ""
                        notes.append(
                            f"Adzuna salary history retrieved ({len(months)} months{f', latest {latest}' if latest else ''})."
                        )
                    elif tool_res.get("error"):
                        errors.append(f"{name}: {tool_res['error']}")
            except Exception as exc:
                errors.append(f"{name}: {exc}")

    deduped = dedupe_postings(raw_collected)
    notes.append(
        f"Fetched {len(raw_collected)} postings; dedupe (id -> normalized title/company/city) kept {len(deduped)}."
    )
    if used_cache:
        notes.append("CACHE: served from cache; confidence lowered by one tier.")

    return {
        "raw_postings": deduped,
        "served_from_cache": used_cache,
        "errors": errors,
        "run_notes": notes,
    }


def filter_rel(state: TallyquillState) -> dict[str, Any]:
    """Filter deduped postings for relevance to the requested role and planned titles."""
    raw = list(state.get("raw_postings") or [])
    req = state.get("request") or {}
    plan_data = state.get("plan") or {}
    filtered = filter_relevant_postings(
        raw,
        list(plan_data.get("titles") or []),
        str(req.get("role") or ""),
    )
    return {
        "postings": filtered,
        "run_notes": [f"Relevance filter kept {len(filtered)} of {len(raw)} postings."],
    }


def route_enough(state: TallyquillState) -> str | list[Send]:
    """Conditional edge: broaden up to 2 retries if too few postings, else fan out batches."""
    postings = list(state.get("postings") or [])
    retries = int(state.get("retries") or 0)
    if len(postings) < MIN_POSTINGS_NEEDED and retries < MAX_BROADEN_RETRIES:
        return "broaden"

    req = state.get("request") or {}
    if len(postings) > 200:
        chunks = [postings[i : i + BATCH_CHUNK_SIZE] for i in range(0, len(postings), BATCH_CHUNK_SIZE)]
        total = len(chunks)
        return [
            Send(
                "analyse_batch",
                {
                    "postings_chunk": chunk,
                    "batch_index": idx,
                    "total_batches": total,
                    "request": req,
                },
            )
            for idx, chunk in enumerate(chunks)
        ]

    return [
        Send(
            "analyse_batch",
            {
                "postings_chunk": postings,
                "batch_index": 0,
                "total_batches": 1,
                "request": req,
            },
        )
    ]


def broaden(state: TallyquillState) -> dict[str, Any]:
    """Widen date window, location scope, and title variants when postings are sparse."""
    retries = int(state.get("retries") or 0) + 1
    plan_data = dict(state.get("plan") or {})
    req = state.get("request") or {}

    old_days = int(plan_data.get("date_range_days") or 30)
    new_days = min(90, old_days + 30)
    plan_data["date_range_days"] = new_days

    old_loc = str(plan_data.get("location") or "")
    if retries == 1:
        role = str(req.get("role") or "").strip()
        titles = list(plan_data.get("titles") or [])
        if role and role not in titles:
            titles.append(role)
        plan_data["titles"] = titles
        if "," in old_loc:
            plan_data["location"] = old_loc.split(",")[-1].strip()
    else:
        # Second retry: drop city/state filter so Adzuna searches country-wide
        plan_data["location"] = ""

    note = (
        f"Broadened search (retry {retries}/{MAX_BROADEN_RETRIES}): "
        f"window={new_days}d, location='{plan_data['location'] or 'country-wide'}'."
    )
    return {"retries": retries, "plan": plan_data, "run_notes": [note]}


def _rule_based_extraction(posting: dict[str, Any]) -> dict[str, Any]:
    title = str(posting.get("title") or "")
    desc = str(posting.get("description") or "")
    loc = str(posting.get("location") or "")
    blob = f"{title}\n{desc}".lower()

    if "hybrid" in blob or "hybrid" in loc.lower():
        remote_type = "hybrid"
    elif "remote" in blob or "work from home" in blob or "remote" in loc.lower():
        remote_type = "remote"
    else:
        remote_type = "onsite"

    tl = title.lower()
    if any(k in tl for k in ("principal", "staff", "director", "head", "lead", "vp")):
        seniority = "lead"
    elif any(k in tl for k in ("senior", "sr.", "sr ", "iii")):
        seniority = "senior"
    elif any(k in tl for k in ("junior", "jr.", "jr ", "entry", "intern", "graduate", "associate")):
        seniority = "junior"
    else:
        seniority = "mid"

    return {
        "posting_id": str(posting.get("id") or ""),
        "relevant": True,
        "skills": extract_skills_rule_based(f"{title}\n{desc}"),
        "seniority": seniority,
        "remote_type": remote_type,
    }


def analyse_batch(state: dict[str, Any]) -> dict[str, Any]:
    """Extract skills, seniority, and remote type for a batch of postings."""
    chunk: list[dict[str, Any]] = list(state.get("postings_chunk") or state.get("postings") or [])
    if not chunk:
        return {"batch_results": []}

    extracted_by_id: dict[str, dict[str, Any]] = {}
    llm = None
    try:
        llm = get_structured_llm(BatchExtraction)
    except Exception as exc:
        logger.info("Using rule-based batch extraction fallback: %s", exc)

    if llm is not None:
        for start in range(0, len(chunk), LLM_EXTRACTION_SUBCHUNK):
            sub = chunk[start : start + LLM_EXTRACTION_SUBCHUNK]
            compact = [
                {
                    "id": str(p.get("id") or ""),
                    "title": str(p.get("title") or ""),
                    "location": str(p.get("location") or ""),
                    "description": str(p.get("description") or "")[:350],
                }
                for p in sub
            ]
            try:
                res: BatchExtraction = llm.invoke(
                    [
                        SystemMessage(
                            content=(
                                "Extract canonical technical/domain skills, seniority "
                                "(junior/mid/senior/lead), and remote_type (remote/hybrid/onsite) "
                                "for each posting."
                            )
                        ),
                        HumanMessage(content=json.dumps(compact, ensure_ascii=False)),
                    ]
                )
                for item in res.items:
                    skills = [
                        canon
                        for canon in (canonicalize_skill(s) for s in item.skills)
                        if canon
                    ]
                    extracted_by_id[item.posting_id] = {
                        "posting_id": item.posting_id,
                        "relevant": item.relevant,
                        "skills": skills,
                        "seniority": item.seniority,
                        "remote_type": item.remote_type,
                    }
            except Exception as exc:
                logger.warning("LLM batch extraction subchunk failed (%s); falling back to rules", exc)

    results: list[dict[str, Any]] = []
    for posting in chunk:
        pid = str(posting.get("id") or "")
        rule_item = _rule_based_extraction(posting)
        llm_item = extracted_by_id.get(pid)
        if llm_item:
            merged_skills = list(dict.fromkeys([*llm_item["skills"], *rule_item["skills"]]))
            llm_sen = str(llm_item.get("seniority") or "").strip().lower()
            llm_rem = str(llm_item.get("remote_type") or "").strip().lower()
            seniority = llm_sen if llm_sen and llm_sen != "mid" else rule_item["seniority"]
            remote_type = llm_rem if llm_rem and llm_rem != "onsite" else rule_item["remote_type"]
            results.append(
                {
                    "posting_id": pid,
                    "relevant": bool(llm_item.get("relevant", True)),
                    "skills": merged_skills,
                    "seniority": seniority,
                    "remote_type": remote_type,
                }
            )
        else:
            results.append(rule_item)

    return {"batch_results": results}


def stats(state: TallyquillState) -> dict[str, Any]:
    """Compute all numeric metrics, salary quantiles, skill counts, and outlook in Python."""
    postings = list(state.get("postings") or [])
    batch_results = list(state.get("batch_results") or [])
    req = state.get("request") or {}
    served_from_cache = bool(state.get("served_from_cache", False))

    extra_notes: list[str] = []
    irrelevant_ids = {
        str(item.get("posting_id") or "").strip()
        for item in batch_results
        if item.get("relevant") is False and str(item.get("posting_id") or "").strip()
    }
    relevant_postings = [
        p for p in postings if str(p.get("id") or "").strip() not in irrelevant_ids
    ]
    relevant_batch = [b for b in batch_results if b.get("relevant") is not False]

    if irrelevant_ids and postings and not relevant_postings:
        extra_notes.append(
            "Batch relevance marked all postings irrelevant; retained filtered postings as safe fallback."
        )
        effective_postings = postings
        effective_batch = batch_results
    else:
        if len(relevant_postings) < len(postings):
            excluded = len(postings) - len(relevant_postings)
            extra_notes.append(f"Excluded {excluded} posting(s) marked irrelevant during extraction.")
        effective_postings = relevant_postings
        effective_batch = relevant_batch

    computed = compute_stats(
        effective_postings,
        effective_batch,
        req,
        served_from_cache=served_from_cache,
    )
    sal = computed.get("salary", {})
    note = (
        f"Stats computed in Python: n={computed.get('total_count', 0)}, "
        f"disclosed={sal.get('disclosed_count', 0)} ({sal.get('disclosure_pct', 0)}%), "
        f"predicted_excluded={sal.get('predicted_excluded_count', 0)}, "
        f"outlook={computed.get('outlook', {}).get('label', 'Competitive')}."
    )
    return {
        "postings": effective_postings,
        "stats": computed,
        "run_notes": [*extra_notes, note],
    }


def brief(state: TallyquillState) -> dict[str, Any]:
    """Generate prose via BriefDraft and assemble the deterministic Brief."""
    req = state.get("request") or {}
    computed = state.get("stats") or {}
    postings = list(state.get("postings") or [])
    notes = list(state.get("run_notes") or [])
    retries = int(state.get("retries") or 0)
    served_from_cache = bool(state.get("served_from_cache", False))
    feedback = str(state.get("verify_feedback") or "")

    evidence_slice = [
        {
            "id": str(p.get("id") or ""),
            "title": p.get("title", ""),
            "company": p.get("company", ""),
            "location": p.get("location", ""),
            "salary_min": p.get("salary_min"),
            "salary_max": p.get("salary_max"),
            "salary_is_predicted": p.get("salary_is_predicted", "0"),
        }
        for p in postings[:60]
    ]

    llm = get_structured_llm(BriefDraft)
    system_prompt = (
        "Write a grounded talent market brief from the computed Python stats and evidence postings. "
        "NEVER invent numbers or statistics not present in `stats`. "
        "Each insight_draft must cite real `posting_ids` from `evidence_postings` and provide an "
        "estimated `agreement_pct` (0.0-1.0). "
        "Provide 2-4 `recommended_titles`, a concise `jd_opener`, and a 1-line `outlook_reason` "
        "explaining the pre-computed outlook label."
    )
    if retries >= MAX_BROADEN_RETRIES and len(postings) < MIN_POSTINGS_NEEDED:
        system_prompt += (
            " Note clearly in `summary` that the search was broadened twice and market volume "
            "remained limited."
        )
    if feedback:
        system_prompt += f"\nFix these verification issues from the previous draft: {feedback}"

    payload = {
        "request": req,
        "stats": computed,
        "evidence_postings": evidence_slice,
        "retries": retries,
        "served_from_cache": served_from_cache,
    }
    draft: BriefDraft = llm.invoke(
        [
            SystemMessage(content=system_prompt),
            HumanMessage(content=json.dumps(payload, ensure_ascii=False)),
        ]
    )

    if retries >= MAX_BROADEN_RETRIES and len(postings) < MIN_POSTINGS_NEEDED:
        broaden_msg = (
            f"Search broadened {MAX_BROADEN_RETRIES} times; only {len(postings)} relevant postings matched."
        )
        if broaden_msg not in notes:
            notes.append(broaden_msg)
        if "broadened" not in draft.summary.lower():
            draft = draft.model_copy(update={"summary": f"{draft.summary} ({broaden_msg})"})

    assembled = assemble_brief(
        draft=draft,
        stats=computed,
        postings=postings,
        run_notes=notes,
        served_from_cache=served_from_cache,
    )
    return {"brief": assembled.model_dump()}


def verify(state: TallyquillState) -> dict[str, Any]:
    """Re-check every number and confidence tier in the brief against computed stats."""
    brief_dict = state.get("brief") or {}
    computed = state.get("stats") or {}
    verify_retries = int(state.get("verify_retries") or 0)

    brief_obj = Brief.model_validate(brief_dict)
    issues = verify_brief_numbers(brief_obj, computed)

    if issues and verify_retries < 1:
        feedback = "; ".join(issues)
        return {
            "verify_retries": verify_retries + 1,
            "verify_feedback": feedback,
            "run_notes": [f"Verify flagged discrepancy (retrying brief): {feedback}"],
        }

    status_note = (
        "Verify passed: all brief numbers match computed stats."
        if not issues
        else f"Verify completed after max 1 retry ({len(issues)} residual note(s))."
    )
    updated_brief = dict(brief_dict)
    brief_notes = list(updated_brief.get("run_notes") or [])
    if status_note not in brief_notes:
        brief_notes.append(status_note)
    updated_brief["run_notes"] = brief_notes
    return {
        "brief": updated_brief,
        "verify_feedback": "",
        "run_notes": [status_note],
    }


def route_verify(state: TallyquillState) -> str:
    """Conditional edge: retry brief once on verification mismatch, else finish."""
    if state.get("verify_feedback") and int(state.get("verify_retries") or 0) <= 1:
        return "brief"
    return "end"


def build_graph(checkpointer: Any | None = None):
    """Build and compile the Tallyquill LangGraph StateGraph."""
    g = StateGraph(TallyquillState)

    g.add_node("intake", intake)
    g.add_node("check_clarity", check_clarity)
    g.add_node("clarify", clarify)
    g.add_node("plan", plan)
    g.add_node("plan_approval", plan_approval)
    g.add_node("fetch", fetch)
    g.add_node("filter_rel", filter_rel)
    g.add_node("broaden", broaden)
    g.add_node("analyse_batch", analyse_batch)
    g.add_node("stats", stats)
    g.add_node("brief", brief)
    g.add_node("verify", verify)

    g.add_edge(START, "intake")
    g.add_edge("intake", "check_clarity")
    g.add_conditional_edges("check_clarity", route_clarity, ["clarify", "plan"])
    g.add_edge("clarify", "plan")
    g.add_edge("plan", "plan_approval")
    g.add_edge("plan_approval", "fetch")
    g.add_edge("fetch", "filter_rel")
    g.add_conditional_edges("filter_rel", route_enough, ["broaden", "analyse_batch"])
    g.add_edge("broaden", "fetch")
    g.add_edge("analyse_batch", "stats")
    g.add_edge("stats", "brief")
    g.add_edge("brief", "verify")
    g.add_conditional_edges("verify", route_verify, {"brief": "brief", "end": END})

    cp = checkpointer if checkpointer is not None else make_checkpointer()
    return g.compile(checkpointer=cp)


app_graph = build_graph()


def set_app_graph(compiled_graph: Any) -> Any:
    """Replace the module-level compiled graph (e.g. after async checkpointer setup)."""
    global app_graph
    app_graph = compiled_graph
    return app_graph
