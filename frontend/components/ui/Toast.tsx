'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { X } from 'lucide-react';
import { spring } from '@/lib/motion';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastItemData {
  id: string;
  title?: string;
  message: string;
  tone?: ToastTone;
}

interface ToastContextValue {
  pushToast: (toast: Omit<ToastItemData, 'id'>) => void;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TONE_BAR: Record<ToastTone, string> = {
  info: 'bg-blue',
  success: 'bg-green',
  warning: 'bg-orange',
  error: 'bg-red',
};

export function ToastCard({
  toast,
  onDismiss,
}: {
  toast: ToastItemData;
  onDismiss?: (id: string) => void;
}) {
  const tone = toast.tone || 'info';

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className="flex items-stretch bg-card text-ink border-3 border-ink shadow-md min-w-[280px] max-w-[380px]"
    >
      <div
        aria-hidden="true"
        className={['w-[8px] shrink-0 border-r-2 border-ink', TONE_BAR[tone]].join(
          ' ',
        )}
      />
      <div className="flex-1 p-16 flex items-start justify-between gap-12">
        <div className="flex flex-col gap-4 min-w-0">
          {toast.title ? (
            <p className="font-sans font-bold text-small text-ink">
              {toast.title}
            </p>
          ) : null}
          <p className="font-sans text-small text-ink break-words">
            {toast.message}
          </p>
        </div>
        {onDismiss ? (
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss notification"
            className="inline-flex items-center justify-center w-[44px] h-[44px] border-2 border-ink rounded-[6px] bg-paper text-ink hover:bg-yellow hover:text-[#111111] shrink-0"
          >
            <X className="w-[16px] h-[16px]" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItemData[]>([]);
  const prefersReduced = useReducedMotion();

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastItemData, 'id'>) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
      window.setTimeout(() => {
        dismissToast(id);
      }, 5000);
    },
    [dismissToast],
  );

  useEffect(() => {
    if (toasts.length === 0) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const latest = toasts[toasts.length - 1];
        if (latest) dismissToast(latest.id);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toasts, dismissToast]);

  return (
    <ToastContext.Provider value={{ pushToast, dismissToast }}>
      {children}
      <div
        aria-live="polite"
        aria-label="Notifications"
        className="fixed bottom-24 right-24 z-toast flex flex-col gap-12 pointer-events-none"
      >
        <AnimatePresence>
          {toasts.map((toast) => (
            <motion.div
              key={toast.id}
              initial={prefersReduced ? { opacity: 0 } : { x: 80, opacity: 0 }}
              animate={prefersReduced ? { opacity: 1 } : { x: 0, opacity: 1 }}
              exit={prefersReduced ? { opacity: 0 } : { x: 80, opacity: 0 }}
              transition={prefersReduced ? { duration: 0.12 } : spring}
              className="pointer-events-auto"
            >
              <ToastCard toast={toast} onDismiss={dismissToast} />
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}
