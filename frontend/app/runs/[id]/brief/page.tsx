'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { ArrowLeft, Copy, Download, FileText } from 'lucide-react';
import { getBriefMarkdown, getRun } from '@/lib/api';
import { staggerChild, staggerParent } from '@/lib/motion';
import { useRunStream } from '@/lib/run-stream-context';
import { Header } from '@/components/ui/Header';
import { TiltCard } from '@/components/ui/TiltCard';
import { BlockButton } from '@/components/ui/BlockButton';
import { OutlookMeter } from '@/components/ui/OutlookMeter';
import { SalaryBand } from '@/components/ui/SalaryBand';
import { SkillBlocks } from '@/components/ui/SkillBlocks';
import { InsightRow } from '@/components/ui/InsightRow';
import { EvidenceDrawer } from '@/components/ui/EvidenceDrawer';
import { RunNotesStrip } from '@/components/ui/RunNotesStrip';
import { Skeleton } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { useToast } from '@/components/ui/Toast';
import type {
  BriefData,
  Insight,
  PostingEvidence,
  RunDetail,
} from '@/lib/types';

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function buildFallbackMarkdown(run: RunDetail, brief: BriefData): string {
  const lines: string[] = [
    `# ${brief.title || `${run.request.role} — ${run.request.location}`}`,
    '',
    `## Summary`,
    brief.summary,
    '',
    `## Hiring Outlook: ${brief.outlook?.label ?? 'Competitive'}`,
    brief.outlook?.reason ?? '',
    '',
    `## Key Insights`,
    ...(brief.insights ?? []).map(
      (i) => `- [${i.confidence}, n=${i.n}] ${i.text}`,
    ),
  ];
  if (brief.recommendations?.jd_opener) {
    lines.push('', '## Recommended JD Opener', brief.recommendations.jd_opener);
  }
  return lines.join('\n');
}

export default function BriefPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const runId = params.id;
  const { runs } = useRunStream();
  const { pushToast } = useToast();

  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeInsight, setActiveInsight] = useState<Insight | null>(null);
  const [exportingMd, setExportingMd] = useState(false);

  const liveRun = runs[runId];

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    getRun(runId)
      .then((res) => {
        if (active) setDetail(res);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Unable to load market brief.',
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [runId]);

  const brief = detail?.brief ?? liveRun?.brief ?? null;
  const stats = detail?.stats ?? liveRun?.stats ?? null;
  const runNotes = brief?.run_notes?.length
    ? brief.run_notes
    : detail?.run_notes?.length
      ? detail.run_notes
      : liveRun?.runNotes ?? [];

  const postingsMap = useMemo(() => {
    const map = new Map<string, PostingEvidence>();
    if (brief?.evidence_map) {
      for (const [k, v] of Object.entries(brief.evidence_map)) {
        map.set(k, v);
      }
    }
    if (stats?.postings) {
      for (const p of stats.postings) {
        map.set(p.id, p);
      }
    }
    return map;
  }, [brief?.evidence_map, stats?.postings]);

  const drawerPostings = useMemo(() => {
    if (!activeInsight) return [];
    return (activeInsight.posting_ids ?? [])
      .map((id) => postingsMap.get(id))
      .filter((p): p is PostingEvidence => Boolean(p));
  }, [activeInsight, postingsMap]);

  const handleExportJson = () => {
    if (!brief) return;
    triggerDownload(
      `tallyquill-brief-${runId.slice(0, 8)}.json`,
      JSON.stringify({ run_id: runId, request: detail?.request, stats, brief, run_notes: runNotes }, null, 2),
      'application/json',
    );
    pushToast({
      tone: 'success',
      title: 'Exported JSON',
      message: 'Brief JSON downloaded.',
    });
  };

  const handleExportMarkdown = async () => {
    if (!brief) return;
    setExportingMd(true);
    try {
      const md = await getBriefMarkdown(runId);
      triggerDownload(
        `tallyquill-brief-${runId.slice(0, 8)}.md`,
        md,
        'text/markdown',
      );
      pushToast({
        tone: 'success',
        title: 'Exported Markdown',
        message: 'Brief Markdown downloaded.',
      });
    } catch (err) {
      if (detail) {
        triggerDownload(
          `tallyquill-brief-${runId.slice(0, 8)}.md`,
          buildFallbackMarkdown(detail, brief),
          'text/markdown',
        );
        pushToast({
          tone: 'info',
          title: 'Exported Markdown',
          message: 'Generated Markdown locally from loaded brief.',
        });
      } else {
        pushToast({
          tone: 'error',
          title: 'Export failed',
          message:
            err instanceof Error
              ? err.message
              : 'Could not export Markdown brief.',
        });
      }
    } finally {
      setExportingMd(false);
    }
  };

  const handleCopyJdOpener = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      pushToast({
        tone: 'success',
        title: 'Copied',
        message: 'JD opener copied to clipboard.',
      });
    } catch {
      pushToast({
        tone: 'error',
        title: 'Copy failed',
        message: 'Clipboard permission unavailable.',
      });
    }
  };

  const salaryData = brief?.salary ?? stats?.salary ?? null;
  const skillData = brief?.skills?.length
    ? brief.skills
    : stats?.skills ?? [];

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col">
      <Header />

      <main className="flex-1 max-w-[1200px] w-full mx-auto px-16 sm:px-24 py-32 flex flex-col gap-24">
        {loading && !brief ? (
          <div className="flex flex-col gap-24">
            <Skeleton variant="block" className="w-[420px]" />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-24">
              <Skeleton variant="card" />
              <Skeleton variant="card" />
              <Skeleton variant="card" />
              <Skeleton variant="card" />
            </div>
          </div>
        ) : error && !brief ? (
          <EmptyState
            message={error}
            actionLabel="Back to History"
            onAction={() => router.push('/history')}
          />
        ) : !brief ? (
          <EmptyState
            message="This run does not have a finalized brief yet."
            actionLabel="View Live Run"
            onAction={() => router.push(`/runs/${runId}`)}
          />
        ) : (
          <>
            {/* Brief Title & Actions */}
            <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-24">
              <div className="flex flex-col gap-12">
                <Link
                  href={`/runs/${runId}`}
                  className="inline-flex items-center gap-8 self-start min-h-[44px] font-mono text-[13px] underline text-ink-soft hover:text-ink"
                >
                  <ArrowLeft className="w-[14px] h-[14px]" aria-hidden="true" />
                  <span>Back to Run Log</span>
                </Link>

                <h1 className="text-h1 sm:text-display font-bold text-ink">
                  {brief.title ||
                    `${detail?.request.role ?? 'Talent Market'} Brief`}
                </h1>

                {detail?.request ? (
                  <div className="flex flex-wrap gap-8">
                    {[
                      detail.request.location,
                      detail.request.seniority,
                      detail.request.remote,
                      detail.request.currency,
                    ]
                      .filter(Boolean)
                      .map((chipText, idx) => (
                        <span
                          key={`${idx}-${chipText}`}
                          className="inline-flex items-center px-12 py-4 border-2 border-ink rounded-[8px] bg-yellow text-[#111111] font-mono text-[12px] font-bold uppercase"
                        >
                          {chipText}
                        </span>
                      ))}
                  </div>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-12 shrink-0">
                <BlockButton variant="secondary" onClick={handleExportJson}>
                  <span className="inline-flex items-center gap-8">
                    <Download className="w-[16px] h-[16px]" aria-hidden="true" />
                    <span>Export JSON</span>
                  </span>
                </BlockButton>
                <BlockButton
                  variant="primary"
                  loading={exportingMd}
                  onClick={handleExportMarkdown}
                >
                  <span className="inline-flex items-center gap-8">
                    <FileText className="w-[16px] h-[16px]" aria-hidden="true" />
                    <span>Export Markdown</span>
                  </span>
                </BlockButton>
              </div>
            </div>

            {/* 2-Column Brief TiltCard Grid */}
            <motion.div
              variants={staggerParent}
              initial="hidden"
              animate="visible"
              className="grid grid-cols-1 md:grid-cols-2 gap-24"
            >
              {/* Summary */}
              <motion.div variants={staggerChild}>
                <TiltCard tape="left" className="h-full flex flex-col gap-12">
                  <span className="text-label uppercase text-ink-soft">
                    Executive Summary
                  </span>
                  <h2 className="text-h2 font-bold text-ink">Market Snapshot</h2>
                  <p className="text-body text-ink leading-[26px]">
                    {brief.summary}
                  </p>
                  {stats?.filtered_count !== undefined ? (
                    <p className="mt-auto pt-12 border-t-2 border-dashed border-ink font-mono text-[13px] text-ink-soft tabular-nums">
                      Based on {stats.filtered_count} verified relevant postings
                      {stats.deduped_count
                        ? ` (${stats.deduped_count} deduped)`
                        : ''}
                    </p>
                  ) : null}
                </TiltCard>
              </motion.div>

              {/* Hiring Outlook */}
              <motion.div variants={staggerChild}>
                <TiltCard className="h-full flex flex-col gap-16">
                  <span className="text-label uppercase text-ink-soft">
                    Hiring Outlook
                  </span>
                  <h2 className="text-h2 font-bold text-ink">
                    Market Difficulty
                  </h2>
                  <OutlookMeter
                    label={brief.outlook?.label ?? 'Competitive'}
                    reason={brief.outlook?.reason ?? ''}
                  />
                </TiltCard>
              </motion.div>

              {/* Salary Band */}
              <motion.div variants={staggerChild}>
                <TiltCard className="h-full flex flex-col gap-16">
                  <span className="text-label uppercase text-ink-soft">
                    Compensation
                  </span>
                  <h2 className="text-h2 font-bold text-ink">
                    Annualized Salary Band
                  </h2>
                  <SalaryBand salary={salaryData} />
                </TiltCard>
              </motion.div>

              {/* Skill Blocks */}
              <motion.div variants={staggerChild}>
                <TiltCard className="h-full flex flex-col gap-16">
                  <span className="text-label uppercase text-ink-soft">
                    Demand Signals
                  </span>
                  <h2 className="text-h2 font-bold text-ink">
                    Top Requested Skills
                  </h2>
                  <SkillBlocks skills={skillData} />
                </TiltCard>
              </motion.div>

              {/* Evidence-Backed Insights */}
              <motion.div variants={staggerChild} className="md:col-span-2">
                <TiltCard maxTilt={3} className="flex flex-col gap-16">
                  <div className="flex flex-wrap items-baseline justify-between gap-12">
                    <div>
                      <span className="text-label uppercase text-ink-soft">
                        Verified Claims
                      </span>
                      <h2 className="text-h2 font-bold text-ink">
                        Evidence-Backed Insights
                      </h2>
                    </div>
                    <span className="font-mono text-[12px] text-ink-soft">
                      Click Evidence to inspect source postings
                    </span>
                  </div>

                  <div className="flex flex-col">
                    {(brief.insights ?? []).map((insight, idx) => (
                      <InsightRow
                        key={`${idx}-${insight.text.slice(0, 20)}`}
                        insight={insight}
                        isExpanded={activeInsight === insight}
                        controlsId="brief-evidence-drawer"
                        onInspectEvidence={(selected) =>
                          setActiveInsight(selected)
                        }
                      />
                    ))}
                  </div>
                </TiltCard>
              </motion.div>

              {/* Recommendations */}
              <motion.div variants={staggerChild} className="md:col-span-2">
                <TiltCard maxTilt={3} tape="right" className="flex flex-col gap-16">
                  <span className="text-label uppercase text-ink-soft">
                    Action Plan
                  </span>
                  <h2 className="text-h2 font-bold text-ink">
                    Hiring Recommendations
                  </h2>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-16">
                    <div className="p-16 border-2 border-ink bg-paper">
                      <p className="text-label uppercase text-ink-soft mb-4">
                        Recommended Title
                      </p>
                      <p className="text-h3 font-bold text-ink">
                        {brief.recommendations?.target_title ||
                          brief.recommendations?.title ||
                          detail?.request.role ||
                          '—'}
                      </p>
                    </div>

                    <div className="p-16 border-2 border-ink bg-paper">
                      <p className="text-label uppercase text-ink-soft mb-4">
                        Target Pay Band
                      </p>
                      <p className="font-mono text-h3 font-bold text-ink tabular-nums">
                        {brief.recommendations?.salary_band || 'Market median'}
                      </p>
                    </div>

                    <div className="p-16 border-2 border-ink bg-paper">
                      <p className="text-label uppercase text-ink-soft mb-4">
                        Must-Have Skills
                      </p>
                      <div className="flex flex-wrap gap-4">
                        {(brief.recommendations?.top_skills || []).map((s, idx) => (
                          <span
                            key={`${idx}-${s}`}
                            className="px-8 py-[2px] border-2 border-ink bg-card font-mono text-[12px]"
                          >
                            {s}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  {brief.recommendations?.jd_opener ? (
                    <div className="p-16 border-3 border-ink bg-paper flex flex-col gap-12">
                      <div className="flex flex-wrap items-center justify-between gap-12">
                        <span className="text-label uppercase text-ink-soft">
                          Suggested JD Opener
                        </span>
                        <BlockButton
                          variant="secondary"
                          onClick={() =>
                            handleCopyJdOpener(
                              brief.recommendations?.jd_opener || '',
                            )
                          }
                          className="min-h-[44px] px-16 py-8"
                        >
                          <span className="inline-flex items-center gap-8">
                            <Copy
                              className="w-[15px] h-[15px]"
                              aria-hidden="true"
                            />
                            <span>Copy JD Opener</span>
                          </span>
                        </BlockButton>
                      </div>
                      <p className="text-body text-ink leading-[26px]">
                        {brief.recommendations.jd_opener}
                      </p>
                    </div>
                  ) : null}
                </TiltCard>
              </motion.div>
            </motion.div>

            {/* Run Notes Strip */}
            <RunNotesStrip notes={runNotes} />
          </>
        )}
      </main>

      <EvidenceDrawer
        open={Boolean(activeInsight)}
        onClose={() => setActiveInsight(null)}
        title={
          activeInsight
            ? `Evidence (${drawerPostings.length} of ${
                activeInsight.posting_ids?.length || activeInsight.n
              } postings)`
            : 'Supporting Postings'
        }
        postings={drawerPostings}
      />
    </div>
  );
}
