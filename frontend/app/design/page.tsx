'use client';

import React, { useMemo, useState } from 'react';
import { Header } from '@/components/ui/Header';
import { BlockButton } from '@/components/ui/BlockButton';
import { Input, Textarea } from '@/components/ui/Input';
import { Chip } from '@/components/ui/Chip';
import { Card } from '@/components/ui/Card';
import { TiltCard } from '@/components/ui/TiltCard';
import { StickyNote } from '@/components/ui/StickyNote';
import { ConfidenceStamp } from '@/components/ui/ConfidenceStamp';
import { OutlookMeter } from '@/components/ui/OutlookMeter';
import { SalaryBand } from '@/components/ui/SalaryBand';
import { SkillBlocks } from '@/components/ui/SkillBlocks';
import { EvidenceDrawer } from '@/components/ui/EvidenceDrawer';
import { InsightRow } from '@/components/ui/InsightRow';
import { RunNotesStrip } from '@/components/ui/RunNotesStrip';
import {
  DEFAULT_GRAPH_NODES,
  GraphStrip,
  type GraphNodeItem,
} from '@/components/ui/GraphStrip';
import { LogLine } from '@/components/ui/LogLine';
import { MemoryChip } from '@/components/ui/MemoryChip';
import { ToastCard, useToast } from '@/components/ui/Toast';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import type { GraphNodeId, Insight, LogEntry, PostingEvidence } from '@/lib/types';

const SAMPLE_POSTINGS: PostingEvidence[] = [
  {
    id: 'adz-90124',
    title: 'Senior Data Analyst — Growth & Funnel',
    company: 'Razorpay',
    location: 'Bengaluru, Karnataka',
    date: '2026-12-10',
    salary_min: 1800000,
    salary_max: 2400000,
    salary_currency: 'INR',
    redirect_url: 'https://example.com/jobs/adz-90124',
  },
  {
    id: 'adz-90125',
    title: 'Data Analyst II (SQL / dbt)',
    company: 'Swiggy',
    location: 'Bengaluru, Karnataka',
    date: '2026-12-11',
    salary_min: 1400000,
    salary_max: 1900000,
    salary_currency: 'INR',
    salary_is_predicted: '1',
    redirect_url: 'https://example.com/jobs/adz-90125',
  },
  {
    id: 'adz-90126',
    title: 'Product Data Analyst',
    company: 'Cred',
    location: 'Bengaluru, Karnataka',
    date: '2026-12-12',
    redirect_url: 'https://example.com/jobs/adz-90126',
  },
];

const SAMPLE_INSIGHTS: Insight[] = [
  {
    text: '78% of mid-to-senior analyst postings in Bengaluru require production SQL paired with at least one BI layer (Tableau or Power BI).',
    confidence: 'High',
    n: 42,
    posting_ids: ['adz-90124', 'adz-90125', 'adz-90126'],
  },
  {
    text: 'Hybrid 3-day-onsite schedules appear in 54% of local fintech listings, shortening time-to-accept when disclosed upfront.',
    confidence: 'Medium',
    n: 18,
    posting_ids: ['adz-90124', 'adz-90126'],
  },
  {
    text: 'Explicit dbt + Snowflake experience commands an ~18% median premium in seed-to-Series B startups.',
    confidence: 'Low',
    n: 7,
    posting_ids: ['adz-90125'],
  },
];

const SAMPLE_LOGS: LogEntry[] = [
  {
    id: 'log-1',
    timestamp: '2026-12-14T05:01:02Z',
    node: 'intake',
    message: 'Loaded user prefs: currency=INR, seniority=senior',
  },
  {
    id: 'log-2',
    timestamp: '2026-12-14T05:01:05Z',
    node: 'fetch',
    message: 'Fetched 150 postings from Adzuna (/jobs/in/search/1..3)',
  },
  {
    id: 'log-3',
    timestamp: '2026-12-14T05:01:08Z',
    node: 'broaden',
    message: 'Relevance filter kept 19 postings (<25); broadening title query (retry 1/2)',
    level: 'warn',
  },
  {
    id: 'log-4',
    timestamp: '2026-12-14T05:01:12Z',
    node: 'stats',
    message: 'Failed to parse 2 malformed salary bounds; excluded from median',
    level: 'error',
  },
];

const COLOR_SWATCHES = [
  { name: '--paper', className: 'bg-paper text-ink' },
  { name: '--card', className: 'bg-card text-ink' },
  { name: '--ink', className: 'bg-ink text-paper' },
  { name: '--yellow', className: 'bg-yellow text-[#111111]' },
  { name: '--blue', className: 'bg-blue text-[#111111]' },
  { name: '--green', className: 'bg-green text-[#111111]' },
  { name: '--orange', className: 'bg-orange text-[#111111]' },
  { name: '--red', className: 'bg-red text-[#111111]' },
  { name: '--tape', className: 'bg-tape text-[#111111]' },
  { name: '--kraft', className: 'bg-kraft text-ink' },
];

export default function DesignSystemPage() {
  const { pushToast } = useToast();

  const [chipSelected, setChipSelected] = useState<'remote' | 'hybrid' | 'onsite'>('hybrid');
  const [noteOne, setNoteOne] = useState('Hybrid (3 days)');
  const [noteTwo, setNoteTwo] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedGraphNode, setSelectedGraphNode] = useState<GraphNodeId | null>(null);
  const [memCurrency, setMemCurrency] = useState('INR');
  const [memLocation, setMemLocation] = useState('Bengaluru');

  const demoGraphNodes: GraphNodeItem[] = useMemo(
    () =>
      DEFAULT_GRAPH_NODES.map((n) => {
        if (['intake', 'check_clarity', 'clarify', 'plan', 'plan_approval'].includes(n.id)) {
          return { ...n, status: 'done' };
        }
        if (n.id === 'fetch') return { ...n, status: 'running' };
        if (n.id === 'broaden') return { ...n, status: 'paused' };
        if (n.id === 'verify') return { ...n, status: 'failed' };
        return { ...n, status: 'idle' };
      }),
    [],
  );

  const filteredDemoLogs = useMemo(() => {
    if (!selectedGraphNode) return SAMPLE_LOGS;
    return SAMPLE_LOGS.filter((l) => l.node === selectedGraphNode);
  }, [selectedGraphNode]);

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col">
      <Header />

      <main className="flex-1 max-w-[1200px] w-full mx-auto px-16 sm:px-24 py-32 flex flex-col gap-48">
        <header className="flex flex-col md:flex-row md:items-end justify-between gap-16 pb-24 border-b-3 border-ink">
          <div className="flex flex-col gap-8">
            <span className="text-label uppercase text-ink-soft">
              Paper Desk Design System
            </span>
            <h1 className="text-h1 sm:text-display font-bold text-ink">
              Component Showcase
            </h1>
            <p className="text-body text-ink-soft max-w-[680px]">
              Flat paper base, hard 3px ink outlines, solid offset shadows, zero
              blur, zero gradients, zero glass. Every interactive component and
              state is live below.
            </p>
          </div>
          <ThemeToggle />
        </header>

        {/* 1. Tokens & Typography */}
        <section className="flex flex-col gap-24">
          <h2 className="text-h2 font-bold text-ink">1. Color Tokens &amp; Type Scale</h2>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-16">
            {COLOR_SWATCHES.map((swatch) => (
              <div
                key={swatch.name}
                className={[
                  'p-16 border-3 border-ink shadow-sm font-mono text-[13px] font-bold',
                  swatch.className,
                ].join(' ')}
              >
                {swatch.name}
              </div>
            ))}
          </div>
          <Card padding="md" className="flex flex-col gap-12">
            <p className="text-display font-bold">Display 56/60 Space Grotesk</p>
            <p className="text-h1 font-bold">H1 40/44 Page Title</p>
            <p className="text-h2 font-bold">H2 28/34 Section Title</p>
            <p className="text-h3 font-bold">H3 20/26 Card Title</p>
            <p className="text-body">Body 16/24 Default Copy</p>
            <p className="font-mono text-mono-lg tabular-nums">
              Mono-LG 32/36 INR 8.4L · n = 42
            </p>
            <p className="font-mono text-mono tabular-nums">
              Mono 14/20 IDs, counts, log lines
            </p>
          </Card>
        </section>

        {/* 2. BlockButton */}
        <section className="flex flex-col gap-16">
          <h2 className="text-h2 font-bold text-ink">2. BlockButton</h2>
          <Card padding="md" className="flex flex-wrap items-center gap-16">
            <BlockButton variant="primary">Primary Action</BlockButton>
            <BlockButton variant="secondary">Secondary</BlockButton>
            <BlockButton variant="danger">Danger</BlockButton>
            <BlockButton variant="ghost">Ghost Border</BlockButton>
            <BlockButton variant="primary" loading>
              Loading
            </BlockButton>
            <BlockButton variant="primary" disabled>
              Disabled
            </BlockButton>
          </Card>
        </section>

        {/* 3. Input & Textarea */}
        <section className="flex flex-col gap-16">
          <h2 className="text-h2 font-bold text-ink">3. Input &amp; Textarea</h2>
          <Card padding="md" className="grid grid-cols-1 md:grid-cols-2 gap-24">
            <Input
              label="Default Input"
              placeholder="e.g. Staff Product Designer"
              helperText="Blue 3px focus outline offset 3px."
            />
            <Input
              label="Error Input"
              defaultValue="???"
              error="Role title must contain at least 2 characters."
            />
            <Input
              label="Disabled Input"
              defaultValue="Locked value"
              disabled
            />
            <Textarea
              label="Textarea"
              placeholder="Paste hiring manager notes..."
              rows={3}
            />
          </Card>
        </section>

        {/* 4. Chip & MemoryChip */}
        <section className="flex flex-col gap-16">
          <h2 className="text-h2 font-bold text-ink">4. Chip &amp; MemoryChip</h2>
          <Card padding="md" className="flex flex-col gap-24">
            <div className="flex flex-wrap items-center gap-12">
              {(['remote', 'hybrid', 'onsite'] as const).map((mode) => (
                <Chip
                  key={mode}
                  selected={chipSelected === mode}
                  onClick={() => setChipSelected(mode)}
                >
                  {mode.toUpperCase()}
                </Chip>
              ))}
              <Chip disabled>Disabled Chip</Chip>
            </div>

            <div className="flex flex-wrap items-center gap-12 pt-16 border-t-2 border-dashed border-ink">
              <MemoryChip
                label="Currency"
                value={memCurrency}
                options={['USD', 'INR', 'GBP', 'EUR']}
                onSave={(v) => setMemCurrency(v)}
              />
              <MemoryChip
                label="Location"
                value={memLocation}
                onSave={(v) => setMemLocation(v)}
              />
            </div>
          </Card>
        </section>

        {/* 5. Card & TiltCard */}
        <section className="flex flex-col gap-16">
          <h2 className="text-h2 font-bold text-ink">5. Card &amp; TiltCard</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-24">
            <Card padding="md">
              <h3 className="text-h3 font-bold mb-8">Plain Card</h3>
              <p className="text-small text-ink-soft">
                3px border, radius 0, shadow-md.
              </p>
            </Card>
            <Card tape="left" padding="md">
              <h3 className="text-h3 font-bold mb-8">Taped Card</h3>
              <p className="text-small text-ink-soft">
                Tape strip rotated -3° on top corner.
              </p>
            </Card>
            <TiltCard tape="right" padding="md">
              <h3 className="text-h3 font-bold mb-8">Interactive TiltCard</h3>
              <p className="text-small text-ink-soft">
                Move pointer over this card for 3D perspective tilt (±6°).
              </p>
            </TiltCard>
          </div>
        </section>

        {/* 6. StickyNote */}
        <section className="flex flex-col gap-16">
          <h2 className="text-h2 font-bold text-ink">6. StickyNote (Clarify Pause)</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-24">
            <StickyNote
              index={0}
              question="What work arrangement should we prioritize?"
              suggestions={['Remote only', 'Hybrid (3 days)', 'On-site']}
              value={noteOne}
              onChange={setNoteOne}
            />
            <StickyNote
              index={1}
              question="Is domain experience in payments or fintech required?"
              suggestions={['Required', 'Nice to have', 'Domain agnostic']}
              value={noteTwo}
              onChange={setNoteTwo}
            />
          </div>
        </section>

        {/* 7. ConfidenceStamp & OutlookMeter */}
        <section className="flex flex-col gap-16">
          <h2 className="text-h2 font-bold text-ink">
            7. ConfidenceStamp &amp; OutlookMeter
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-24">
            <Card padding="md" className="flex flex-wrap items-center justify-around gap-24">
              <ConfidenceStamp confidence="High" n={42} />
              <ConfidenceStamp confidence="Medium" n={18} />
              <ConfidenceStamp confidence="Low" n={6} />
            </Card>

            <Card padding="md" className="flex flex-col gap-24">
              <OutlookMeter
                label="Favourable"
                reason="High posting volume with low employer concentration."
              />
              <OutlookMeter
                label="Competitive"
                reason="Moderate volume; 3 top firms account for 38% of demand."
              />
              <OutlookMeter
                label="Hard to fill"
                reason="Low volume, wide pay spread, and scarce specialized stack."
              />
            </Card>
          </div>
        </section>

        {/* 8. SalaryBand & SkillBlocks */}
        <section className="flex flex-col gap-16">
          <h2 className="text-h2 font-bold text-ink">
            8. SalaryBand &amp; SkillBlocks
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-24">
            <Card padding="md" className="flex flex-col gap-24">
              <SalaryBand
                salary={{
                  currency: 'INR',
                  min: 480000,
                  p25: 650000,
                  median: 840000,
                  p75: 1180000,
                  max: 1600000,
                  disclosure_pct: 62,
                  predicted_excluded: true,
                }}
              />
              <SalaryBand salary={null} />
            </Card>

            <Card padding="md">
              <SkillBlocks
                skills={[
                  { name: 'SQL', count: 42 },
                  { name: 'Python', count: 34 },
                  { name: 'Tableau', count: 28 },
                  { name: 'dbt', count: 19 },
                  { name: 'Airflow', count: 11 },
                ]}
              />
            </Card>
          </div>
        </section>

        {/* 9. InsightRow & EvidenceDrawer */}
        <section className="flex flex-col gap-16">
          <h2 className="text-h2 font-bold text-ink">
            9. InsightRow &amp; EvidenceDrawer
          </h2>
          <Card padding="md">
            {SAMPLE_INSIGHTS.map((insight, idx) => (
              <InsightRow
                key={idx}
                insight={insight}
                isExpanded={drawerOpen}
                onInspectEvidence={() => setDrawerOpen(true)}
              />
            ))}
          </Card>
        </section>

        {/* 10. GraphStrip & LogLine */}
        <section className="flex flex-col gap-16">
          <h2 className="text-h2 font-bold text-ink">
            10. GraphStrip &amp; LogLine
          </h2>
          <GraphStrip
            nodes={demoGraphNodes}
            selectedNode={selectedGraphNode}
            onSelectNode={setSelectedGraphNode}
            retries={1}
          />
          <Card padding="md">
            {filteredDemoLogs.map((entry) => (
              <LogLine key={entry.id} entry={entry} />
            ))}
          </Card>
        </section>

        {/* 11. RunNotesStrip */}
        <section className="flex flex-col gap-16">
          <h2 className="text-h2 font-bold text-ink">11. RunNotesStrip</h2>
          <RunNotesStrip
            notes={[
              'Clarify Q1: "Work arrangement?" -> "Hybrid (3 days)"',
              'FX conversion: 1 USD = 83.50 INR (static session rate)',
              'Dedupe key: id, then normalized (title, company, city)',
              'CACHE: Served Adzuna page 2 from postings_cache after 429 backoff; confidence lowered.',
            ]}
          />
        </section>

        {/* 12. Toast, EmptyState, Skeleton */}
        <section className="flex flex-col gap-16 pb-48">
          <h2 className="text-h2 font-bold text-ink">
            12. Toast, EmptyState &amp; Skeleton
          </h2>

          <Card padding="md" className="flex flex-col gap-24">
            <div className="flex flex-wrap gap-12">
              <BlockButton
                variant="secondary"
                onClick={() =>
                  pushToast({
                    tone: 'info',
                    title: 'Graph running',
                    message: 'Fetching page 2 from Adzuna...',
                  })
                }
              >
                Trigger Info Toast
              </BlockButton>
              <BlockButton
                variant="primary"
                onClick={() =>
                  pushToast({
                    tone: 'success',
                    title: 'Brief ready',
                    message: 'Verified 42 postings with zero errors.',
                  })
                }
              >
                Trigger Success Toast
              </BlockButton>
              <BlockButton
                variant="danger"
                onClick={() =>
                  pushToast({
                    tone: 'error',
                    title: 'Rate limit',
                    message: 'Adzuna 429; falling back to cache.',
                  })
                }
              >
                Trigger Error Toast
              </BlockButton>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-16">
              <ToastCard
                toast={{
                  id: 'preview-1',
                  tone: 'success',
                  title: 'Success Toast',
                  message: 'Brief verified against computed stats.',
                }}
              />
              <ToastCard
                toast={{
                  id: 'preview-2',
                  tone: 'warning',
                  title: 'Cache Fallback',
                  message: 'Served from local SQLite postings cache.',
                }}
              />
            </div>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-24">
            <EmptyState
              message="No postings matched your narrow filter after 2 broaden attempts."
              actionLabel="Adjust Role Request"
              onAction={() =>
                pushToast({
                  tone: 'info',
                  message: 'EmptyState action clicked!',
                })
              }
            />

            <Card padding="md" className="flex flex-col gap-12">
              <Skeleton variant="line" className="w-3/4" />
              <Skeleton variant="block" />
              <Skeleton variant="card" />
            </Card>
          </div>
        </section>
      </main>

      <EvidenceDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Sample Posting Evidence (n = 3)"
        postings={SAMPLE_POSTINGS}
      />
    </div>
  );
}
