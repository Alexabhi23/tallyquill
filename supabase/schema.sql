-- Tallyquill Supabase Schema (Postgres + RLS)
-- Run in Supabase SQL Editor.

create extension if not exists "pgcrypto";

-- 1. runs: tracks each hiring request and LangGraph thread
create table if not exists public.runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  request jsonb not null,
  status text not null check (status in ('running', 'paused', 'completed', 'failed')),
  thread_id text not null unique,
  outlook_label text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_runs_user_created on public.runs (user_id, created_at desc);

-- 2. briefs: stores final structured Brief JSON and Markdown export
create table if not exists public.briefs (
  run_id uuid primary key references public.runs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  brief_json jsonb not null,
  brief_md text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_briefs_user on public.briefs (user_id);

-- 3. user_prefs: long-term memory across runs (currency, default_location, seniority)
create table if not exists public.user_prefs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  currency text not null default 'USD',
  default_location text not null default '',
  seniority text not null default 'mid',
  updated_at timestamptz not null default now()
);

-- 4. postings_cache: fallback cache for Adzuna API failures
-- User-scoped writes prefix key with "{user_id}:" to prevent cross-user RLS collisions.
create table if not exists public.postings_cache (
  key text primary key,
  user_id uuid references auth.users(id) on delete cascade,
  payload jsonb not null,
  fetched_at timestamptz not null default now()
);

create index if not exists idx_postings_cache_fetched on public.postings_cache (fetched_at desc);
create index if not exists idx_postings_cache_user_fetched on public.postings_cache (user_id, fetched_at desc);

-- Enable Row Level Security on all tables
alter table public.runs enable row level security;
alter table public.briefs enable row level security;
alter table public.user_prefs enable row level security;
alter table public.postings_cache enable row level security;

-- RLS Policies: users read and write only their own rows
create policy "runs_select_own" on public.runs
  for select using (auth.uid() = user_id);
create policy "runs_insert_own" on public.runs
  for insert with check (auth.uid() = user_id);
create policy "runs_update_own" on public.runs
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "runs_delete_own" on public.runs
  for delete using (auth.uid() = user_id);

create policy "briefs_select_own" on public.briefs
  for select using (auth.uid() = user_id);
create policy "briefs_insert_own" on public.briefs
  for insert with check (auth.uid() = user_id);
create policy "briefs_update_own" on public.briefs
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "briefs_delete_own" on public.briefs
  for delete using (auth.uid() = user_id);

create policy "user_prefs_select_own" on public.user_prefs
  for select using (auth.uid() = user_id);
create policy "user_prefs_insert_own" on public.user_prefs
  for insert with check (auth.uid() = user_id);
create policy "user_prefs_update_own" on public.user_prefs
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- postings_cache: authenticated users can read/write their own cached queries
create policy "postings_cache_select_own" on public.postings_cache
  for select using (auth.uid() = user_id);
create policy "postings_cache_insert_own" on public.postings_cache
  for insert with check (auth.uid() = user_id);
create policy "postings_cache_update_own" on public.postings_cache
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
