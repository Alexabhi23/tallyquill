'use client';

import React from 'react';
import { ThemeProvider } from '@/components/ui/ThemeToggle';
import { ToastProvider } from '@/components/ui/Toast';
import { RunStreamProvider } from '@/lib/run-stream-context';

export function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <ToastProvider>
        <RunStreamProvider>{children}</RunStreamProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
