import React from 'react';
import Link from 'next/link';
import { FileQuestion } from 'lucide-react';
import { Header } from '@/components/ui/Header';
import { Card } from '@/components/ui/Card';
import { BlockButton } from '@/components/ui/BlockButton';

export default function NotFound() {
  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col">
      <Header />

      <main className="flex-1 max-w-[760px] w-full mx-auto px-16 sm:px-24 py-48 flex items-center justify-center">
        <Card tape="right" padding="lg" className="w-full flex flex-col gap-24">
          <div className="flex items-center gap-12">
            <span className="inline-flex items-center gap-8 px-12 py-4 border-2 border-ink bg-yellow text-[#111111] font-mono text-[12px] font-bold uppercase tracking-[0.08em]">
              <FileQuestion className="w-[14px] h-[14px]" aria-hidden="true" />
              <span>404 · Not Found</span>
            </span>
          </div>

          <div className="flex flex-col gap-8">
            <h1 className="text-h1 font-bold text-ink">
              This page isn&apos;t on the desk
            </h1>
            <p className="text-body text-ink-soft">
              The run or brief you requested doesn&apos;t exist or may have been
              moved. Start a new market brief or check your run archive.
            </p>
          </div>

          <div className="pt-16 border-t-2 border-dashed border-ink flex flex-wrap items-center gap-12">
            <Link href="/">
              <BlockButton variant="primary">New Market Run</BlockButton>
            </Link>
            <Link href="/history">
              <BlockButton variant="secondary">View History</BlockButton>
            </Link>
          </div>
        </Card>
      </main>
    </div>
  );
}
