import React from 'react';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  tape?: boolean | 'left' | 'right' | 'center';
  padding?: 'none' | 'sm' | 'md' | 'lg';
  children: React.ReactNode;
}

const PADDING_CLASSES: Record<NonNullable<CardProps['padding']>, string> = {
  none: '',
  sm: 'p-16',
  md: 'p-24',
  lg: 'p-32',
};

export function Card({
  tape = false,
  padding = 'md',
  className = '',
  children,
  ...props
}: CardProps) {
  const tapePosition =
    tape === 'right'
      ? 'right-24 rotate-[3deg]'
      : tape === 'center'
        ? 'left-1/2 -translate-x-1/2 -rotate-[2deg]'
        : 'left-24 -rotate-[3deg]';

  return (
    <div
      className={[
        'relative bg-card text-ink border-3 border-ink rounded-none shadow-md',
        PADDING_CLASSES[padding],
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...props}
    >
      {tape ? (
        <div
          aria-hidden="true"
          className={[
            'absolute -top-[12px] h-[22px] w-[88px] bg-tape border-2 border-ink z-sticky pointer-events-none',
            tapePosition,
          ].join(' ')}
        />
      ) : null}
      {children}
    </div>
  );
}
