# Tallyquill Architecture & Engineering Writeup

## 1. Architecture

Tallyquill separates **orchestration & prose** (LangGraph + Gemini/OpenAI) from **arithmetic & scoring** (pure Python + pandas):

- **Frontend (Next.js 14 App Router + Paper Desk UI):** Authenticates via `@supabase/ssr` HTTP cookies (no `localStorage` tokens), streams graph execution over `POST /runs` and `POST /runs/{id}/resume` SSE endpoints, renders two interactive pause checkpoints (`StickyNote` clarify cards and editable title-variant `plan_approval` tiles), and presents evidence-backed brief cards with an accessible `EvidenceDrawer`.
- **Backend (FastAPI + LangGraph):** Verifies the Supabase JWT on every protected route (`HS256` local check with `/auth/v1/user` fallback for asymmetric JWTs). Runs a typed `StateGraph(TallyquillState)` using conditional edges (`route_clarity`, `route_enough`, `route_verify`) rather than routing inside nodes.
- **Checkpointer:** `MemorySaver` in local development (`CHECKPOINTER=memory`) and `PostgresSaver` backed by Supabase Postgres (`CHECKPOINTER=postgres`) in production on Render so paused human-in-the-loop threads survive instance restarts.
- **Persistence & RLS:** `runs`, `briefs`, `user_prefs`, and `postings_cache` enforce `auth.uid() = user_id` Row Level Security.

## 2. Human-in-the-Loop Design

Tallyquill uses two LangGraph `interrupt()` checkpoints on the same `thread_id`:

1. **`clarify`:** Triggered only when `check_clarity` flags an ambiguous role or broad location (`route_clarity -> clarify`). The node executes zero side effects prior to `interrupt({"type": "clarify", ...})` because LangGraph re-executes the node body from the top upon `Command(resume=...)`. User answers merge into `request` and `run_notes`.
2. **`plan_approval`:** Always pauses after `plan` so the user can add, edit, or delete Adzuna search title variants before external API calls run.

Resuming calls `POST /runs/{id}/resume` with `Command(resume=...)` and continues streaming SSE events over the same run UI.

## 3. Deterministic Analytics & Verification

- **Deduplication:** Drops exact `id` duplicates first, then normalized `(title, company, city)` collisions.
- **Compensation & FX:** Excludes `salary_is_predicted == "1"` from pay-disclosure % and quartiles. Annualizes hourly (`* 2080`), monthly (`* 12`), weekly (`* 52`), and daily (`* 260`) pay into the requested reporting currency using `STATIC_FX_TO_USD`, logged in Run notes.
- **Batching (>200 postings):** `route_enough` splits postings >200 into chunks of 100 via LangGraph's `Send("analyse_batch", ...)` API and merges `batch_results` with `operator.add`.
- **Confidence & Outlook:** Confidence is rule-based (`High`: `n >= 30` and `>= 70%` agreement; `Medium`: `10–29`; `Low`: `<10`, downgraded 1 tier when served from cache). Hiring Outlook (`Favourable` / `Competitive` / `Hard to fill`) is scored deterministically across volume, employer concentration, pay disclosure, posting freshness, and pay spread; the LLM writes only the one-line reason.
- **Verification:** `verify` compares structured `Brief` fields and numbers extracted from prose against `stats`, retrying `brief` at most once (`verify_retries < 1`) with specific mismatch feedback.

## 4. Failure Modes & Mitigations

- **Primary LLM quota/outage:** `FallbackRunnable` catches Gemini errors and fails over to `OPENAI_FALLBACK_MODEL` (`gpt-4o-mini`).
- **Adzuna 429 / 5xx / timeout:** `tenacity` retries 3 times with exponential backoff; on failure, `fetch_with_cache_fallback` reads SQLite / Supabase `postings_cache`, appends a `CACHE: served from cache` run note, and lowers confidence by one tier.
- **Sparse search results:** `route_enough` routes to `broaden` up to 2 times (widening `max_days_old` and relaxing city/state scope). After 2 retries, the graph proceeds and discloses the limited sample in the brief summary and run notes.

## 5. What's Next

1. Persist per-node SSE log lines in a `run_logs` Supabase table for full mid-run reload replay.
2. Add optional daily FX rate sync with timestamped cache fallback.
3. Support multi-country remote searches in a single plan when `remote == "remote"`.
4. Add Playwright E2E tests covering magic-link auth, live SSE pause/resume, and keyboard/screen-reader drawer flows.
