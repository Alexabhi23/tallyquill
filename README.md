# Tallyquill

Human-in-the-loop LangGraph agent that turns a hiring request into an evidence-backed talent market brief.

## What It Does

1. **Intake & Memory:** Loads and saves user defaults (`currency`, `default_location`, `seniority`) in Supabase `user_prefs`.
2. **Clarity Check & Clarify Pause:** Evaluates whether the requested role and location are specific enough. If ambiguous, pauses via LangGraph `interrupt()` with 1–3 clarifying questions and resumes with `Command(resume=...)` on the same `thread_id`.
3. **Plan & Approval Pause:** Proposes Adzuna title variants, country code, and date window, then pauses at a second `interrupt()` so the user can edit, add, or remove title variants before fetching.
4. **Live Jobs Fetch & Fallback:** Binds `@tool adzuna_search` (50 results/page) to Gemini (with OpenAI fallback). Retries 429/5xx/timeouts with exponential backoff via `tenacity`, falls back to SQLite / Supabase `postings_cache` on failure (flagging `served from cache` in Run notes and lowering confidence), and dedupes by `id` then normalized `(title, company, city)`.
5. **Broaden & Batch Analysis:** Broadens up to 2 times if relevant postings are sparse (`<15`), or fans out in batches of 100 via LangGraph's `Send` API when `>200` postings match.
6. **Deterministic Python Analytics & Verification:** Computes medians, IQR, pay disclosure % (excluding `salary_is_predicted == "1"`), hourly/monthly annualization, static FX conversion, rule-based confidence (`High`/`Medium`/`Low`), and a 5-factor Hiring Outlook (`Favourable`/`Competitive`/`Hard to fill`) strictly in Python. The LLM produces structured prose via `.with_structured_output()`, and a `verify` node checks every brief number against computed `stats` (at most 1 retry).

## Project Structure

- `backend/` — FastAPI SSE API, LangGraph `StateGraph`, Python analytics, Adzuna tools, and `pytest` suite.
- `frontend/` — Next.js 14 (App Router), TypeScript, Tailwind, Framer Motion ("Paper Desk" design system), Supabase SSR cookie auth.
- `supabase/schema.sql` — Postgres tables (`runs`, `briefs`, `user_prefs`, `postings_cache`) with RLS policies.
- `samples/` — Live sample outputs (`clear_data-analyst-bangalore/`, `ambiguous_engineer-texas/`).
- `WRITEUP.md` — Architecture, human-in-the-loop mechanics, failure modes, and next steps.

## Setup

### 1. Supabase
1. Create a Supabase project and run `supabase/schema.sql` in the SQL Editor to provision `runs`, `briefs`, `user_prefs`, and `postings_cache` with RLS policies.
2. In Supabase Auth, enable **Email + Password**, **Magic Link**, and/or **Google OAuth**.
3. Under **Authentication → URL Configuration** in the Supabase Dashboard:
   - **Site URL:** Set to your production Vercel URL (e.g. `https://your-app.vercel.app`) — prevents Supabase from falling back to `http://localhost:3000` in email links.
   - **Redirect URLs:** Add both `https://your-app.vercel.app/auth/callback` and `http://localhost:3000/auth/callback`.

### 2. Environment Variables
Copy `.env.example` to `.env` in the repo root (for the backend) and `frontend/.env.local.example` to `frontend/.env.local` (for Next.js):

```bash
cp .env.example .env
cp frontend/.env.local.example frontend/.env.local
```

| Variable | Scope | Locally | Production (Render / Vercel) | Notes |
| --- | --- | --- | --- | --- |
| `ENVIRONMENT` | Backend | Optional (`development`) | Required (`production`) | Runtime environment label |
| `CHECKPOINTER` | Backend | Optional (`memory`) | Required (`postgres` on Render) | LangGraph state backend |
| `DATABASE_URL` | Backend | Optional | Required on Render | Needed when `CHECKPOINTER=postgres` (Supabase Postgres, port 5432 or 6543) |
| `SUPABASE_URL` | Backend | Required | Required (Render) | Supabase project URL |
| `SUPABASE_ANON_KEY` | Backend | Required | Required (Render) | Supports `sb_publishable_...` or legacy anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Backend | Optional (recommended) | Required (Render) | Used for mid-run DB writes after JWT expiry |
| `SUPABASE_JWT_SECRET` | Backend | Optional | Optional | Optional when `SUPABASE_URL` + `SUPABASE_ANON_KEY` are set; `/auth/v1/user` fallback handles `ES256`/`RS256` tokens |
| `GOOGLE_API_KEY` | Backend | Required | Required (Render) | Primary Gemini API key |
| `GEMINI_MODEL` | Backend | Optional (`gemini-3.5-flash-lite`) | Optional | Primary Gemini model name |
| `OPENAI_API_KEY` | Backend | Optional | Optional (recommended on Render) | Fallback LLM provider when Gemini fails |
| `OPENAI_FALLBACK_MODEL` | Backend | Optional (`gpt-4o-mini`) | Optional | Fallback OpenAI model name |
| `ADZUNA_APP_ID` | Backend | Required | Required (Render) | Adzuna API application ID |
| `ADZUNA_APP_KEY` | Backend | Required | Required (Render) | Adzuna API application key |
| `SQLITE_CACHE_PATH` | Backend | Optional (`./tallyquill_cache.sqlite`) | Optional | Local SQLite fallback cache path |
| `CORS_ORIGINS` | Backend | Optional (`http://localhost:3000`) | Required (Render) | Comma-separated allowed frontend origins |
| `NEXT_PUBLIC_SUPABASE_URL` | Frontend | Required (`frontend/.env.local`) | Required (Vercel) | Public Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Frontend | Required (`frontend/.env.local`) | Required (Vercel) | Supports `sb_publishable_...` or legacy anon key |
| `NEXT_PUBLIC_API_URL` | Frontend | Required (`frontend/.env.local`) | Required (Vercel) | Backend FastAPI URL (`http://localhost:8000` locally; Render URL in prod) |
| `NEXT_PUBLIC_SITE_URL` | Frontend | Optional (`frontend/.env.local`) | Recommended (Vercel) | Production Vercel URL (`https://your-app.vercel.app`) so auth emails always point to the live app rather than `localhost`; unset locally uses browser origin |

### 3. Run Locally

**Backend (Python 3.11+):**
```bash
cd backend
python -m venv .venv
.venv\Scripts\activate  # or source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Verify backend readiness via `/health`:
```bash
curl http://localhost:8000/health
# {"status":"ok","checkpointer":"memory"}
```

**Frontend (Next.js 14):**
Ensure `frontend/.env.local` is populated with the required `NEXT_PUBLIC_*` variables (and optionally `NEXT_PUBLIC_SITE_URL`), then run:
```bash
cd frontend
npm install
npm run dev
```

Visit `http://localhost:3000` (and `http://localhost:3000/design` for the component showcase).

### 4. Tests
```bash
cd backend
pytest -v
```

## Known Limitations

- **Static FX rates:** Currency conversion uses a fixed `STATIC_FX_TO_USD` table rather than live FX quotes; rates are printed in Run notes for auditability.
- **Adzuna pay sparsity:** Many listings omit salaries or mark `salary_is_predicted == "1"`. Predicted salaries are excluded from pay-disclosure share and median/IQR calculations, which can leave small samples without a salary band.
- **In-memory log buffer on refresh:** While graph state and interrupts persist across Render restarts via `PostgresSaver`, granular SSE node log lines from mid-run streams are held in memory unless persisted per node.
- **Keyword relevance filter:** Relevance filtering uses title/role token matching plus optional LLM batch extraction; unusual role synonyms may still require manual title editing during `plan_approval`.
- **Sample runs & live deployment:** Live runs in `samples/` and Render/Vercel deployment require live `.env` keys (Adzuna, Gemini/OpenAI, Supabase).
