'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Plus } from 'lucide-react';
import { listRuns } from '@/lib/api';
import { Header } from '@/components/ui/Header';
import { Card } from '@/components/ui/Card';
import { BlockButton } from '@/components/ui/BlockButton';
import { Skeleton } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import type { OutlookLabel, RunSummary } from '@/lib/types';

function outlookBadgeClasses(outlook?: OutlookLabel | null): string {
  switch (outlook) {
    case 'Favourable':
      return 'bg-green text-[#111111]';
    case 'Competitive':
      return 'bg-orange text-[#111111]';
    case 'Hard to fill':
      return 'bg-red text-[#111111]';
    default:
      return 'bg-paper text-ink';
  }
}

export default function HistoryPage() {
  const router = useRouter();
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadRuns = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listRuns();
      setRuns(res.runs || []);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not load past runs.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col">
      <Header />

      <main className="flex-1 max-w-[1200px] w-full mx-auto px-16 sm:px-24 py-32 flex flex-col gap-24">
        <div className="flex flex-wrap items-center justify-between gap-16">
          <div>
            <span className="text-label uppercase text-ink-soft">
              Archive Desk
            </span>
            <h1 className="text-h1 font-bold text-ink">Past Market Runs</h1>
          </div>

          <Link href="/">
            <BlockButton variant="primary">
              <span className="inline-flex items-center gap-8">
                <Plus className="w-[18px] h-[18px]" aria-hidden="true" />
                <span>New Run</span>
              </span>
            </BlockButton>
          </Link>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-24">
            {[1, 2, 3, 4, 5, 6].map((idx) => (
              <Skeleton key={idx} variant="card" />
            ))}
          </div>
        ) : error ? (
          <EmptyState
            message={`Unable to load run history (${error}).`}
            actionLabel="Retry"
            onAction={() => void loadRuns()}
          />
        ) : runs.length === 0 ? (
          <EmptyState
            message="No talent market briefs yet. Run your first search to see it archived here."
            actionLabel="Create First Brief"
            onAction={() => router.push('/')}
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-24">
            {runs.map((run) => {
              const targetHref =
                run.status === 'completed'
                  ? `/runs/${run.id}/brief`
                  : `/runs/${run.id}`;

              return (
                <Link
                  key={run.id}
                  href={targetHref}
                  className="block group focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-blue focus-visible:outline-offset-[3px]"
                >
                  <Card
                    padding="md"
                    className="h-full flex flex-col gap-16 transition-transform group-hover:-translate-x-[2px] group-hover:-translate-y-[2px] group-hover:shadow-lg"
                  >
                    <div className="flex items-center justify-between gap-8">
                      <span
                        className={[
                          'inline-flex items-center px-8 py-4 border-2 border-ink font-mono text-[11px] font-bold uppercase',
                          outlookBadgeClasses(run.outlook_label),
                        ].join(' ')}
                      >
                        {run.outlook_label || run.status}
                      </span>
                      <span className="font-mono text-[12px] text-ink-soft tabular-nums">
                        {run.created_at?.slice(0, 10) ?? '—'}
                      </span>
                    </div>

                    <div className="flex flex-col gap-4">
                      <h2 className="text-h3 font-bold text-ink">
                        {run.request?.role ?? 'Untitled Role'}
                      </h2>
                      <p className="text-small text-ink-soft">
                        {run.request?.location || '—'} ·{' '}
                        {run.request?.seniority || '—'} ·{' '}
                        {run.request?.currency || '—'}
                      </p>
                    </div>

                    <div className="mt-auto pt-12 border-t-2 border-dashed border-ink flex items-center justify-between font-mono text-[12px] font-bold text-blue-text">
                      <span>
                        {run.status === 'completed'
                          ? 'Open Brief'
                          : 'Resume / Inspect'}
                      </span>
                      <ArrowRight
                        className="w-[14px] h-[14px]"
                        aria-hidden="true"
                      />
                    </div>
                  </Card>
                </Link>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
