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
1. Create a Supabase project and run `supabase/schema.sql` in the SQL Editor.
2. Enable Email (magic link) and/or Google OAuth in Supabase Auth, adding `http://localhost:3000/auth/callback` (and your Vercel URL) to Redirect URLs.

### 2. Environment Variables
Copy `.env.example` to `.env` in the repo root (for backend) and `frontend/.env.local` (for frontend):

```bash
cp .env.example .env
```

Fill in `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, `GOOGLE_API_KEY`, `OPENAI_API_KEY`, `ADZUNA_APP_ID`, `ADZUNA_APP_KEY`, and `NEXT_PUBLIC_*`.

### 3. Run Locally

**Backend (Python 3.11+):**
```bash
cd backend
python -m venv .venv
.venv\Scripts\activate  # or source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

**Frontend (Next.js 14):**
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
