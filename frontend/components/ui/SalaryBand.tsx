'use client';

import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { formatCurrencyCompact } from '@/lib/api';
import { spring } from '@/lib/motion';
import type { SalaryStats } from '@/lib/types';

export interface SalaryBandProps {
  salary?: SalaryStats | null;
  className?: string;
}

export function SalaryBand({ salary, className = '' }: SalaryBandProps) {
  const prefersReduced = useReducedMotion();

  if (!salary || salary.median === null || salary.median === undefined) {
    return (
      <div
        className={[
          'p-16 border-2 border-dashed border-ink bg-paper text-ink-soft text-small',
          className,
        ].join(' ')}
      >
        Insufficient disclosed salary data to compute a reliable band.
      </div>
    );
  }

  const currency = salary.currency || 'USD';
  const minVal = salary.min ?? salary.p25 ?? salary.median * 0.7;
  const maxVal = salary.max ?? salary.p75 ?? salary.median * 1.3;
  const isSinglePoint = minVal >= maxVal;
  const p25 =
    salary.p25 ?? (isSinglePoint ? salary.median : salary.median * 0.85);
  const p75 =
    salary.p75 ?? (isSinglePoint ? salary.median : salary.median * 1.15);

  const span = Math.max(maxVal - minVal, 1);
  const clampPct = (val: number) =>
    Math.min(100, Math.max(0, ((val - minVal) / span) * 100));

  const p25Pct = clampPct(p25);
  const p75Pct = Math.max(p25Pct + 6, clampPct(p75));
  const medianPct = isSinglePoint ? 50 : clampPct(salary.median);

  return (
    <div className={['flex flex-col gap-16', className].join(' ')}>
      {/* Headline median + disclosure pill */}
      <div className="flex flex-wrap items-baseline justify-between gap-12">
        <div className="font-mono text-mono-lg text-ink tabular-nums">
          {formatCurrencyCompact(salary.median, currency)}{' '}
          <span className="text-small font-sans font-bold uppercase tracking-[0.06em] text-ink-soft">
            median
          </span>
        </div>
        <span className="inline-flex items-center px-12 py-4 border-2 border-ink bg-tape text-[#111111] font-mono text-[12px] font-medium tabular-nums">
          {Math.round(salary.disclosure_pct)}% disclose pay
        </span>
      </div>

      {/* Horizontal Band Diagram */}
      <div className="pt-24 pb-8">
        <div className="relative h-[40px] flex items-center">
          {/* Base track */}
          <div className="w-full h-[6px] bg-ink" />

          {/* End ticks */}
          <div
            aria-hidden="true"
            className="absolute left-0 top-[10px] w-[3px] h-[20px] bg-ink"
          />
          <div
            aria-hidden="true"
            className="absolute right-0 top-[10px] w-[3px] h-[20px] bg-ink"
          />

          {/* Thick middle 50% block (IQR) */}
          {!isSinglePoint ? (
            <div
              aria-label={`Middle 50% range from ${formatCurrencyCompact(p25, currency)} to ${formatCurrencyCompact(p75, currency)}`}
              style={{
                left: `${p25Pct}%`,
                width: `${Math.min(100 - p25Pct, p75Pct - p25Pct)}%`,
              }}
              className="absolute h-[22px] bg-blue border-3 border-ink"
            />
          ) : null}

          {/* Bouncing Median Pin */}
          <motion.div
            initial={prefersReduced ? false : { y: -24, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={prefersReduced ? { duration: 0.12 } : spring}
            style={{ left: `${medianPct}%` }}
            className="absolute -translate-x-1/2 -top-[10px] flex flex-col items-center pointer-events-none"
          >
            <div className="w-[18px] h-[18px] rounded-full bg-yellow border-3 border-ink shadow-sm" />
            <div className="w-[3px] h-[24px] bg-ink" />
          </motion.div>
        </div>

        {/* Tick Labels */}
        <div className="flex items-center justify-between text-[12px] font-mono text-ink-soft tabular-nums mt-4">
          <span>Min {formatCurrencyCompact(minVal, currency)}</span>
          <span className="text-ink font-bold">
            IQR {formatCurrencyCompact(p25, currency)} –{' '}
            {formatCurrencyCompact(p75, currency)}
          </span>
          <span>Max {formatCurrencyCompact(maxVal, currency)}</span>
        </div>
      </div>

      <p className="pt-8 border-t-2 border-dashed border-ink text-small text-ink-soft">
        Predicted salaries excluded from pay disclosure &amp; median
        calculations.
      </p>
    </div>
  );
}
