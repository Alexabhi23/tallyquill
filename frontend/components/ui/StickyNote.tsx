'use client';

import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { spring } from '@/lib/motion';
import { Chip } from '@/components/ui/Chip';
import { Input } from '@/components/ui/Input';

export interface StickyNoteProps {
  index?: number;
  question: string;
  suggestions?: string[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}

export function StickyNote({
  index = 0,
  question,
  suggestions = [],
  value,
  onChange,
  placeholder = 'Type your answer...',
}: StickyNoteProps) {
  const prefersReduced = useReducedMotion();
  const baseRotate = index % 2 === 0 ? -2 : 2;

  return (
    <motion.div
      initial={
        prefersReduced
          ? { opacity: 0 }
          : { opacity: 0, y: -24, scale: 0.96, rotate: baseRotate * 1.5 }
      }
      animate={
        prefersReduced
          ? { opacity: 1 }
          : { opacity: 1, y: 0, scale: 1, rotate: baseRotate }
      }
      transition={prefersReduced ? { duration: 0.12 } : spring}
      className="relative bg-yellow text-[#111111] border-3 border-ink shadow-sm p-24 flex flex-col gap-16"
    >
      <div
        aria-hidden="true"
        className="absolute -top-[10px] left-1/2 -translate-x-1/2 w-[64px] h-[18px] bg-tape border-2 border-ink"
      />
      <div className="flex items-start justify-between gap-12 pt-4">
        <span className="inline-flex items-center px-8 py-4 border-2 border-ink bg-card text-ink font-mono text-[12px] uppercase tracking-[0.08em]">
          Q{index + 1}
        </span>
      </div>
      <p className="text-h3 font-bold text-[#111111]">{question}</p>

      {suggestions.length > 0 ? (
        <div
          className="flex flex-wrap gap-8"
          role="group"
          aria-label={`Suggested answers for question ${index + 1}`}
        >
          {suggestions.map((item) => {
            const isSelected = value.trim().toLowerCase() === item.trim().toLowerCase();
            return (
              <Chip
                key={item}
                selected={isSelected}
                onClick={() => onChange(item)}
                className={isSelected ? 'bg-card text-ink' : ''}
              >
                {item}
              </Chip>
            );
          })}
        </div>
      ) : null}

      <Input
        aria-label={`Answer to question ${index + 1}: ${question}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
    </motion.div>
  );
}
