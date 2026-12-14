'use client';

import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import type { OutlookLabel } from '@/lib/types';

export interface OutlookMeterProps {
  label: OutlookLabel;
  reason: string;
  className?: string;
}

const OUTLOOK_CONFIG: Record<
  OutlookLabel,
  { boxes: number; colorClass: string; sideClass: string; topClass: string }
> = {
  Favourable: {
    boxes: 2,
    colorClass: 'bg-green',
    sideClass: 'bg-green',
    topClass: 'bg-green',
  },
  Competitive: {
    boxes: 3,
    colorClass: 'bg-orange',
    sideClass: 'bg-orange',
    topClass: 'bg-orange',
  },
  'Hard to fill': {
    boxes: 5,
    colorClass: 'bg-red',
    sideClass: 'bg-red',
    topClass: 'bg-red',
  },
};

export function OutlookMeter({
  label,
  reason,
  className = '',
}: OutlookMeterProps) {
  const prefersReduced = useReducedMotion();
  const cfg = OUTLOOK_CONFIG[label] ?? OUTLOOK_CONFIG.Competitive;

  return (
    <div
      className={[
        'flex flex-col sm:flex-row sm:items-center gap-24',
        className,
      ].join(' ')}
    >
      {/* Stack of 5 isometric CSS 3D boxes (bottom-to-top) */}
      <motion.div
        aria-hidden="true"
        initial={prefersReduced ? false : { rotate: -4 }}
        animate={
          prefersReduced
            ? undefined
            : { rotate: [-4, 4, -2, 2, 0] }
        }
        transition={{ duration: 0.55, ease: 'easeOut' }}
        className="flex flex-col-reverse gap-[4px] pt-[10px] pr-[10px] shrink-0 w-[64px]"
      >
        {[1, 2, 3, 4, 5].map((slot) => {
          const filled = slot <= cfg.boxes;
          return (
            <div key={slot} className="relative w-[48px] h-[16px]">
              {/* Top isometric face */}
              <div
                className={[
                  'absolute -top-[7px] left-[4px] w-[48px] h-[7px] border-2 border-ink',
                  'origin-bottom -skew-x-[45deg]',
                  filled ? cfg.topClass : 'bg-paper',
                ].join(' ')}
              />
              {/* Front face */}
              <div
                className={[
                  'relative w-[48px] h-[16px] border-2 border-ink',
                  filled ? cfg.colorClass : 'bg-paper',
                ].join(' ')}
              />
              {/* Right isometric side face */}
              <div
                className={[
                  'absolute -top-[3px] -right-[7px] w-[7px] h-[16px] border-2 border-ink',
                  'origin-left -skew-y-[45deg]',
                  filled ? cfg.sideClass : 'bg-paper',
                ].join(' ')}
              />
            </div>
          );
        })}
      </motion.div>

      <div className="flex flex-col gap-8">
        <div className="flex items-center gap-12 flex-wrap">
          <span
            className={[
              'inline-flex items-center px-12 py-4 border-3 border-ink font-mono text-[13px] font-bold uppercase tracking-[0.06em] text-[#111111] shadow-sm',
              cfg.colorClass,
            ].join(' ')}
          >
            {label}
          </span>
          <span className="font-mono text-[12px] text-ink-soft tabular-nums">
            {cfg.boxes}/5 difficulty
          </span>
        </div>
        <p className="text-body text-ink">{reason}</p>
      </div>
    </div>
  );
}
