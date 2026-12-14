'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowRight, CheckCircle2, Plus, Trash2 } from 'lucide-react';
import { getRun } from '@/lib/api';
import { toGraphNodeItems, useRunStream } from '@/lib/run-stream-context';
import { Header } from '@/components/ui/Header';
import { Card } from '@/components/ui/Card';
import { BlockButton } from '@/components/ui/BlockButton';
import { Input } from '@/components/ui/Input';
import { StickyNote } from '@/components/ui/StickyNote';
import { GraphStrip } from '@/components/ui/GraphStrip';
import { LogLine } from '@/components/ui/LogLine';
import { Skeleton } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { useToast } from '@/components/ui/Toast';
import type {
  ClarifyingQuestion,
  GraphNodeId,
  RunDetail,
  RunStatus,
} from '@/lib/types';

const STATUS_BADGE: Record<RunStatus, { label: string; classes: string }> = {
  running: { label: 'Running', classes: 'bg-blue text-[#111111]' },
  paused: { label: 'Paused — Input Needed', classes: 'bg-yellow text-[#111111]' },
  completed: { label: 'Completed', classes: 'bg-green text-[#111111]' },
  failed: { label: 'Failed', classes: 'bg-red text-[#111111]' },
};

function normalizeQuestions(
  raw: Array<string | ClarifyingQuestion>,
  suggestions?: string[][],
): ClarifyingQuestion[] {
  return raw.slice(0, 3).map((item, idx) =>
    typeof item === 'string'
      ? {
          id: `q-${idx}`,
          question: item,
          suggestions: Array.isArray(suggestions?.[idx]) ? suggestions[idx] : [],
        }
      : {
          id: item.id || `q-${idx}`,
          ...item,
          suggestions:
            item.suggestions && item.suggestions.length > 0
              ? item.suggestions
              : Array.isArray(suggestions?.[idx])
                ? suggestions[idx]
                : [],
        },
  );
}

export default function LiveRunPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const runId = params.id;
  const { runs, resumeRun, hydrateFromDetail } = useRunStream();
  const { pushToast } = useToast();

  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<GraphNodeId | null>(null);

  // Clarify state
  const [answers, setAnswers] = useState<string[]>([]);

  // Plan approval state
  const [titles, setTitles] = useState<string[]>([]);
  const [newTitle, setNewTitle] = useState('');
  const [resuming, setResuming] = useState(false);

  const liveRun = runs[runId];

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);

    getRun(runId)
      .then((res) => {
        if (!active) return;
        setDetail(res);
        hydrateFromDetail(res);
      })
      .catch((err) => {
        if (!active) return;
        if (!liveRun) {
          setLoadError(
            err instanceof Error ? err.message : 'Unable to load run.',
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [runId, hydrateFromDetail]);

  const effectiveStatus: RunStatus =
    liveRun?.status ?? detail?.status ?? 'running';
  const effectiveInterrupt =
    liveRun?.interrupt ?? detail?.current_interrupt ?? null;
  const effectiveLogs = useMemo(
    () => (liveRun?.logs?.length ? liveRun.logs : detail?.logs ?? []),
    [liveRun?.logs, detail?.logs],
  );
  const graphNodes = useMemo(
    () => toGraphNodeItems(liveRun?.nodes),
    [liveRun?.nodes],
  );

  // Sync question/plan inputs when an interrupt arrives
  useEffect(() => {
    if (!effectiveInterrupt) return;
    if (effectiveInterrupt.type === 'clarify') {
      const qs = normalizeQuestions(
        effectiveInterrupt.questions || [],
        effectiveInterrupt.suggestions,
      );
      setAnswers((prev) =>
        qs.map((_, idx) => prev[idx] ?? ''),
      );
    } else if (effectiveInterrupt.type === 'plan_approval') {
      setTitles(effectiveInterrupt.plan?.titles || []);
    }
  }, [effectiveInterrupt]);

  // Auto-navigate to brief shortly after completion during live watch
  useEffect(() => {
    if (liveRun?.status === 'completed' && !liveRun.isStreaming) {
      const timer = window.setTimeout(() => {
        router.push(`/runs/${runId}/brief`);
      }, 1200);
      return () => window.clearTimeout(timer);
    }
  }, [liveRun?.status, liveRun?.isStreaming, router, runId]);

  const filteredLogs = useMemo(() => {
    if (!selectedNode) return effectiveLogs;
    return effectiveLogs.filter(
      (entry) => entry.node === selectedNode,
    );
  }, [effectiveLogs, selectedNode]);

  const handleResumeClarify = async (e: React.FormEvent) => {
    e.preventDefault();
    setResuming(true);
    try {
      await resumeRun(runId, { answers });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Resume failed',
        message: err instanceof Error ? err.message : 'Failed to resume run.',
      });
    } finally {
      setResuming(false);
    }
  };

  const handleApprovePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedTitles = titles.map((t) => t.trim()).filter(Boolean);
    if (cleanedTitles.length === 0) {
      pushToast({
        tone: 'warning',
        title: 'Title required',
        message: 'Keep at least one job title variant before approving.',
      });
      return;
    }
    setResuming(true);
    try {
      const basePlan =
        effectiveInterrupt?.type === 'plan_approval'
          ? effectiveInterrupt.plan
          : { titles: cleanedTitles, location: detail?.request.location || '' };

      await resumeRun(runId, {
        approved: true,
        plan: {
          ...basePlan,
          titles: cleanedTitles,
        },
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Approval failed',
        message: err instanceof Error ? err.message : 'Failed to approve plan.',
      });
    } finally {
      setResuming(false);
    }
  };

  const handleAddTitle = () => {
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    setTitles((prev) => [...prev, trimmed]);
    setNewTitle('');
  };

  const badge = STATUS_BADGE[effectiveStatus];

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col">
      <Header />

      <main className="flex-1 max-w-[1200px] w-full mx-auto px-16 sm:px-24 py-32 flex flex-col gap-24">
        {loading && !liveRun ? (
          <div className="flex flex-col gap-16">
            <Skeleton variant="block" className="w-[320px]" />
            <Skeleton variant="card" />
            <Skeleton variant="card" />
          </div>
        ) : loadError ? (
          <EmptyState
            message={loadError}
            actionLabel="Back to New Run"
            onAction={() => router.push('/')}
          />
        ) : (
          <>
            {/* Run Header Bar */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-16">
              <div className="flex flex-col gap-8">
                <div className="flex flex-wrap items-center gap-12">
                  <span
                    className={[
                      'inline-flex items-center px-12 py-4 border-2 border-ink font-mono text-[12px] font-bold uppercase tracking-[0.08em]',
                      badge.classes,
                    ].join(' ')}
                  >
                    {badge.label}
                  </span>
                  <span className="font-mono text-[12px] text-ink-soft">
                    RUN #{runId.slice(0, 8)}
                  </span>
                </div>
                <h1 className="text-h1 font-bold text-ink">
                  {detail?.request.role || 'Live Market Run'}
                  {detail?.request.location ? (
                    <span className="text-ink-soft font-medium">
                      {' '}
                      · {detail.request.location}
                    </span>
                  ) : null}
                </h1>
              </div>

              {effectiveStatus === 'completed' ? (
                <Link href={`/runs/${runId}/brief`}>
                  <BlockButton variant="primary">
                    <span className="inline-flex items-center gap-8">
                      <CheckCircle2
                        className="w-[18px] h-[18px]"
                        aria-hidden="true"
                      />
                      <span>View Market Brief</span>
                      <ArrowRight
                        className="w-[18px] h-[18px]"
                        aria-hidden="true"
                      />
                    </span>
                  </BlockButton>
                </Link>
              ) : null}
            </div>

            {/* Graph Strip */}
            <GraphStrip
              nodes={graphNodes}
              selectedNode={selectedNode}
              onSelectNode={setSelectedNode}
              retries={liveRun?.retries ?? 0}
            />

            {/* Human-in-the-loop Pause Cards */}
            {effectiveStatus === 'paused' &&
            effectiveInterrupt?.type === 'clarify' ? (
              <section aria-label="Clarifying questions" className="flex flex-col gap-24">
                <div className="flex flex-col gap-4">
                  <span className="text-label uppercase text-ink-soft">
                    Checkpoint 1 · Clarify Request
                  </span>
                  <h2 className="text-h2 font-bold text-ink">
                    Quick questions before we search
                  </h2>
                </div>

                <form
                  onSubmit={handleResumeClarify}
                  className="flex flex-col gap-24"
                >
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-24">
                    {normalizeQuestions(
                      effectiveInterrupt.questions || [],
                      effectiveInterrupt.suggestions,
                    ).map(
                      (q, idx) => (
                        <StickyNote
                          key={q.id || idx}
                          index={idx}
                          question={q.question}
                          suggestions={q.suggestions}
                          value={answers[idx] ?? ''}
                          onChange={(val) =>
                            setAnswers((prev) => {
                              const next = [...prev];
                              next[idx] = val;
                              return next;
                            })
                          }
                        />
                      ),
                    )}
                  </div>

                  <div className="flex justify-end">
                    <BlockButton
                      type="submit"
                      variant="primary"
                      loading={resuming}
                    >
                      Resume Run
                    </BlockButton>
                  </div>
                </form>
              </section>
            ) : null}

            {effectiveStatus === 'paused' &&
            effectiveInterrupt?.type === 'plan_approval' ? (
              <section aria-label="Search plan approval">
                <Card tape="right" padding="lg">
                  <form
                    onSubmit={handleApprovePlan}
                    className="flex flex-col gap-24"
                  >
                    <div className="flex flex-col gap-8">
                      <span className="text-label uppercase text-ink-soft">
                        Checkpoint 2 · Plan Approval
                      </span>
                      <h2 className="text-h2 font-bold text-ink">
                        Review title variants before fetching Adzuna jobs
                      </h2>
                      <p className="text-small text-ink-soft">
                        Location:{' '}
                        <strong className="text-ink">
                          {effectiveInterrupt.plan?.location ||
                            detail?.request.location}
                        </strong>
                        {effectiveInterrupt.plan?.target_n ? (
                          <>
                            {' '}
                            · Target sample:{' '}
                            <span className="font-mono font-bold text-ink">
                              {effectiveInterrupt.plan.target_n}
                            </span>{' '}
                            postings
                          </>
                        ) : null}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-12">
                      {titles.map((title, idx) => (
                        <div
                          key={`${idx}-${title}`}
                          className="flex items-center gap-8 p-8 border-3 border-ink bg-paper shadow-sm"
                        >
                          <input
                            type="text"
                            aria-label={`Search title variant ${idx + 1}`}
                            value={title}
                            onChange={(e) => {
                              const val = e.target.value;
                              setTitles((prev) =>
                                prev.map((t, i) => (i === idx ? val : t)),
                              );
                            }}
                            className="flex-1 min-w-0 min-h-[36px] px-8 bg-card text-ink border-2 border-ink rounded-[4px] font-sans text-small font-bold"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setTitles((prev) =>
                                prev.filter((_, i) => i !== idx),
                              )
                            }
                            aria-label={`Remove title ${title}`}
                            className="inline-flex items-center justify-center w-[36px] h-[36px] border-2 border-ink rounded-[4px] bg-red text-[#111111] shrink-0"
                          >
                            <Trash2
                              className="w-[16px] h-[16px]"
                              aria-hidden="true"
                            />
                          </button>
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-col sm:flex-row gap-12 items-stretch sm:items-end">
                      <div className="flex-1">
                        <Input
                          label="Add Title Variant"
                          placeholder="e.g. Analytics Engineer"
                          value={newTitle}
                          onChange={(e) => setNewTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddTitle();
                            }
                          }}
                        />
                      </div>
                      <BlockButton
                        type="button"
                        variant="secondary"
                        onClick={handleAddTitle}
                      >
                        <span className="inline-flex items-center gap-8">
                          <Plus
                            className="w-[16px] h-[16px]"
                            aria-hidden="true"
                          />
                          <span>Add Title</span>
                        </span>
                      </BlockButton>
                    </div>

                    <div className="pt-16 border-t-2 border-dashed border-ink flex justify-end">
                      <BlockButton
                        type="submit"
                        variant="primary"
                        loading={resuming}
                      >
                        Approve &amp; Fetch Jobs
                      </BlockButton>
                    </div>
                  </form>
                </Card>
              </section>
            ) : null}

            {/* Live Logs Card */}
            <Card padding="md" className="flex flex-col gap-16">
              <div className="flex flex-wrap items-center justify-between gap-12">
                <div>
                  <h2 className="text-h3 font-bold text-ink">Execution Log</h2>
                  <p className="text-small text-ink-soft">
                    {selectedNode
                      ? `Filtered by node: ${selectedNode}`
                      : 'Click any graph node above to filter log lines.'}
                  </p>
                </div>
                <span className="font-mono text-[12px] text-ink-soft tabular-nums">
                  {filteredLogs.length} lines
                </span>
              </div>

              <div
                aria-live="polite"
                className="max-h-[380px] overflow-y-auto px-12 border-2 border-ink bg-paper"
              >
                {filteredLogs.length === 0 ? (
                  <p className="py-24 font-mono text-small text-ink-soft">
                    {effectiveStatus === 'running'
                      ? 'Waiting for next node event...'
                      : 'No log lines match this filter.'}
                  </p>
                ) : (
                  filteredLogs.map((entry) => (
                    <LogLine key={entry.id} entry={entry} />
                  ))
                )}
              </div>

              {effectiveStatus === 'running' ? (
                <div className="flex flex-col gap-8">
                  <Skeleton variant="line" label="Agent step in progress" />
                </div>
              ) : null}
            </Card>
          </>
        )}
      </main>
    </div>
  );
}
