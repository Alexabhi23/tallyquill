'use client';

import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import type { SkillCount } from '@/lib/types';

export interface SkillBlocksProps {
  skills: SkillCount[];
  className?: string;
}

export function SkillBlocks({ skills, className = '' }: SkillBlocksProps) {
  const prefersReduced = useReducedMotion();

  if (!skills || skills.length === 0) {
    return (
      <p className="text-small text-ink-soft">
        No recurring skills extracted from this sample.
      </p>
    );
  }

  const maxCount = Math.max(...skills.map((s) => s.count), 1);

  return (
    <ul
      className={['flex flex-col gap-12', className].join(' ')}
      aria-label="Top requested skills"
    >
      {skills.map((skill, idx) => {
        const isTop = idx === 0;
        const pct = Math.max(32, Math.round((skill.count / maxCount) * 100));

        return (
          <li key={`${skill.name}-${idx}`} className="w-full">
            <motion.div
              whileHover={prefersReduced ? undefined : { x: -2, y: -2 }}
              transition={{ duration: 0.08 }}
              style={{ width: `${pct}%` }}
              className={[
                'min-w-[120px] max-w-full flex items-center justify-between gap-12 px-16 border-3 border-ink transition-shadow duration-75',
                isTop
                  ? 'h-[48px] bg-blue text-[#111111] shadow-md hover:shadow-lg'
                  : 'h-[38px] bg-paper text-ink shadow-sm hover:shadow-md',
              ].join(' ')}
            >
              <span className="font-sans font-bold text-small truncate">
                {skill.name}
              </span>
              <span className="font-mono text-[13px] font-medium tabular-nums shrink-0">
                {skill.count}
              </span>
            </motion.div>
          </li>
        );
      })}
    </ul>
  );
}
