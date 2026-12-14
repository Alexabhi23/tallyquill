'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Check, Pin, X } from 'lucide-react';

export interface MemoryChipProps {
  label: string;
  value: string;
  options?: string[];
  placeholder?: string;
  onSave: (nextValue: string) => Promise<void> | void;
  className?: string;
}

export function MemoryChip({
  label,
  value,
  options,
  placeholder = 'Not set',
  onSave,
  className = '',
}: MemoryChipProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement | HTMLSelectElement | null>(null);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
    }
  }, [editing]);

  const commit = async () => {
    const trimmed = draft.trim();
    if (trimmed === value) {
      setEditing(false);
      return;
    }
    try {
      setSaving(true);
      await onSave(trimmed);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  const cancel = () => {
    setDraft(value);
    setEditing(false);
  };

  if (editing) {
    return (
      <div
        className={[
          'inline-flex items-center gap-8 min-h-[44px] px-12 py-4',
          'border-2 border-ink rounded-[8px] bg-card shadow-sm',
          className,
        ].join(' ')}
      >
        <Pin className="w-[14px] h-[14px] text-blue shrink-0" aria-hidden="true" />
        <span className="font-mono text-[12px] uppercase text-ink-soft">
          {label}:
        </span>

        {options && options.length > 0 ? (
          <select
            ref={inputRef as React.RefObject<HTMLSelectElement>}
            aria-label={`Edit ${label}`}
            value={draft}
            disabled={saving}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void commit();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                cancel();
              }
            }}
            className="min-h-[32px] px-8 bg-paper text-ink border-2 border-ink rounded-[4px] font-mono text-[13px]"
          >
            {options.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        ) : (
          <input
            ref={inputRef as React.RefObject<HTMLInputElement>}
            type="text"
            aria-label={`Edit ${label}`}
            value={draft}
            disabled={saving}
            placeholder={placeholder}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void commit();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                cancel();
              }
            }}
            className="w-[140px] min-h-[32px] px-8 bg-paper text-ink border-2 border-ink rounded-[4px] font-mono text-[13px]"
          />
        )}

        <button
          type="button"
          onClick={() => void commit()}
          disabled={saving}
          aria-label={`Save ${label}`}
          className="inline-flex items-center justify-center w-[32px] h-[32px] border-2 border-ink rounded-[4px] bg-green text-[#111111]"
        >
          <Check className="w-[14px] h-[14px]" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={cancel}
          disabled={saving}
          aria-label={`Cancel editing ${label}`}
          className="inline-flex items-center justify-center w-[32px] h-[32px] border-2 border-ink rounded-[4px] bg-paper text-ink"
        >
          <X className="w-[14px] h-[14px]" aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      title={`Click to edit ${label}`}
      className={[
        'inline-flex items-center gap-8 min-h-[44px] px-16 py-8',
        'border-2 border-ink rounded-[8px] bg-tape text-[#111111] shadow-sm',
        'font-mono text-[13px] hover:bg-yellow transition-colors cursor-pointer',
        className,
      ].join(' ')}
    >
      <Pin className="w-[14px] h-[14px] shrink-0" aria-hidden="true" />
      <span className="font-bold">{label}:</span>
      <span>{value || placeholder}</span>
    </button>
  );
}
