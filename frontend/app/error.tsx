'use client';

import React from 'react';
import Link from 'next/link';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Header } from '@/components/ui/Header';
import { Card } from '@/components/ui/Card';
import { BlockButton } from '@/components/ui/BlockButton';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col">
      <Header />

      <main className="flex-1 max-w-[760px] w-full mx-auto px-16 sm:px-24 py-48 flex items-center justify-center">
        <Card tape="left" padding="lg" className="w-full flex flex-col gap-24">
          <div className="flex items-center gap-12">
            <span className="inline-flex items-center gap-8 px-12 py-4 border-2 border-ink bg-red text-[#111111] font-mono text-[12px] font-bold uppercase tracking-[0.08em]">
              <AlertTriangle className="w-[14px] h-[14px]" aria-hidden="true" />
              <span>Desk Error</span>
            </span>
            {error?.digest ? (
              <span className="font-mono text-[12px] text-ink-soft">
                #{error.digest}
              </span>
            ) : null}
          </div>

          <div className="flex flex-col gap-8">
            <h1 className="text-h1 font-bold text-ink">
              Something went wrong on the desk
            </h1>
            <p className="text-body text-ink-soft">
              {error?.message ||
                'An unexpected error occurred while rendering this page.'}
            </p>
          </div>

          <div className="pt-16 border-t-2 border-dashed border-ink flex flex-wrap items-center gap-12">
            <BlockButton variant="primary" onClick={reset}>
              <span className="inline-flex items-center gap-8">
                <RotateCcw className="w-[16px] h-[16px]" aria-hidden="true" />
                <span>Try Again</span>
              </span>
            </BlockButton>
            <Link href="/">
              <BlockButton variant="secondary">Back to New Run</BlockButton>
            </Link>
          </div>
        </Card>
      </main>
    </div>
  );
}
