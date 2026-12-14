'use client';

import React, { forwardRef, useId } from 'react';

export interface InputProps
  extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  helperText?: string;
  error?: string;
}

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  helperText?: string;
  error?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, helperText, error, id, className = '', ...props },
  ref,
) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const errorId = `${inputId}-error`;
  const helperId = `${inputId}-helper`;

  const describedBy =
    [error ? errorId : null, helperText ? helperId : null]
      .filter(Boolean)
      .join(' ') || undefined;

  return (
    <div className="flex flex-col gap-8 w-full">
      {label ? (
        <label
          htmlFor={inputId}
          className="text-label uppercase text-ink font-bold select-none"
        >
          {label}
        </label>
      ) : null}
      <input
        ref={ref}
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={[
          'w-full min-h-[48px] px-16 py-12 bg-card text-ink font-sans text-body',
          'border-3 rounded-[8px] shadow-sm placeholder:text-ink-soft',
          'focus:outline focus:outline-[3px] focus:outline-blue focus:outline-offset-[3px] focus:shadow-md',
          'disabled:opacity-50 disabled:cursor-not-allowed',
          error ? 'border-red' : 'border-ink',
          className,
        ]
          .filter(Boolean)
          .join(' ')}
        {...props}
      />
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="text-small font-medium text-red-text"
        >
          {error}
        </p>
      ) : helperText ? (
        <p id={helperId} className="text-small text-ink-soft">
          {helperText}
        </p>
      ) : null}
    </div>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  function Textarea(
    { label, helperText, error, id, className = '', rows = 4, ...props },
    ref,
  ) {
    const generatedId = useId();
    const textareaId = id ?? generatedId;
    const errorId = `${textareaId}-error`;
    const helperId = `${textareaId}-helper`;

    const describedBy =
      [error ? errorId : null, helperText ? helperId : null]
        .filter(Boolean)
        .join(' ') || undefined;

    return (
      <div className="flex flex-col gap-8 w-full">
        {label ? (
          <label
            htmlFor={textareaId}
            className="text-label uppercase text-ink font-bold select-none"
          >
            {label}
          </label>
        ) : null}
        <textarea
          ref={ref}
          id={textareaId}
          rows={rows}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={[
            'w-full min-h-[96px] px-16 py-12 bg-card text-ink font-sans text-body',
            'border-3 rounded-[8px] shadow-sm placeholder:text-ink-soft resize-y',
            'focus:outline focus:outline-[3px] focus:outline-blue focus:outline-offset-[3px] focus:shadow-md',
            'disabled:opacity-50 disabled:cursor-not-allowed',
            error ? 'border-red' : 'border-ink',
            className,
          ]
            .filter(Boolean)
            .join(' ')}
          {...props}
        />
        {error ? (
          <p
            id={errorId}
            role="alert"
            className="text-small font-medium text-red-text"
          >
            {error}
          </p>
        ) : helperText ? (
          <p id={helperId} className="text-small text-ink-soft">
            {helperText}
          </p>
        ) : null}
      </div>
    );
  },
);
