'use client';

import React, { forwardRef } from 'react';
import { motion, useReducedMotion, type HTMLMotionProps } from 'framer-motion';

export type BlockButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';

export interface BlockButtonProps
  extends Omit<HTMLMotionProps<'button'>, 'children'> {
  variant?: BlockButtonVariant;
  loading?: boolean;
  children: React.ReactNode;
}

const VARIANT_CLASSES: Record<BlockButtonVariant, string> = {
  primary: 'bg-yellow text-[#111111] shadow-md hover:shadow-lg',
  secondary: 'bg-paper text-ink shadow-md hover:shadow-lg',
  danger: 'bg-red text-[#111111] shadow-md hover:shadow-lg',
  ghost: 'bg-transparent text-ink shadow-none hover:bg-card',
};

export const BlockButton = forwardRef<HTMLButtonElement, BlockButtonProps>(
  function BlockButton(
    {
      variant = 'primary',
      loading = false,
      disabled,
      className = '',
      type = 'button',
      children,
      ...props
    },
    ref,
  ) {
    const prefersReduced = useReducedMotion();
    const isDisabled = Boolean(disabled || loading);

    return (
      <motion.button
        ref={ref}
        type={type}
        disabled={isDisabled}
        aria-busy={loading || undefined}
        whileHover={
          isDisabled || prefersReduced
            ? undefined
            : { x: -2, y: -2 }
        }
        whileTap={
          isDisabled || prefersReduced
            ? undefined
            : { x: 3, y: 3 }
        }
        transition={{ duration: 0.08, ease: 'easeOut' }}
        className={[
          'inline-flex items-center justify-center gap-8 min-h-[48px] px-24 py-12',
          'border-3 border-ink rounded-[8px] font-sans font-bold text-[15px] leading-[20px]',
          'select-none transition-shadow duration-75',
          'active:shadow-none',
          'focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-blue focus-visible:outline-offset-[3px]',
          isDisabled
            ? 'opacity-50 cursor-not-allowed shadow-sm hover:shadow-sm'
            : 'cursor-pointer',
          VARIANT_CLASSES[variant],
          className,
        ]
          .filter(Boolean)
          .join(' ')}
        {...props}
      >
        {loading ? (
          <span
            aria-hidden="true"
            className="inline-block w-[16px] h-[16px] border-2 border-current border-t-transparent rounded-full animate-spin motion-reduce:animate-none"
          />
        ) : null}
        <span>{children}</span>
      </motion.button>
    );
  },
);
