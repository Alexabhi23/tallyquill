from datetime import datetime, timezone
import json
import logging
import sqlite3
from pathlib import Path
from typing import Any

from fastapi import Header, HTTPException
import jwt
from pydantic import BaseModel
import requests

from app.config import get_settings

logger = logging.getLogger(__name__)


class AuthUser(BaseModel):
    user_id: str
    email: str | None = None
    token: str


def is_configured(value: str | None) -> bool:
    """Return True if a config value is populated and not a template placeholder."""
    cleaned = (value or "").strip()
    if not cleaned:
        return False
    lowered = cleaned.lower()
    if lowered.startswith("your-"):
        return False
    placeholders = ("[your-", "your-supabase", "your-gemini", "your-openai", "your-adzuna")
    return not any(p in lowered for p in placeholders)


_is_configured = is_configured


def _supabase_configured() -> bool:
    settings = get_settings()
    return _is_configured(settings.SUPABASE_URL) and (
        _is_configured(settings.SUPABASE_ANON_KEY)
        or _is_configured(settings.SUPABASE_SERVICE_ROLE_KEY)
    )


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _rest_headers(token: str | None = None, prefer: str | None = None) -> dict[str, str]:
    settings = get_settings()
    if token:
        if not is_configured(settings.SUPABASE_ANON_KEY):
            raise RuntimeError("SUPABASE_ANON_KEY must be configured when using a user token")
        headers = {
            "Authorization": f"Bearer {token}",
            "apikey": settings.SUPABASE_ANON_KEY,
            "Content-Type": "application/json",
        }
    elif is_configured(settings.SUPABASE_SERVICE_ROLE_KEY):
        headers = {
            "Authorization": f"Bearer {settings.SUPABASE_SERVICE_ROLE_KEY}",
            "apikey": settings.SUPABASE_SERVICE_ROLE_KEY,
            "Content-Type": "application/json",
        }
    else:
        headers = {
            "apikey": settings.SUPABASE_ANON_KEY,
            "Content-Type": "application/json",
        }
    if prefer:
        headers["Prefer"] = prefer
    return headers


def _rest_url(table: str) -> str:
    settings = get_settings()
    return f"{settings.SUPABASE_URL.rstrip('/')}/rest/v1/{table}"


def get_current_user(authorization: str | None = Header(default=None)) -> AuthUser:
    """Verify Supabase JWT (HS256 local or /auth/v1/user fallback for ES256/RS256)."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Missing or invalid Authorization header")

    token = authorization.split(" ", 1)[1].strip()
    if not token:
        raise HTTPException(status_code=401, detail="Empty bearer token")

    settings = get_settings()

    # Try local HS* verification when JWT secret is available
    if is_configured(settings.SUPABASE_JWT_SECRET):
        try:
            header = jwt.get_unverified_header(token)
            alg = str(header.get("alg", "HS256")).upper()
            if alg.startswith("HS"):
                payload = jwt.decode(
                    token,
                    settings.SUPABASE_JWT_SECRET,
                    algorithms=["HS256", "HS384", "HS512"],
                    options={"verify_aud": False},
                )
                sub = payload.get("sub")
                if not sub:
                    raise HTTPException(status_code=401, detail="Token missing subject")
                return AuthUser(user_id=str(sub), email=payload.get("email"), token=token)
        except jwt.ExpiredSignatureError as exc:
            raise HTTPException(status_code=401, detail="Token expired") from exc
        except jwt.InvalidTokenError:
            # Fall through to Supabase auth endpoint for asymmetric or rotated keys
            pass

    # Fallback: verify via Supabase Auth API (handles ES256/RS256 tokens)
    if is_configured(settings.SUPABASE_URL) and is_configured(settings.SUPABASE_ANON_KEY):
        try:
            resp = requests.get(
                f"{settings.SUPABASE_URL.rstrip('/')}/auth/v1/user",
                headers={
                    "Authorization": f"Bearer {token}",
                    "apikey": settings.SUPABASE_ANON_KEY,
                },
                timeout=10,
            )
        except requests.RequestException as exc:
            raise HTTPException(status_code=503, detail="Supabase auth service unreachable") from exc

        if resp.status_code == 200:
            data = resp.json()
            user_id = data.get("id")
            if user_id:
                return AuthUser(user_id=str(user_id), email=data.get("email"), token=token)
            raise HTTPException(status_code=401, detail="Token missing subject")
        raise HTTPException(status_code=401, detail="Invalid or expired token")

    raise HTTPException(status_code=401, detail="Invalid or unverifiable token")


def get_user_prefs(user_id: str, token: str | None = None) -> dict[str, Any]:
    """Fetch user's long-term preferences from Supabase, returning defaults if unconfigured."""
    defaults = {
        "user_id": user_id,
        "currency": "USD",
        "default_location": "",
        "seniority": "mid",
    }
    if not _supabase_configured() or not user_id:
        return defaults
    try:
        resp = requests.get(
            _rest_url("user_prefs"),
            headers=_rest_headers(token),
            params={
                "user_id": f"eq.{user_id}",
                "select": "user_id,currency,default_location,seniority,updated_at",
            },
            timeout=10,
        )
        if resp.status_code == 200:
            rows = resp.json()
            if isinstance(rows, list) and rows:
                return {**defaults, **rows[0]}
        else:
            logger.warning("get_user_prefs failed (%s): %s", resp.status_code, resp.text[:300])
    except (requests.RequestException, RuntimeError) as exc:
        logger.warning("get_user_prefs request error: %s", exc)
    return defaults


def upsert_user_prefs(
    user_id: str, prefs: dict[str, Any], token: str | None = None
) -> dict[str, Any] | None:
    """Upsert user preferences into public.user_prefs."""
    if not _supabase_configured() or not user_id:
        return None
    payload = {
        "user_id": user_id,
        "currency": prefs.get("currency", "USD"),
        "default_location": prefs.get("default_location", ""),
        "seniority": prefs.get("seniority", "mid"),
        "updated_at": _utc_now_iso(),
    }
    try:
        resp = requests.post(
            _rest_url("user_prefs"),
            headers=_rest_headers(token, prefer="resolution=merge-duplicates,return=representation"),
            params={"on_conflict": "user_id"},
            json=payload,
            timeout=10,
        )
        if resp.status_code in (200, 201):
            rows = resp.json()
            return rows[0] if isinstance(rows, list) and rows else payload
        logger.warning("upsert_user_prefs failed (%s): %s", resp.status_code, resp.text[:300])
    except (requests.RequestException, RuntimeError) as exc:
        logger.warning("upsert_user_prefs request error: %s", exc)
    return None


def create_run_record(
    run_id: str,
    user_id: str,
    request: dict[str, Any],
    thread_id: str,
    token: str | None = None,
) -> dict[str, Any] | None:
    """Insert a new run row in public.runs."""
    if not _supabase_configured():
        return None
    payload = {
        "id": run_id,
        "user_id": user_id,
        "request": request,
        "status": "running",
        "thread_id": thread_id,
        "created_at": _utc_now_iso(),
        "updated_at": _utc_now_iso(),
    }
    try:
        resp = requests.post(
            _rest_url("runs"),
            headers=_rest_headers(token, prefer="return=representation"),
            json=payload,
            timeout=10,
        )
        if resp.status_code in (200, 201):
            rows = resp.json()
            return rows[0] if isinstance(rows, list) and rows else payload
        logger.warning("create_run_record failed (%s): %s", resp.status_code, resp.text[:300])
    except (requests.RequestException, RuntimeError) as exc:
        logger.warning("create_run_record request error: %s", exc)
    return None


def update_run_record(
    run_id: str,
    status: str,
    token: str | None = None,
    outlook_label: str | None = None,
    request_override: dict[str, Any] | None = None,
    user_id: str | None = None,
) -> dict[str, Any] | None:
    """Update run status and optional outlook_label or request payload."""
    if not _supabase_configured():
        return None
    payload: dict[str, Any] = {
        "status": status,
        "updated_at": _utc_now_iso(),
    }
    if outlook_label is not None:
        payload["outlook_label"] = outlook_label
    if request_override is not None:
        payload["request"] = request_override
    params: dict[str, str] = {"id": f"eq.{run_id}"}
    if user_id:
        params["user_id"] = f"eq.{user_id}"
    try:
        resp = requests.patch(
            _rest_url("runs"),
            headers=_rest_headers(token, prefer="return=representation"),
            params=params,
            json=payload,
            timeout=10,
        )
        if (
            resp.status_code == 401
            and token
            and is_configured(get_settings().SUPABASE_SERVICE_ROLE_KEY)
        ):
            logger.warning("update_run_record got 401 with user token; retrying with service role")
            resp = requests.patch(
                _rest_url("runs"),
                headers=_rest_headers(None, prefer="return=representation"),
                params=params,
                json=payload,
                timeout=10,
            )
        if resp.status_code in (200, 204):
            if resp.text:
                rows = resp.json()
                return rows[0] if isinstance(rows, list) and rows else payload
            return payload
        logger.warning("update_run_record failed (%s): %s", resp.status_code, resp.text[:300])
    except (requests.RequestException, RuntimeError) as exc:
        logger.warning("update_run_record request error: %s", exc)
    return None


def save_brief_record(
    run_id: str,
    user_id: str,
    brief_json: dict[str, Any],
    brief_md: str,
    token: str | None = None,
) -> dict[str, Any] | None:
    """Upsert final structured brief JSON and Markdown into public.briefs."""
    if not _supabase_configured():
        return None
    payload = {
        "run_id": run_id,
        "user_id": user_id,
        "brief_json": brief_json,
        "brief_md": brief_md,
    }
    try:
        resp = requests.post(
            _rest_url("briefs"),
            headers=_rest_headers(token, prefer="resolution=merge-duplicates,return=representation"),
            params={"on_conflict": "run_id"},
            json=payload,
            timeout=10,
        )
        if (
            resp.status_code == 401
            and token
            and is_configured(get_settings().SUPABASE_SERVICE_ROLE_KEY)
        ):
            logger.warning("save_brief_record got 401 with user token; retrying with service role")
            resp = requests.post(
                _rest_url("briefs"),
                headers=_rest_headers(None, prefer="resolution=merge-duplicates,return=representation"),
                params={"on_conflict": "run_id"},
                json=payload,
                timeout=10,
            )
        if resp.status_code in (200, 201):
            rows = resp.json()
            return rows[0] if isinstance(rows, list) and rows else payload
        logger.warning("save_brief_record failed (%s): %s", resp.status_code, resp.text[:300])
    except (requests.RequestException, RuntimeError) as exc:
        logger.warning("save_brief_record request error: %s", exc)
    return None


def get_run_record(
    run_id: str, user_id: str, token: str | None = None
) -> dict[str, Any] | None:
    """Fetch a run and its associated brief if present."""
    if not _supabase_configured():
        return None
    try:
        resp = requests.get(
            _rest_url("runs"),
            headers=_rest_headers(token),
            params={
                "id": f"eq.{run_id}",
                "user_id": f"eq.{user_id}",
                "select": "id,user_id,request,status,thread_id,outlook_label,created_at,updated_at",
            },
            timeout=10,
        )
        if resp.status_code != 200:
            logger.warning("get_run_record runs fetch failed (%s): %s", resp.status_code, resp.text[:300])
            return None
        rows = resp.json()
        if not isinstance(rows, list) or not rows:
            return None
        run_row = rows[0]

        brief_resp = requests.get(
            _rest_url("briefs"),
            headers=_rest_headers(token),
            params={
                "run_id": f"eq.{run_id}",
                "user_id": f"eq.{user_id}",
                "select": "brief_json,brief_md,created_at",
            },
            timeout=10,
        )
        if brief_resp.status_code == 200:
            brief_rows = brief_resp.json()
            if isinstance(brief_rows, list) and brief_rows:
                run_row["brief_json"] = brief_rows[0].get("brief_json")
                run_row["brief_md"] = brief_rows[0].get("brief_md")
        else:
            logger.warning(
                "get_run_record briefs fetch failed (%s): %s",
                brief_resp.status_code,
                brief_resp.text[:300],
            )
        return run_row
    except (requests.RequestException, RuntimeError) as exc:
        logger.warning("get_run_record request error: %s", exc)
        return None


def list_runs_record(user_id: str, token: str | None = None) -> list[dict[str, Any]]:
    """List recent runs for a user ordered newest first."""
    if not _supabase_configured():
        return []
    try:
        resp = requests.get(
            _rest_url("runs"),
            headers=_rest_headers(token),
            params={
                "user_id": f"eq.{user_id}",
                "order": "created_at.desc",
                "limit": "50",
                "select": "id,user_id,request,status,thread_id,outlook_label,created_at,updated_at",
            },
            timeout=10,
        )
        if resp.status_code == 200:
            rows = resp.json()
            return rows if isinstance(rows, list) else []
        logger.warning("list_runs_record failed (%s): %s", resp.status_code, resp.text[:300])
    except (requests.RequestException, RuntimeError) as exc:
        logger.warning("list_runs_record request error: %s", exc)
    return []


def _sqlite_connect() -> sqlite3.Connection:
    db_path = Path(get_settings().SQLITE_CACHE_PATH)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path))
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS postings_cache (
            key TEXT PRIMARY KEY,
            payload TEXT NOT NULL,
            fetched_at TEXT NOT NULL
        )
        """
    )
    return conn


def sqlite_cache_get(key: str) -> dict[str, Any] | None:
    """Read cached postings payload from local SQLite fallback cache."""
    try:
        with _sqlite_connect() as conn:
            row = conn.execute(
                "SELECT payload FROM postings_cache WHERE key = ?",
                (key,),
            ).fetchone()
            if row and row[0]:
                return json.loads(row[0])
    except (sqlite3.Error, json.JSONDecodeError, OSError):
        return None
    return None


def sqlite_cache_set(key: str, payload: dict[str, Any]) -> None:
    """Write postings payload into local SQLite fallback cache."""
    try:
        with _sqlite_connect() as conn:
            conn.execute(
                """
                INSERT INTO postings_cache (key, payload, fetched_at)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET
                    payload = excluded.payload,
                    fetched_at = excluded.fetched_at
                """,
                (key, json.dumps(payload), _utc_now_iso()),
            )
            conn.commit()
    except (sqlite3.Error, TypeError, OSError):
        pass


def supabase_cache_get(key: str, token: str | None = None) -> dict[str, Any] | None:
    """Read cached postings payload from Supabase postings_cache."""
    if not _supabase_configured():
        return None
    try:
        resp = requests.get(
            _rest_url("postings_cache"),
            headers=_rest_headers(token),
            params={"key": f"eq.{key}", "select": "payload,fetched_at"},
            timeout=10,
        )
        if resp.status_code == 200:
            rows = resp.json()
            if isinstance(rows, list) and rows:
                payload = rows[0].get("payload")
                return payload if isinstance(payload, dict) else None
        else:
            logger.warning("supabase_cache_get failed (%s): %s", resp.status_code, resp.text[:300])
    except (requests.RequestException, RuntimeError) as exc:
        logger.warning("supabase_cache_get request error: %s", exc)
    return None


def supabase_cache_set(
    key: str,
    payload: dict[str, Any],
    user_id: str | None = None,
    token: str | None = None,
) -> None:
    """Write cached postings payload to Supabase postings_cache when configured."""
    if not _supabase_configured():
        return
    # Respect RLS: user-scoped tokens require matching user_id
    if token and not user_id:
        return
    body: dict[str, Any] = {
        "key": key,
        "payload": payload,
        "fetched_at": _utc_now_iso(),
    }
    if user_id:
        body["user_id"] = user_id
    try:
        resp = requests.post(
            _rest_url("postings_cache"),
            headers=_rest_headers(token, prefer="resolution=merge-duplicates"),
            params={"on_conflict": "key"},
            json=body,
            timeout=10,
        )
        if not (200 <= resp.status_code < 300):
            logger.warning("supabase_cache_set failed (%s): %s", resp.status_code, resp.text[:300])
    except (requests.RequestException, RuntimeError) as exc:
        logger.warning("supabase_cache_set request error: %s", exc)
