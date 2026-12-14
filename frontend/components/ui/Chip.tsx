'use client';

import React from 'react';

export interface ChipProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  selected?: boolean;
  children: React.ReactNode;
}

export function Chip({
  selected = false,
  disabled = false,
  className = '',
  type = 'button',
  children,
  ...props
}: ChipProps) {
  return (
    <button
      type={type}
      disabled={disabled}
      aria-pressed={selected}
      className={[
        'relative inline-flex items-center justify-center gap-8 h-[36px] px-16',
        'border-2 border-ink rounded-[8px] font-sans text-small font-medium',
        'select-none transition-transform duration-75',
        // Invisible hit-target expansion ensures >= 44px touch target while keeping 36px visual height
        "before:content-[''] before:absolute before:-inset-y-[4px] before:inset-x-0",
        'focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-blue focus-visible:outline-offset-[3px]',
        selected
          ? 'bg-yellow text-[#111111] font-bold shadow-sm'
          : 'bg-card text-ink hover:bg-paper',
        disabled
          ? 'opacity-50 cursor-not-allowed'
          : 'cursor-pointer active:translate-x-[1px] active:translate-y-[1px]',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...props}
    >
      {children}
    </button>
  );
}
