"""FastAPI HTTP and SSE server for Tallyquill."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import json
import logging
from typing import Any, AsyncGenerator
from uuid import uuid4

from fastapi import Depends, FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from langgraph.types import Command
from pydantic import BaseModel, Field

from app.analytics import render_brief_markdown
from app.config import get_settings
from app.db import (
    AuthUser,
    create_run_record,
    get_current_user,
    get_run_record,
    get_user_prefs,
    list_runs_record,
    save_brief_record,
    update_run_record,
    upsert_user_prefs,
)
from app.graph import app_graph
from app.schemas import Brief, HiringRequest

logger = logging.getLogger(__name__)

settings = get_settings()

app = FastAPI(title="Tallyquill API", version="1.0.0")

cors_origins = [o.strip() for o in settings.CORS_ORIGINS.split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins or ["http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Local fallback stores when Supabase env vars are not configured in dev/test
_LOCAL_RUNS: dict[str, dict[str, Any]] = {}
_LOCAL_PREFS: dict[str, dict[str, Any]] = {}


class ResumeRequest(BaseModel):
    resume: Any = Field(default_factory=dict)


class PrefsUpdate(BaseModel):
    currency: str | None = None
    default_location: str | None = None
    seniority: str | None = None


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sse_event(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"


def _extract_interrupt_value(raw_interrupt: Any) -> Any:
    if isinstance(raw_interrupt, (list, tuple)) and raw_interrupt:
        first = raw_interrupt[0]
        return getattr(first, "value", first)
    return getattr(raw_interrupt, "value", raw_interrupt)


def _pending_interrupt_from_snapshot(snapshot: Any) -> Any | None:
    if snapshot is None:
        return None
    for task in getattr(snapshot, "tasks", None) or ():
        interrupts = getattr(task, "interrupts", None) or ()
        if interrupts:
            return _extract_interrupt_value(interrupts)
    return None


def _summarize_node_output(node: str, output: dict[str, Any]) -> dict[str, Any]:
    summary: dict[str, Any] = {}
    if "clarity_ok" in output:
        summary["clarity_ok"] = output["clarity_ok"]
    if "plan" in output and isinstance(output["plan"], dict):
        summary["plan"] = output["plan"]
    if "raw_postings" in output:
        summary["raw_count"] = len(output["raw_postings"] or [])
    if "postings" in output:
        summary["postings_count"] = len(output["postings"] or [])
    if "retries" in output:
        summary["retries"] = output["retries"]
    if "batch_results" in output:
        summary["batch_count"] = len(output["batch_results"] or [])
    if "served_from_cache" in output:
        summary["served_from_cache"] = output["served_from_cache"]
    if "stats" in output and isinstance(output["stats"], dict):
        summary["outlook"] = output["stats"].get("outlook")
        summary["total_count"] = output["stats"].get("total_count")
    if "verify_retries" in output:
        summary["verify_retries"] = output["verify_retries"]
    return summary


def _append_local_log(run_id: str, node: str, message: str, level: str = "info") -> None:
    if run_id in _LOCAL_RUNS:
        logs = _LOCAL_RUNS[run_id].setdefault("logs", [])
        logs.append(
            {
                "id": f"{len(logs)}-{uuid4().hex[:6]}",
                "timestamp": _utc_now(),
                "node": node,
                "message": message,
                "level": level,
            }
        )


def _persist_local_run(run_id: str, **fields: Any) -> None:
    if run_id in _LOCAL_RUNS:
        _LOCAL_RUNS[run_id].update(fields)
        _LOCAL_RUNS[run_id]["updated_at"] = _utc_now()


async def _stream_graph_execution(
    run_id: str,
    thread_id: str,
    user: AuthUser,
    graph_input: Any,
    initial_request: dict[str, Any],
    emit_run_started: bool = False,
) -> AsyncGenerator[str, None]:
    config = {"configurable": {"thread_id": thread_id}}
    if emit_run_started:
        yield _sse_event(
            "run_started",
            {"run_id": run_id, "thread_id": thread_id, "request": initial_request},
        )

    paused_payload: Any = None
    try:
        async for chunk in app_graph.astream(graph_input, config=config, stream_mode="updates"):
            if not isinstance(chunk, dict):
                continue

            if "__interrupt__" in chunk:
                paused_payload = _extract_interrupt_value(chunk["__interrupt__"])
                break

            for node_name, node_output in chunk.items():
                if str(node_name).startswith("__"):
                    continue
                output_dict = node_output if isinstance(node_output, dict) else {}
                yield _sse_event("node_start", {"run_id": run_id, "node": node_name})

                for note in output_dict.get("run_notes") or []:
                    _append_local_log(run_id, node_name, str(note), "info")
                    yield _sse_event(
                        "log",
                        {
                            "run_id": run_id,
                            "node": node_name,
                            "message": str(note),
                            "ts": _utc_now(),
                            "timestamp": _utc_now(),
                        },
                    )
                for err in output_dict.get("errors") or []:
                    _append_local_log(run_id, node_name, str(err), "warn")
                    yield _sse_event(
                        "log",
                        {
                            "run_id": run_id,
                            "node": node_name,
                            "level": "warn",
                            "message": str(err),
                            "ts": _utc_now(),
                            "timestamp": _utc_now(),
                        },
                    )

                yield _sse_event(
                    "node_end",
                    {
                        "run_id": run_id,
                        "node": node_name,
                        "summary": _summarize_node_output(node_name, output_dict),
                    },
                )
            await asyncio.sleep(0)

        snapshot = await app_graph.aget_state(config)
        if paused_payload is None:
            paused_payload = _pending_interrupt_from_snapshot(snapshot)

        if paused_payload is not None:
            update_run_record(run_id=run_id, status="paused", token=user.token)
            _persist_local_run(run_id, status="paused")
            interrupt_data = (
                {"run_id": run_id, "thread_id": thread_id, **paused_payload}
                if isinstance(paused_payload, dict)
                else {"run_id": run_id, "thread_id": thread_id, "payload": paused_payload}
            )
            yield _sse_event("interrupt", interrupt_data)
            return

        values = getattr(snapshot, "values", {}) or {}
        brief_dict = values.get("brief")
        stats_dict = values.get("stats") or {}
        run_notes = values.get("run_notes") or []
        final_request = values.get("request") or initial_request

        if not brief_dict:
            raise RuntimeError("Graph completed without generating a brief")

        brief_obj = Brief.model_validate(brief_dict)
        brief_md = render_brief_markdown(brief_obj, final_request)

        update_run_record(
            run_id=run_id,
            status="completed",
            token=user.token,
            outlook_label=brief_obj.outlook.label,
            request_override=final_request,
        )
        save_brief_record(
            run_id=run_id,
            user_id=user.user_id,
            brief_json=brief_dict,
            brief_md=brief_md,
            token=user.token,
        )
        _persist_local_run(
            run_id,
            status="completed",
            outlook_label=brief_obj.outlook.label,
            request=final_request,
            brief_json=brief_dict,
            brief_md=brief_md,
            stats=stats_dict,
            run_notes=run_notes,
        )

        yield _sse_event(
            "complete",
            {
                "run_id": run_id,
                "status": "completed",
                "brief": brief_dict,
                "stats": stats_dict,
                "run_notes": run_notes,
            },
        )
    except Exception as exc:
        logger.exception("Run %s failed", run_id)
        update_run_record(run_id=run_id, status="failed", token=user.token)
        _persist_local_run(run_id, status="failed", error=str(exc))
        yield _sse_event("error", {"run_id": run_id, "message": str(exc)})


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "checkpointer": settings.CHECKPOINTER}


@app.post("/runs")
async def create_run(
    req: HiringRequest,
    user: AuthUser = Depends(get_current_user),
) -> StreamingResponse:
    run_id = str(uuid4())
    thread_id = f"thread_{run_id}"
    req_dict = req.model_dump()

    create_run_record(
        run_id=run_id,
        user_id=user.user_id,
        request=req_dict,
        thread_id=thread_id,
        token=user.token,
    )
    _LOCAL_RUNS[run_id] = {
        "id": run_id,
        "user_id": user.user_id,
        "request": req_dict,
        "status": "running",
        "thread_id": thread_id,
        "outlook_label": None,
        "created_at": _utc_now(),
        "updated_at": _utc_now(),
    }

    initial_state = {
        "user_id": user.user_id,
        "run_id": run_id,
        "auth_token": user.token,
        "request": req_dict,
    }

    return StreamingResponse(
        _stream_graph_execution(
            run_id=run_id,
            thread_id=thread_id,
            user=user,
            graph_input=initial_state,
            initial_request=req_dict,
            emit_run_started=True,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/runs/{run_id}/resume")
async def resume_run(
    run_id: str,
    body: ResumeRequest,
    user: AuthUser = Depends(get_current_user),
) -> StreamingResponse:
    run = get_run_record(run_id, user.user_id, token=user.token)
    if run is None:
        local = _LOCAL_RUNS.get(run_id)
        if local and local.get("user_id") == user.user_id:
            run = local
    if run is None:
        raise HTTPException(status_code=404, detail="Run not found")

    thread_id = str(run.get("thread_id") or f"thread_{run_id}")
    update_run_record(run_id=run_id, status="running", token=user.token)
    _persist_local_run(run_id, status="running")

    return StreamingResponse(
        _stream_graph_execution(
            run_id=run_id,
            thread_id=thread_id,
            user=user,
            graph_input=Command(resume=body.resume),
            initial_request=run.get("request") or {},
            emit_run_started=False,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/runs")
def list_runs(user: AuthUser = Depends(get_current_user)) -> list[dict[str, Any]]:
    rows = list_runs_record(user.user_id, token=user.token)
    if rows:
        return rows
    local_rows = [r for r in _LOCAL_RUNS.values() if r.get("user_id") == user.user_id]
    local_rows.sort(key=lambda r: r.get("created_at", ""), reverse=True)
    return local_rows


@app.get("/runs/{run_id}")
async def get_run(run_id: str, user: AuthUser = Depends(get_current_user)) -> dict[str, Any]:
    run = get_run_record(run_id, user.user_id, token=user.token)
    if run is None:
        local = _LOCAL_RUNS.get(run_id)
        if local and local.get("user_id") == user.user_id:
            run = dict(local)
    if run is None:
        raise HTTPException(status_code=404, detail="Run not found")

    thread_id = str(run.get("thread_id") or f"thread_{run_id}")
    snapshot = None
    try:
        snapshot = await app_graph.aget_state({"configurable": {"thread_id": thread_id}})
    except Exception:
        snapshot = None

    values = getattr(snapshot, "values", {}) or {}
    pending_interrupt = _pending_interrupt_from_snapshot(snapshot)

    brief_json = run.get("brief_json") or values.get("brief")
    stats_data = dict(run.get("stats") or values.get("stats") or {})
    if values.get("raw_postings") and "deduped_count" not in stats_data:
        stats_data["deduped_count"] = len(values.get("raw_postings") or [])
    if values.get("postings") and "filtered_count" not in stats_data:
        stats_data["filtered_count"] = len(values.get("postings") or [])
    elif brief_json and isinstance(brief_json, dict) and "filtered_count" not in stats_data:
        stats_data["filtered_count"] = (brief_json.get("salary") or {}).get("total_count")
    run_notes = run.get("run_notes") or values.get("run_notes") or []

    return {
        "id": run.get("id", run_id),
        "user_id": run.get("user_id", user.user_id),
        "status": run.get("status"),
        "thread_id": thread_id,
        "request": values.get("request") or run.get("request") or {},
        "outlook_label": run.get("outlook_label"),
        "created_at": run.get("created_at"),
        "updated_at": run.get("updated_at"),
        "plan": values.get("plan"),
        "questions": values.get("questions"),
        "stats": stats_data,
        "run_notes": run_notes,
        "brief": brief_json,
        "interrupt": pending_interrupt,
        "current_interrupt": pending_interrupt,
        "logs": run.get("logs") or [],
    }


@app.get("/runs/{run_id}/brief.md")
async def export_brief_markdown(
    run_id: str,
    user: AuthUser = Depends(get_current_user),
) -> Response:
    run = get_run_record(run_id, user.user_id, token=user.token)
    if run is None:
        local = _LOCAL_RUNS.get(run_id)
        if local and local.get("user_id") == user.user_id:
            run = local
    if run is None:
        raise HTTPException(status_code=404, detail="Run not found")

    brief_md = run.get("brief_md")
    if not brief_md:
        brief_json = run.get("brief_json")
        if not brief_json:
            thread_id = str(run.get("thread_id") or f"thread_{run_id}")
            try:
                snapshot = await app_graph.aget_state({"configurable": {"thread_id": thread_id}})
                brief_json = (getattr(snapshot, "values", {}) or {}).get("brief")
            except Exception:
                brief_json = None
        if not brief_json:
            raise HTTPException(status_code=404, detail="Brief not ready for this run")
        brief_obj = Brief.model_validate(brief_json)
        brief_md = render_brief_markdown(brief_obj, run.get("request") or {})

    return Response(
        content=brief_md,
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="tallyquill-{run_id}.md"'},
    )


@app.get("/prefs")
def read_prefs(user: AuthUser = Depends(get_current_user)) -> dict[str, Any]:
    prefs = get_user_prefs(user.user_id, token=user.token)
    if user.user_id in _LOCAL_PREFS:
        return {**prefs, **_LOCAL_PREFS[user.user_id]}
    return prefs


@app.put("/prefs")
def update_prefs(
    body: PrefsUpdate,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    current = read_prefs(user)
    updated = {
        "user_id": user.user_id,
        "currency": (body.currency or current.get("currency") or "USD").strip().upper(),
        "default_location": (
            body.default_location
            if body.default_location is not None
            else current.get("default_location", "")
        ),
        "seniority": (body.seniority or current.get("seniority") or "mid").strip().lower(),
    }
    _LOCAL_PREFS[user.user_id] = updated
    saved = upsert_user_prefs(user.user_id, updated, token=user.token)
    return saved if saved else updated
