import React from 'react';

export interface SkeletonProps {
  variant?: 'line' | 'block' | 'card';
  className?: string;
  label?: string;
}

export function Skeleton({
  variant = 'line',
  className = '',
  label = 'Loading content',
}: SkeletonProps) {
  const variantClasses =
    variant === 'card'
      ? 'h-[140px] w-full'
      : variant === 'block'
        ? 'h-[48px] w-full'
        : 'h-[20px] w-full';

  return (
    <div
      role="status"
      aria-label={label}
      className={[
        'border-3 border-ink paper-skeleton-stripes',
        variantClasses,
        className,
      ].join(' ')}
    >
      <span className="sr-only">{label}</span>
    </div>
  );
}
