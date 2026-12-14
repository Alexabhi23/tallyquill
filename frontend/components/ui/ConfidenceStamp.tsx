'use client';

import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { stampVariants, stampVariantsReduced } from '@/lib/motion';
import type { ConfidenceLevel } from '@/lib/types';

export interface ConfidenceStampProps {
  confidence: ConfidenceLevel;
  n: number;
  className?: string;
}

const CONFIDENCE_STYLES: Record<ConfidenceLevel, string> = {
  High: 'bg-green text-[#111111]',
  Medium: 'bg-orange text-[#111111]',
  Low: 'bg-red text-[#111111]',
};

export function ConfidenceStamp({
  confidence,
  n,
  className = '',
}: ConfidenceStampProps) {
  const prefersReduced = useReducedMotion();

  return (
    <div className={['inline-flex flex-col items-center gap-4 shrink-0', className].join(' ')}>
      <motion.span
        variants={prefersReduced ? stampVariantsReduced : stampVariants}
        initial="hidden"
        animate="visible"
        className={[
          'inline-flex items-center justify-center px-12 py-4 rounded-full',
          'border-3 border-ink font-mono text-[12px] font-medium uppercase tracking-[0.08em]',
          'shadow-sm select-none whitespace-nowrap',
          CONFIDENCE_STYLES[confidence] ?? CONFIDENCE_STYLES.Low,
        ].join(' ')}
      >
        {confidence}
      </motion.span>
      <span className="font-mono text-[12px] text-ink-soft tabular-nums">
        n = {n}
      </span>
    </div>
  );
}
