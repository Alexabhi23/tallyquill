'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Feather, KeyRound } from 'lucide-react';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { BlockButton } from '@/components/ui/BlockButton';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { useToast } from '@/components/ui/Toast';

export default function ResetPasswordPage() {
  const router = useRouter();
  const { pushToast } = useToast();

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [confirmError, setConfirmError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [hasSession, setHasSession] = useState(false);

  const configured = isSupabaseConfigured();

  useEffect(() => {
    if (!configured) {
      setCheckingSession(false);
      return;
    }

    const supabase = createClient();
    let active = true;

    supabase.auth.getUser().then(({ data }) => {
      if (!active) return;
      setHasSession(Boolean(data.user));
      setCheckingSession(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY' || session?.user) {
        setHasSession(Boolean(session?.user));
        setCheckingSession(false);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [configured]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    let hasError = false;

    if (password.length < 6) {
      setPasswordError('Password must be at least 6 characters.');
      hasError = true;
    } else {
      setPasswordError('');
    }

    if (confirmPassword !== password) {
      setConfirmError('Passwords do not match.');
      hasError = true;
    } else {
      setConfirmError('');
    }

    if (hasError) return;

    setSubmitting(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;

      pushToast({
        tone: 'success',
        title: 'Password updated',
        message: 'Your new password is active.',
      });
      router.push('/');
      router.refresh();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to update password.';
      setPasswordError(msg);
      pushToast({
        tone: 'error',
        title: 'Password update failed',
        message: msg,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col">
      <div className="max-w-[1200px] w-full mx-auto px-24 py-16 flex items-center justify-between">
        <Link
          href="/"
          className="inline-flex items-center gap-12 min-h-[44px] font-sans font-bold text-h3 text-ink"
        >
          <span
            aria-hidden="true"
            className="w-[36px] h-[36px] border-3 border-ink bg-yellow text-[#111111] shadow-sm flex items-center justify-center"
          >
            <Feather className="w-[18px] h-[18px]" />
          </span>
          <span>Tallyquill</span>
        </Link>
        <ThemeToggle />
      </div>

      <main className="flex-1 flex items-center justify-center px-16 py-32">
        <div className="w-full max-w-[460px]">
          <Card tape="center" padding="lg" className="flex flex-col gap-24">
            <div className="flex flex-col gap-8">
              <span className="text-label uppercase text-ink-soft">
                Paper Desk Auth
              </span>
              <h1 className="text-h1 font-bold text-ink">Reset password</h1>
              <p className="text-small text-ink-soft">
                Choose a new password for your Tallyquill account.
              </p>
            </div>

            {!configured ? (
              <div
                role="status"
                className="p-12 border-3 border-ink bg-orange text-[#111111] text-small font-medium shadow-sm"
              >
                Supabase environment variables are not configured yet.
              </div>
            ) : checkingSession ? (
              <p className="font-mono text-small text-ink-soft">
                Verifying recovery session...
              </p>
            ) : !hasSession ? (
              <div className="flex flex-col gap-16">
                <div
                  role="alert"
                  className="p-16 border-3 border-ink bg-orange text-[#111111] text-small font-medium shadow-sm"
                >
                  Your recovery session is missing or expired. Request a fresh
                  password reset link from the sign-in desk.
                </div>
                <Link
                  href="/login"
                  className="inline-flex items-center justify-center min-h-[48px] px-24 border-3 border-ink rounded-[8px] bg-yellow text-[#111111] font-sans font-bold text-[15px] shadow-md hover:shadow-lg"
                >
                  Back to Sign In
                </Link>
              </div>
            ) : (
              <form
                onSubmit={handleSubmit}
                className="flex flex-col gap-16"
                noValidate
              >
                <Input
                  label="New Password"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Minimum 6 characters"
                  helperText="Use at least 6 characters."
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  error={passwordError}
                />

                <Input
                  label="Confirm New Password"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Re-enter new password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  error={confirmError}
                />

                <BlockButton
                  type="submit"
                  variant="primary"
                  loading={submitting}
                  className="w-full"
                >
                  <span className="inline-flex items-center gap-8">
                    <KeyRound
                      className="w-[18px] h-[18px]"
                      aria-hidden="true"
                    />
                    <span>Update Password</span>
                  </span>
                </BlockButton>
              </form>
            )}
          </Card>
        </div>
      </main>
    </div>
  );
}
