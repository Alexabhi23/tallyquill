export type Seniority = 'junior' | 'mid' | 'senior' | 'staff' | 'lead';
export type RemoteMode = 'any' | 'remote' | 'hybrid' | 'onsite';
export type CurrencyCode = 'USD' | 'INR' | 'GBP' | 'EUR' | 'CAD' | 'AUD';

export type ConfidenceLevel = 'High' | 'Medium' | 'Low';
export type OutlookLabel = 'Favourable' | 'Competitive' | 'Hard to fill';
export type RunStatus = 'running' | 'paused' | 'completed' | 'failed';

export type GraphNodeId =
  | 'intake'
  | 'check_clarity'
  | 'clarify'
  | 'plan'
  | 'plan_approval'
  | 'fetch'
  | 'filter_rel'
  | 'broaden'
  | 'analyse_batch'
  | 'stats'
  | 'brief'
  | 'verify';

export type GraphNodeStatus = 'idle' | 'running' | 'paused' | 'done' | 'failed';

export interface HireRequest {
  role: string;
  location: string;
  seniority: string;
  remote: string;
  currency: string;
}

export interface UserPrefs {
  currency: string;
  default_location: string;
  seniority: string;
}

export interface ClarifyingQuestion {
  id?: string;
  question: string;
  suggestions?: string[];
}

export interface PlanPayload {
  titles: string[];
  location: string;
  date_range?: string;
  max_days_old?: number;
  target_n?: number;
}

export type InterruptPayload =
  | {
      type: 'clarify';
      questions: Array<string | ClarifyingQuestion>;
      suggestions?: string[][];
    }
  | {
      type: 'plan_approval';
      plan: PlanPayload;
      message?: string;
    };

export interface PostingEvidence {
  id: string;
  title: string;
  company: string;
  location: string;
  created?: string;
  date?: string;
  salary_display?: string;
  salary_min?: number | null;
  salary_max?: number | null;
  salary_currency?: string;
  salary_is_predicted?: string | boolean;
  redirect_url?: string;
  url?: string;
}

export interface Insight {
  text: string;
  confidence: ConfidenceLevel;
  n: number;
  posting_ids: string[];
}

export interface SkillCount {
  name: string;
  count: number;
  share_pct?: number;
  posting_ids?: string[];
}

export interface SalaryStats {
  currency: string;
  median: number | null;
  p25: number | null;
  p75: number | null;
  min?: number | null;
  max?: number | null;
  disclosure_pct: number;
  predicted_excluded?: boolean;
  sample_size?: number;
}

export interface Recommendations {
  target_title?: string;
  title?: string;
  salary_band?: string;
  top_skills?: string[];
  jd_opener?: string;
  notes?: string[];
}

export interface Outlook {
  label: OutlookLabel;
  reason: string;
  score?: number;
}

export interface BriefData {
  title?: string;
  summary: string;
  outlook: Outlook;
  salary?: SalaryStats;
  skills?: SkillCount[];
  insights: Insight[];
  recommendations: Recommendations;
  run_notes?: string[];
  evidence_map?: Record<string, PostingEvidence>;
}

export interface RunStats {
  total_fetched?: number;
  deduped_count?: number;
  filtered_count?: number;
  salary?: SalaryStats;
  skills?: SkillCount[];
  postings?: PostingEvidence[];
  fx_rates?: Record<string, number>;
  cache_used?: boolean;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  node: string;
  message: string;
  level?: 'info' | 'warn' | 'error';
}

export interface RunDetail {
  id: string;
  status: RunStatus;
  request: HireRequest;
  brief: BriefData | null;
  stats: RunStats | null;
  run_notes: string[];
  current_interrupt: InterruptPayload | null;
  logs: LogEntry[];
  created_at: string;
  updated_at?: string;
  outlook_label?: OutlookLabel | null;
}

export interface RunSummary {
  id: string;
  status: RunStatus;
  request: HireRequest;
  outlook_label?: OutlookLabel | null;
  created_at: string;
}

export type SSEEvent =
  | { event: 'run_started'; data: { run_id: string; thread_id?: string; request?: HireRequest } }
  | { event: 'node_start'; data: { run_id?: string; node: string; message?: string; timestamp?: string } }
  | { event: 'node_end'; data: { run_id?: string; node: string; status?: 'done' | 'failed'; message?: string; timestamp?: string; summary?: Record<string, unknown> } }
  | { event: 'log'; data: { run_id?: string; node?: string; message: string; timestamp?: string; ts?: string; level?: 'info' | 'warn' | 'error' } }
  | { event: 'interrupt'; data: InterruptPayload & { run_id?: string; thread_id?: string; payload?: InterruptPayload } }
  | { event: 'complete'; data: { run_id?: string; status?: RunStatus; brief?: BriefData; stats?: RunStats; run_notes?: string[]; request?: HireRequest } }
  | { event: 'error'; data: { run_id?: string; message: string; node?: string } };
