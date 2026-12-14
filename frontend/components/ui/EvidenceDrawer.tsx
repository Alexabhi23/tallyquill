'use client';

import React, { useEffect, useId, useRef } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ExternalLink, X } from 'lucide-react';
import { springSoft } from '@/lib/motion';
import { formatCurrencyCompact } from '@/lib/api';
import type { PostingEvidence } from '@/lib/types';

export interface EvidenceDrawerProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  postings: PostingEvidence[];
}

const FOCUSABLE_SELECTOR =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

function getSafeHref(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

export function EvidenceDrawer({
  open,
  onClose,
  title = 'Supporting Postings',
  postings,
}: EvidenceDrawerProps) {
  const prefersReduced = useReducedMotion();
  const drawerRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const headingId = useId();

  useEffect(() => {
    if (open) {
      previousFocusRef.current = document.activeElement as HTMLElement | null;
      const timer = window.setTimeout(() => {
        const focusables =
          drawerRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
        focusables?.[0]?.focus();
      }, 20);
      document.body.style.overflow = 'hidden';

      return () => {
        window.clearTimeout(timer);
        document.body.style.overflow = '';
      };
    } else {
      document.body.style.overflow = '';
      previousFocusRef.current?.focus();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }

      if (e.key === 'Tab' && drawerRef.current) {
        const focusables =
          drawerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
        if (focusables.length === 0) return;

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const activeEl = document.activeElement as HTMLElement | null;

        if (!activeEl || !drawerRef.current.contains(activeEl)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
          return;
        }

        if (e.shiftKey && activeEl === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && activeEl === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [open, onClose]);

  const formatPostingSalary = (p: PostingEvidence) => {
    if (p.salary_display) return p.salary_display;
    const curr = p.salary_currency || 'USD';
    const hasMin = p.salary_min !== null && p.salary_min !== undefined;
    const hasMax = p.salary_max !== null && p.salary_max !== undefined;
    if (hasMin && hasMax) {
      return `${formatCurrencyCompact(p.salary_min, curr)} – ${formatCurrencyCompact(p.salary_max, curr)}`;
    }
    if (hasMin) return `${formatCurrencyCompact(p.salary_min, curr)}+`;
    if (hasMax) return `Up to ${formatCurrencyCompact(p.salary_max, curr)}`;
    return 'Undisclosed';
  };

  return (
    <AnimatePresence>
      {open ? (
        <div className="fixed inset-0 z-drawer flex justify-end">
          {/* Flat scrim (no blur, no glass) */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.55 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReduced ? 0.12 : 0.18 }}
            onClick={onClose}
            aria-hidden="true"
            className="fixed inset-0 bg-[#111111]"
          />

          <motion.aside
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={headingId}
            initial={prefersReduced ? { opacity: 0 } : { x: '100%' }}
            animate={prefersReduced ? { opacity: 1 } : { x: 0 }}
            exit={prefersReduced ? { opacity: 0 } : { x: '100%' }}
            transition={prefersReduced ? { duration: 0.12 } : springSoft}
            className="relative z-10 w-full sm:w-[480px] h-full bg-card text-ink border-l-3 border-ink flex flex-col"
          >
            <div className="flex items-center justify-between gap-12 p-24 border-b-3 border-ink bg-paper">
              <div className="min-w-0">
                <p className="text-label uppercase text-ink-soft">
                  Evidence Drawer
                </p>
                <h2
                  id={headingId}
                  className="text-h3 font-bold text-ink truncate"
                >
                  {title}
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close evidence drawer"
                className="inline-flex items-center justify-center w-[44px] h-[44px] border-3 border-ink rounded-[8px] bg-card text-ink shadow-sm hover:bg-yellow hover:text-[#111111] shrink-0"
              >
                <X className="w-[20px] h-[20px]" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-24 flex flex-col gap-16">
              {postings.length === 0 ? (
                <div className="p-24 border-2 border-dashed border-ink bg-paper text-small text-ink-soft">
                  No individual postings attached to this insight.
                </div>
              ) : (
                postings.map((posting) => {
                  const href = getSafeHref(posting.redirect_url || posting.url);
                  const dateText = posting.date || posting.created;
                  const isPredicted =
                    posting.salary_is_predicted === '1' ||
                    posting.salary_is_predicted === true;

                  return (
                    <article
                      key={posting.id}
                      className="p-16 border-3 border-ink bg-paper shadow-sm flex flex-col gap-8"
                    >
                      <div className="flex items-start justify-between gap-8">
                        <h3 className="text-body font-bold text-ink leading-[22px]">
                          {posting.title}
                        </h3>
                        <span className="font-mono text-[11px] text-ink-soft shrink-0">
                          #{posting.id.slice(0, 8)}
                        </span>
                      </div>
                      <p className="text-small font-medium text-ink">
                        {posting.company || 'Unknown employer'} ·{' '}
                        <span className="text-ink-soft">
                          {posting.location || 'Remote / Unspecified'}
                        </span>
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-8 pt-8 border-t-2 border-dashed border-ink">
                        <div className="flex items-center gap-8 flex-wrap">
                          <span className="font-mono text-[13px] font-medium text-ink tabular-nums">
                            {formatPostingSalary(posting)}
                          </span>
                          {isPredicted ? (
                            <span className="px-8 py-4 border-2 border-ink bg-orange text-[#111111] font-mono text-[11px] uppercase">
                              Predicted
                            </span>
                          ) : null}
                          {dateText ? (
                            <span className="font-mono text-[12px] text-ink-soft">
                              {dateText.slice(0, 10)}
                            </span>
                          ) : null}
                        </div>

                        {href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-4 min-h-[44px] px-8 font-sans text-small font-bold text-blue-text underline"
                          >
                            <span>Posting</span>
                            <ExternalLink
                              className="w-[14px] h-[14px]"
                              aria-hidden="true"
                            />
                          </a>
                        ) : null}
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </motion.aside>
        </div>
      ) : null}
    </AnimatePresence>
  );
}
