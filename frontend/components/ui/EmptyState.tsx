'use client';

import React from 'react';
import { FileQuestion } from 'lucide-react';
import { BlockButton } from '@/components/ui/BlockButton';

export interface EmptyStateProps {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: React.ReactNode;
  className?: string;
}

export function EmptyState({
  message,
  actionLabel,
  onAction,
  icon,
  className = '',
}: EmptyStateProps) {
  return (
    <div
      className={[
        'bg-kraft text-ink border-3 border-ink shadow-md p-32',
        'flex flex-col items-center justify-center text-center gap-16',
        className,
      ].join(' ')}
    >
      <div
        aria-hidden="true"
        className="w-[48px] h-[48px] border-3 border-ink bg-card text-ink flex items-center justify-center"
      >
        {icon || <FileQuestion className="w-[24px] h-[24px]" />}
      </div>
      <p className="text-body font-bold text-ink max-w-[420px]">{message}</p>
      {actionLabel && onAction ? (
        <BlockButton variant="primary" onClick={onAction}>
          {actionLabel}
        </BlockButton>
      ) : null}
    </div>
  );
}
