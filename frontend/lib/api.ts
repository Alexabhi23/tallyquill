import { createClient } from '@/lib/supabase/client';
import type {
  BriefData,
  HireRequest,
  Insight,
  InterruptPayload,
  PostingEvidence,
  RunDetail,
  RunStats,
  RunSummary,
  SalaryStats,
  SkillCount,
  SSEEvent,
  UserPrefs,
} from '@/lib/types';

function normalizeSalary(raw: Record<string, unknown> | null | undefined): SalaryStats | undefined {
  if (!raw) return undefined;
  const predictedCount = Number(raw.predicted_excluded_count ?? 0);
  const disclosedCount = raw.disclosed_count !== undefined ? Number(raw.disclosed_count) : undefined;
  return {
    currency: String(raw.currency ?? 'USD'),
    min: raw.min !== undefined ? (raw.min as number | null) : null,
    max: raw.max !== undefined ? (raw.max as number | null) : null,
    median: raw.median !== undefined ? (raw.median as number | null) : null,
    p25: (raw.p25 ?? raw.q25 ?? null) as number | null,
    p75: (raw.p75 ?? raw.q75 ?? null) as number | null,
    disclosure_pct: Number(raw.disclosure_pct ?? 0),
    predicted_excluded:
      typeof raw.predicted_excluded === 'boolean'
        ? raw.predicted_excluded
        : predictedCount > 0,
    sample_size: Number(raw.sample_size ?? disclosedCount ?? raw.total_count ?? 0),
  };
}

function normalizeSkills(rawSkills: unknown): SkillCount[] {
  if (!Array.isArray(rawSkills)) return [];
  return rawSkills.map((item) => {
    const rec = (item ?? {}) as Record<string, unknown>;
    return {
      name: String(rec.name ?? rec.skill ?? ''),
      count: Number(rec.count ?? 0),
      share_pct:
        rec.share_pct !== undefined ? Number(rec.share_pct) : undefined,
      posting_ids: Array.isArray(rec.posting_ids)
        ? rec.posting_ids.map(String)
        : undefined,
    };
  });
}

function normalizeEvidenceList(rawList: unknown): PostingEvidence[] {
  if (!Array.isArray(rawList)) return [];
  return rawList.map((item) => {
    const p = (item ?? {}) as Record<string, unknown>;
    return {
      id: String(p.id ?? ''),
      title: String(p.title ?? ''),
      company: String(p.company ?? ''),
      location: String(p.location ?? ''),
      created: p.created ? String(p.created) : undefined,
      date: p.date ? String(p.date) : p.created ? String(p.created) : undefined,
      salary_display: p.salary_display ? String(p.salary_display) : undefined,
      salary_min: p.salary_min !== undefined ? (p.salary_min as number | null) : null,
      salary_max: p.salary_max !== undefined ? (p.salary_max as number | null) : null,
      salary_currency: p.salary_currency
        ? String(p.salary_currency)
        : p.source_currency
          ? String(p.source_currency)
          : undefined,
      salary_is_predicted: p.salary_is_predicted as string | boolean | undefined,
      redirect_url: p.redirect_url ? String(p.redirect_url) : p.url ? String(p.url) : undefined,
      url: p.url ? String(p.url) : p.redirect_url ? String(p.redirect_url) : undefined,
    };
  });
}

export function normalizeStats(raw: unknown): RunStats | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  return {
    total_fetched: rec.total_fetched !== undefined ? Number(rec.total_fetched) : undefined,
    deduped_count: rec.deduped_count !== undefined ? Number(rec.deduped_count) : undefined,
    filtered_count:
      rec.filtered_count !== undefined
        ? Number(rec.filtered_count)
        : rec.total_count !== undefined
          ? Number(rec.total_count)
          : undefined,
    salary: normalizeSalary(rec.salary as Record<string, unknown> | undefined),
    skills: normalizeSkills(rec.skills),
    postings: normalizeEvidenceList(rec.postings),
    fx_rates: rec.fx_rates as Record<string, number> | undefined,
    cache_used:
      typeof rec.cache_used === 'boolean'
        ? rec.cache_used
        : Boolean(rec.served_from_cache),
  };
}

export function normalizeBrief(raw: unknown, request?: HireRequest): BriefData | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const rawRecs = (rec.recommendations ?? {}) as Record<string, unknown>;
  const recTitles = Array.isArray(rawRecs.recommended_titles)
    ? rawRecs.recommended_titles.map(String)
    : [];

  const evidenceMap: Record<string, PostingEvidence> = {};
  if (rec.evidence_map && typeof rec.evidence_map === 'object') {
    for (const [k, v] of Object.entries(rec.evidence_map as Record<string, unknown>)) {
      const normalized = normalizeEvidenceList([v])[0];
      if (normalized) evidenceMap[k] = normalized;
    }
  }
  for (const ev of normalizeEvidenceList(rec.evidence)) {
    if (ev.id) evidenceMap[ev.id] = ev;
  }

  const insights: Insight[] = Array.isArray(rec.insights)
    ? rec.insights.map((item) => {
        const ins = (item ?? {}) as Record<string, unknown>;
        return {
          text: String(ins.text ?? ''),
          confidence: (ins.confidence ?? 'Medium') as Insight['confidence'],
          n: Number(ins.n ?? 0),
          posting_ids: Array.isArray(ins.posting_ids)
            ? ins.posting_ids.map(String)
            : [],
        };
      })
    : [];

  return {
    title: rec.title
      ? String(rec.title)
      : request?.role
        ? `${request.role}${request.location ? ` · ${request.location}` : ''}`
        : undefined,
    summary: String(rec.summary ?? ''),
    outlook: rec.outlook as BriefData['outlook'],
    salary: normalizeSalary(rec.salary as Record<string, unknown> | undefined),
    skills: normalizeSkills(rec.skills),
    insights,
    recommendations: {
      target_title:
        (rawRecs.target_title as string | undefined) ||
        (rawRecs.title as string | undefined) ||
        recTitles[0],
      title: (rawRecs.title as string | undefined) || recTitles[0],
      salary_band:
        (rawRecs.salary_band as string | undefined) ||
        (rawRecs.target_band as string | undefined),
      top_skills: Array.isArray(rawRecs.top_skills)
        ? rawRecs.top_skills.map(String)
        : [],
      jd_opener: rawRecs.jd_opener ? String(rawRecs.jd_opener) : undefined,
      notes: Array.isArray(rawRecs.notes) ? rawRecs.notes.map(String) : undefined,
    },
    run_notes: Array.isArray(rec.run_notes) ? rec.run_notes.map(String) : [],
    evidence_map: evidenceMap,
  };
}

const API_URL = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000').replace(
  /\/$/,
  '',
);

async function getAuthHeaders(
  accessTokenOverride?: string,
): Promise<Record<string, string>> {
  let token = accessTokenOverride;
  if (!token) {
    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    token = session?.access_token;
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  return headers;
}

async function fetchWithAuth(
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  const initialHeaders = await getAuthHeaders();
  const res = await fetch(url, {
    ...init,
    headers: {
      ...initialHeaders,
      ...init.headers,
    },
  });

  if (res.status !== 401) {
    return res;
  }

  const supabase = createClient();
  const { data, error } = await supabase.auth.refreshSession();
  const refreshedToken = data.session?.access_token;
  if (error || !refreshedToken) {
    throw new Error('Session expired — please sign in again');
  }

  const retryHeaders = await getAuthHeaders(refreshedToken);
  const retryRes = await fetch(url, {
    ...init,
    headers: {
      ...retryHeaders,
      ...init.headers,
    },
  });

  if (retryRes.status === 401) {
    throw new Error('Session expired — please sign in again');
  }

  return retryRes;
}

async function parseErrorMessage(res: Response): Promise<string> {
  try {
    const data = await res.json();
    if (typeof data?.detail === 'string') return data.detail;
    if (typeof data?.message === 'string') return data.message;
  } catch {
    // fallback to status text
  }
  return `Request failed (${res.status} ${res.statusText})`;
}

async function readSSEStream(
  response: Response,
  onEvent: (event: SSEEvent) => void,
): Promise<void> {
  if (!response.body) {
    throw new Error('Empty SSE response body');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const dispatchBlock = (rawBlock: string) => {
    const lines = rawBlock.split(/\r?\n/);
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of lines) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    if (dataLines.length === 0) return;
    const rawData = dataLines.join('\n');

    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawData);
    } catch {
      parsed = { message: rawData };
    }

    const effectiveEvent =
      eventName !== 'message'
        ? eventName
        : typeof parsed.event === 'string'
          ? parsed.event
          : 'log';

    onEvent({
      event: effectiveEvent,
      data: parsed,
    } as SSEEvent);
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      buffer += decoder.decode();
      break;
    }

    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split(/\r?\n\r?\n/);
    buffer = parts.pop() ?? '';

    for (const block of parts) {
      if (block.trim()) dispatchBlock(block);
    }
  }

  if (buffer.trim()) {
    dispatchBlock(buffer);
  }
}

export async function startRunStream(
  request: HireRequest,
  onEvent: (event: SSEEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetchWithAuth(`${API_URL}/runs`, {
    method: 'POST',
    headers: {
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(request),
    signal,
  });

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }

  await readSSEStream(res, onEvent);
}

export async function resumeRunStream(
  runId: string,
  resume: unknown,
  onEvent: (event: SSEEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetchWithAuth(
    `${API_URL}/runs/${encodeURIComponent(runId)}/resume`,
    {
      method: 'POST',
      headers: {
        Accept: 'text/event-stream',
      },
      body: JSON.stringify({ resume }),
      signal,
    },
  );

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }

  await readSSEStream(res, onEvent);
}

export async function subscribeRunStream(
  runId: string,
  onEvent: (ev: SSEEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetchWithAuth(
    `${API_URL}/runs/${encodeURIComponent(runId)}/stream`,
    {
      method: 'GET',
      headers: {
        Accept: 'text/event-stream',
      },
      cache: 'no-store',
      signal,
    },
  );

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }

  await readSSEStream(res, onEvent);
}

export async function listRuns(): Promise<{ runs: RunSummary[] }> {
  const res = await fetchWithAuth(`${API_URL}/runs`, {
    method: 'GET',
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }

  const data = await res.json();
  return Array.isArray(data) ? { runs: data } : data;
}

export async function getRun(runId: string): Promise<RunDetail> {
  const res = await fetchWithAuth(`${API_URL}/runs/${encodeURIComponent(runId)}`, {
    method: 'GET',
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }

  const raw = (await res.json()) as Record<string, unknown>;
  const req = (raw.request ?? {}) as HireRequest;
  const rawInterrupt = (raw.current_interrupt ?? raw.interrupt ?? null) as InterruptPayload | null;
  return {
    id: String(raw.id ?? runId),
    status: (raw.status ?? 'running') as RunDetail['status'],
    request: req,
    brief: normalizeBrief(raw.brief, req),
    stats: normalizeStats(raw.stats),
    run_notes: Array.isArray(raw.run_notes) ? raw.run_notes.map(String) : [],
    current_interrupt: rawInterrupt,
    logs: Array.isArray(raw.logs) ? (raw.logs as RunDetail['logs']) : [],
    created_at: String(raw.created_at ?? ''),
    updated_at: raw.updated_at ? String(raw.updated_at) : undefined,
    outlook_label: (raw.outlook_label ?? null) as RunDetail['outlook_label'],
  };
}

export async function getBriefMarkdown(runId: string): Promise<string> {
  const res = await fetchWithAuth(
    `${API_URL}/runs/${encodeURIComponent(runId)}/brief.md`,
    {
      method: 'GET',
      cache: 'no-store',
    },
  );

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }

  return res.text();
}

export async function getPrefs(): Promise<UserPrefs> {
  const res = await fetchWithAuth(`${API_URL}/prefs`, {
    method: 'GET',
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }

  return res.json();
}

export async function updatePrefs(
  prefs: Partial<UserPrefs>,
): Promise<UserPrefs> {
  const res = await fetchWithAuth(`${API_URL}/prefs`, {
    method: 'PUT',
    body: JSON.stringify(prefs),
  });

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }

  return res.json();
}

export function formatCurrencyCompact(
  amount: number | null | undefined,
  currency: string = 'USD',
): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) {
    return 'N/A';
  }

  const code = currency.toUpperCase();
  if (code === 'INR') {
    if (amount >= 100000) {
      const lakhs = amount / 100000;
      return `INR ${lakhs.toFixed(1)}L`;
    }
    return `INR ${Math.round(amount).toLocaleString('en-IN')}`;
  }

  const symbolMap: Record<string, string> = {
    USD: '$',
    GBP: '£',
    EUR: '€',
    CAD: 'CA$',
    AUD: 'A$',
  };
  const prefix = symbolMap[code] ?? `${code} `;

  if (amount >= 1000) {
    const k = amount / 1000;
    return `${prefix}${Number.isInteger(k) ? k : k.toFixed(1)}k`;
  }
  return `${prefix}${Math.round(amount).toLocaleString('en-US')}`;
}
