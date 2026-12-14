'use client';

import React from 'react';
import { FileSearch } from 'lucide-react';
import { ConfidenceStamp } from '@/components/ui/ConfidenceStamp';
import type { Insight } from '@/lib/types';

export interface InsightRowProps {
  insight: Insight;
  isExpanded?: boolean;
  onInspectEvidence: (insight: Insight) => void;
  controlsId?: string;
}

export function InsightRow({
  insight,
  isExpanded = false,
  onInspectEvidence,
  controlsId,
}: InsightRowProps) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-16 py-16 border-t-2 border-dashed border-ink first:border-t-0 first:pt-0">
      <div className="flex items-start gap-16 flex-1 min-w-0">
        <ConfidenceStamp confidence={insight.confidence} n={insight.n} />
        <p className="text-body text-ink leading-[24px]">{insight.text}</p>
      </div>

      <div className="flex items-center gap-12 shrink-0 self-end sm:self-center">
        <span className="inline-flex items-center px-8 py-4 border-2 border-ink bg-paper font-mono text-[12px] text-ink tabular-nums">
          {(insight.posting_ids ?? []).length || insight.n} refs
        </span>
        <button
          type="button"
          aria-expanded={isExpanded}
          aria-controls={controlsId}
          onClick={() => onInspectEvidence(insight)}
          className={[
            'inline-flex items-center gap-8 min-h-[44px] px-16 py-8',
            'border-3 border-ink rounded-[8px] font-sans text-small font-bold shadow-sm',
            'hover:bg-yellow hover:text-[#111111] transition-colors',
            isExpanded
              ? 'bg-yellow text-[#111111]'
              : 'bg-card text-ink',
          ].join(' ')}
        >
          <FileSearch className="w-[16px] h-[16px]" aria-hidden="true" />
          <span>Evidence</span>
        </button>
      </div>
    </div>
  );
}
