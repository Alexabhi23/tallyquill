"""FastAPI HTTP and SSE server for Tallyquill."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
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
    is_configured,
    list_runs_record,
    save_brief_record,
    update_run_record,
    upsert_user_prefs,
)
from app.graph import (
    app_graph as _default_app_graph,
    build_graph,
    close_async_checkpointer,
    init_async_checkpointer,
    set_app_graph,
)
from app.schemas import Brief, HiringRequest

logger = logging.getLogger(__name__)

settings = get_settings()
app_graph = _default_app_graph


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global app_graph
    cp = await init_async_checkpointer()
    if cp is not None:
        app_graph = set_app_graph(build_graph(checkpointer=cp))
    try:
        yield
    finally:
        await close_async_checkpointer()


app = FastAPI(title="Tallyquill API", version="1.0.0", lifespan=lifespan)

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
# Per-run SSE event broker so background graph execution survives client disconnects
_RUN_STREAMS: dict[str, dict[str, Any]] = {}

_SSE_HEADERS = {
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}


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


def _init_run_broker(run_id: str, user_id: str) -> dict[str, Any]:
    broker: dict[str, Any] = {
        "user_id": user_id,
        "events": [],
        "subscribers": set(),
        "task": None,
        "done": False,
    }
    _RUN_STREAMS[run_id] = broker
    return broker


def _publish_event(run_id: str, event: str, data: dict[str, Any]) -> None:
    broker = _RUN_STREAMS.get(run_id)
    if broker is None:
        return
    broker["events"].append((event, data))
    for queue in list(broker["subscribers"]):
        queue.put_nowait((event, data))


def _finish_broker(run_id: str) -> None:
    broker = _RUN_STREAMS.get(run_id)
    if broker is None:
        return
    broker["done"] = True
    for queue in list(broker["subscribers"]):
        queue.put_nowait(None)


async def _stream_from_broker(run_id: str) -> AsyncGenerator[str, None]:
    broker = _RUN_STREAMS.get(run_id)
    if broker is None:
        return
    queue: asyncio.Queue[tuple[str, dict[str, Any]] | None] = asyncio.Queue()
    existing = list(broker["events"])
    is_done = bool(broker["done"])
    if not is_done:
        broker["subscribers"].add(queue)
    try:
        for ev_name, ev_data in existing:
            yield _sse_event(ev_name, ev_data)
            if ev_name in ("interrupt", "complete", "error"):
                return
        if is_done:
            return
        while True:
            item = await queue.get()
            if item is None:
                break
            ev_name, ev_data = item
            yield _sse_event(ev_name, ev_data)
            if ev_name in ("interrupt", "complete", "error"):
                break
    except asyncio.CancelledError:
        # Cancel only this client's SSE subscription; background execution continues
        raise
    finally:
        broker["subscribers"].discard(queue)


async def _execute_graph_background(
    run_id: str,
    thread_id: str,
    user: AuthUser,
    graph_input: Any,
    initial_request: dict[str, Any],
) -> None:
    config = {"configurable": {"thread_id": thread_id}}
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
                _publish_event(run_id, "node_start", {"run_id": run_id, "node": node_name})

                for note in output_dict.get("run_notes") or []:
                    _append_local_log(run_id, node_name, str(note), "info")
                    now_ts = _utc_now()
                    _publish_event(
                        run_id,
                        "log",
                        {
                            "run_id": run_id,
                            "node": node_name,
                            "message": str(note),
                            "ts": now_ts,
                            "timestamp": now_ts,
                        },
                    )
                for err in output_dict.get("errors") or []:
                    _append_local_log(run_id, node_name, str(err), "warn")
                    now_ts = _utc_now()
                    _publish_event(
                        run_id,
                        "log",
                        {
                            "run_id": run_id,
                            "node": node_name,
                            "level": "warn",
                            "message": str(err),
                            "ts": now_ts,
                            "timestamp": now_ts,
                        },
                    )

                _publish_event(
                    run_id,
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
            await asyncio.to_thread(
                update_run_record, run_id=run_id, status="paused", token=user.token
            )
            _persist_local_run(run_id, status="paused")
            interrupt_data = (
                {"run_id": run_id, "thread_id": thread_id, **paused_payload}
                if isinstance(paused_payload, dict)
                else {"run_id": run_id, "thread_id": thread_id, "payload": paused_payload}
            )
            _publish_event(run_id, "interrupt", interrupt_data)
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

        await asyncio.to_thread(
            update_run_record,
            run_id=run_id,
            status="completed",
            token=user.token,
            outlook_label=brief_obj.outlook.label,
            request_override=final_request,
        )
        await asyncio.to_thread(
            save_brief_record,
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

        _publish_event(
            run_id,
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
        await asyncio.to_thread(
            update_run_record, run_id=run_id, status="failed", token=user.token
        )
        _persist_local_run(run_id, status="failed", error=str(exc))
        _publish_event(run_id, "error", {"run_id": run_id, "message": str(exc)})
    finally:
        _finish_broker(run_id)


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "environment": settings.ENVIRONMENT,
        "checkpointer": settings.CHECKPOINTER,
        "integrations": {
            "supabase": is_configured(settings.SUPABASE_URL) and is_configured(settings.SUPABASE_ANON_KEY),
            "supabase_service_role": is_configured(settings.SUPABASE_SERVICE_ROLE_KEY),
            "supabase_jwt_secret": is_configured(settings.SUPABASE_JWT_SECRET),
            "llm_primary": is_configured(settings.GOOGLE_API_KEY),
            "llm_fallback": is_configured(settings.OPENAI_API_KEY),
            "adzuna": is_configured(settings.ADZUNA_APP_ID) and is_configured(settings.ADZUNA_APP_KEY),
            "postgres_url": is_configured(settings.DATABASE_URL),
        },
    }


@app.post("/runs")
async def create_run(
    req: HiringRequest,
    user: AuthUser = Depends(get_current_user),
) -> StreamingResponse:
    run_id = str(uuid4())
    thread_id = f"thread_{run_id}"
    req_dict = req.model_dump()

    await asyncio.to_thread(
        create_run_record,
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

    broker = _init_run_broker(run_id, user.user_id)
    _publish_event(
        run_id,
        "run_started",
        {"run_id": run_id, "thread_id": thread_id, "request": req_dict},
    )
    broker["task"] = asyncio.create_task(
        _execute_graph_background(
            run_id=run_id,
            thread_id=thread_id,
            user=user,
            graph_input=initial_state,
            initial_request=req_dict,
        )
    )

    return StreamingResponse(
        _stream_from_broker(run_id),
        media_type="text/event-stream",
        headers=_SSE_HEADERS,
    )


@app.get("/runs/{run_id}/stream")
async def stream_run(
    run_id: str,
    user: AuthUser = Depends(get_current_user),
) -> StreamingResponse:
    run = await asyncio.to_thread(get_run_record, run_id, user.user_id, token=user.token)
    if run is None:
        local = _LOCAL_RUNS.get(run_id)
        if local and local.get("user_id") == user.user_id:
            run = local
    if run is None:
        raise HTTPException(status_code=404, detail="Run not found")

    broker = _RUN_STREAMS.get(run_id)
    if broker is not None and (broker["events"] or not broker["done"]):
        return StreamingResponse(
            _stream_from_broker(run_id),
            media_type="text/event-stream",
            headers=_SSE_HEADERS,
        )

    thread_id = str(run.get("thread_id") or f"thread_{run_id}")

    async def _replay_terminal_state() -> AsyncGenerator[str, None]:
        snapshot = None
        try:
            snapshot = await app_graph.aget_state({"configurable": {"thread_id": thread_id}})
        except Exception:
            snapshot = None

        pending_interrupt = _pending_interrupt_from_snapshot(snapshot)
        if pending_interrupt is not None:
            interrupt_data = (
                {"run_id": run_id, "thread_id": thread_id, **pending_interrupt}
                if isinstance(pending_interrupt, dict)
                else {"run_id": run_id, "thread_id": thread_id, "payload": pending_interrupt}
            )
            yield _sse_event("interrupt", interrupt_data)
            return

        values = getattr(snapshot, "values", {}) or {}
        brief_dict = run.get("brief_json") or values.get("brief")
        if run.get("status") == "completed" or brief_dict:
            yield _sse_event(
                "complete",
                {
                    "run_id": run_id,
                    "status": "completed",
                    "brief": brief_dict,
                    "stats": run.get("stats") or values.get("stats") or {},
                    "run_notes": run.get("run_notes") or values.get("run_notes") or [],
                },
            )
            return

        if run.get("status") == "failed":
            yield _sse_event(
                "error",
                {"run_id": run_id, "message": run.get("error") or "Run failed"},
            )
            return

        yield _sse_event(
            "run_started",
            {"run_id": run_id, "thread_id": thread_id, "request": run.get("request") or {}},
        )

    return StreamingResponse(
        _replay_terminal_state(),
        media_type="text/event-stream",
        headers=_SSE_HEADERS,
    )


@app.post("/runs/{run_id}/resume")
async def resume_run(
    run_id: str,
    body: ResumeRequest,
    user: AuthUser = Depends(get_current_user),
) -> StreamingResponse:
    run = await asyncio.to_thread(get_run_record, run_id, user.user_id, token=user.token)
    if run is None:
        local = _LOCAL_RUNS.get(run_id)
        if local and local.get("user_id") == user.user_id:
            run = local
    if run is None:
        raise HTTPException(status_code=404, detail="Run not found")

    thread_id = str(run.get("thread_id") or f"thread_{run_id}")
    snapshot = None
    try:
        snapshot = await app_graph.aget_state({"configurable": {"thread_id": thread_id}})
    except Exception:
        snapshot = None
    pending_interrupt = _pending_interrupt_from_snapshot(snapshot)

    if run.get("status") != "paused" and pending_interrupt is None:
        raise HTTPException(status_code=409, detail="Run is not paused")

    await asyncio.to_thread(
        update_run_record, run_id=run_id, status="running", token=user.token
    )
    _persist_local_run(run_id, status="running")

    broker = _init_run_broker(run_id, user.user_id)
    broker["task"] = asyncio.create_task(
        _execute_graph_background(
            run_id=run_id,
            thread_id=thread_id,
            user=user,
            graph_input=Command(resume=body.resume),
            initial_request=run.get("request") or {},
        )
    )

    return StreamingResponse(
        _stream_from_broker(run_id),
        media_type="text/event-stream",
        headers=_SSE_HEADERS,
    )


@app.get("/runs")
async def list_runs(user: AuthUser = Depends(get_current_user)) -> list[dict[str, Any]]:
    rows = await asyncio.to_thread(list_runs_record, user.user_id, token=user.token)
    if rows:
        return rows
    local_rows = [r for r in _LOCAL_RUNS.values() if r.get("user_id") == user.user_id]
    local_rows.sort(key=lambda r: r.get("created_at", ""), reverse=True)
    return local_rows


@app.get("/runs/{run_id}")
async def get_run(run_id: str, user: AuthUser = Depends(get_current_user)) -> dict[str, Any]:
    run = await asyncio.to_thread(get_run_record, run_id, user.user_id, token=user.token)
    local = _LOCAL_RUNS.get(run_id)
    if run is None:
        if local and local.get("user_id") == user.user_id:
            run = dict(local)
    else:
        run = dict(run)
        if local and local.get("user_id") == user.user_id:
            if local.get("logs") is not None and not run.get("logs"):
                run["logs"] = list(local["logs"])
            if local.get("stats") is not None and not run.get("stats"):
                run["stats"] = dict(local["stats"])
            if local.get("run_notes") is not None and not run.get("run_notes"):
                run["run_notes"] = list(local["run_notes"])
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
    run = await asyncio.to_thread(get_run_record, run_id, user.user_id, token=user.token)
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
async def read_prefs(user: AuthUser = Depends(get_current_user)) -> dict[str, Any]:
    prefs = await asyncio.to_thread(get_user_prefs, user.user_id, token=user.token)
    if user.user_id in _LOCAL_PREFS:
        return {**prefs, **_LOCAL_PREFS[user.user_id]}
    return prefs


@app.put("/prefs")
async def update_prefs(
    body: PrefsUpdate,
    user: AuthUser = Depends(get_current_user),
) -> dict[str, Any]:
    current = await read_prefs(user)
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
    saved = await asyncio.to_thread(upsert_user_prefs, user.user_id, updated, token=user.token)
    return saved if saved else updated
