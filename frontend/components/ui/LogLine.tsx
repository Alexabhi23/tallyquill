import React from 'react';
import type { LogEntry } from '@/lib/types';

export interface LogLineProps {
  entry: LogEntry;
  className?: string;
}

const LEVEL_BADGE: Record<NonNullable<LogEntry['level']>, string> = {
  info: 'bg-paper text-ink',
  warn: 'bg-orange text-[#111111]',
  error: 'bg-red text-[#111111]',
};

export function LogLine({ entry, className = '' }: LogLineProps) {
  const level = entry.level || 'info';
  const timeDisplay = entry.timestamp
    ? entry.timestamp.includes('T')
      ? entry.timestamp.slice(11, 19)
      : entry.timestamp.slice(0, 8)
    : '--:--:--';

  return (
    <div
      className={[
        'flex flex-col sm:flex-row sm:items-baseline gap-8 py-12',
        'border-t-2 border-dashed border-ink first:border-t-0',
        'font-mono text-mono',
        className,
      ].join(' ')}
    >
      <div className="flex items-center gap-8 shrink-0">
        <span className="text-ink-soft tabular-nums text-[12px]">
          {timeDisplay}
        </span>
        <span
          className={[
            'inline-flex items-center px-8 py-[2px] border-2 border-ink text-[11px] font-bold uppercase tracking-[0.06em]',
            LEVEL_BADGE[level],
          ].join(' ')}
        >
          {entry.node || 'system'}
        </span>
      </div>
      <span className="text-ink break-words flex-1">{entry.message}</span>
    </div>
  );
}
