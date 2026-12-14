'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Feather, KeyRound, Lock, Mail, UserPlus } from 'lucide-react';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { BlockButton } from '@/components/ui/BlockButton';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { useToast } from '@/components/ui/Toast';

type AuthMode = 'signin' | 'signup' | 'magic';

const AUTH_TABS: Array<{ id: AuthMode; label: string }> = [
  { id: 'signin', label: 'Sign In' },
  { id: 'signup', label: 'Sign Up' },
  { id: 'magic', label: 'Magic Link' },
];

function sanitizeNext(rawNext: string | null): string {
  if (!rawNext) return '/';
  return rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/';
}

function LoginFormContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const urlError = searchParams.get('error');
  const safeNext = sanitizeNext(searchParams.get('next'));
  const { pushToast } = useToast();

  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [emailError, setEmailError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [confirmPasswordError, setConfirmPasswordError] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [oauthLoading, setOauthLoading] = useState(false);

  const [notice, setNotice] = useState<{
    title: string;
    body: string;
  } | null>(null);

  const configured = isSupabaseConfigured();

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setEmailError('');
    setPasswordError('');
    setConfirmPasswordError('');
    setNotice(null);
  };

  const validateEmail = (): string | null => {
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes('@')) {
      setEmailError('Enter a valid email address.');
      return null;
    }
    setEmailError('');
    return trimmed;
  };

  const handleSignInPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = validateEmail();
    let hasError = !trimmed;

    if (!password) {
      setPasswordError('Enter your password.');
      hasError = true;
    } else {
      setPasswordError('');
    }

    if (hasError || !trimmed) return;

    setSubmitting(true);
    setNotice(null);

    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithPassword({
        email: trimmed,
        password,
      });
      if (error) throw error;
      pushToast({
        tone: 'success',
        title: 'Signed in',
        message: `Welcome back, ${trimmed}.`,
      });
      router.push(safeNext);
      router.refresh();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to sign in with password.';
      setPasswordError(msg);
      pushToast({ tone: 'error', title: 'Sign-in failed', message: msg });
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotPassword = async () => {
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes('@')) {
      setEmailError('Enter your email address first to reset your password.');
      return;
    }

    setEmailError('');
    setPasswordError('');
    setResettingPassword(true);
    setNotice(null);

    try {
      const supabase = createClient();
      const { error } = await supabase.auth.resetPasswordForEmail(trimmed, {
        redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
      });
      if (error) throw error;
      setNotice({
        title: 'Password reset link sent',
        body: `We sent password recovery instructions to ${trimmed}. Open the link in your inbox to set a new password.`,
      });
      pushToast({
        tone: 'success',
        title: 'Reset email sent',
        message: `Check ${trimmed} for your recovery link.`,
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to send password reset email.';
      setEmailError(msg);
      pushToast({ tone: 'error', title: 'Reset failed', message: msg });
    } finally {
      setResettingPassword(false);
    }
  };

  const handleSignUpPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = validateEmail();
    let hasError = !trimmed;

    if (password.length < 6) {
      setPasswordError('Password must be at least 6 characters.');
      hasError = true;
    } else {
      setPasswordError('');
    }

    if (confirmPassword !== password) {
      setConfirmPasswordError('Passwords do not match.');
      hasError = true;
    } else {
      setConfirmPasswordError('');
    }

    if (hasError || !trimmed) return;

    setSubmitting(true);
    setNotice(null);

    try {
      const supabase = createClient();
      const { data, error } = await supabase.auth.signUp({
        email: trimmed,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNext)}`,
        },
      });
      if (error) throw error;

      if (data.session) {
        pushToast({
          tone: 'success',
          title: 'Account created',
          message: `Signed in as ${trimmed}.`,
        });
        router.push(safeNext);
        router.refresh();
        return;
      }

      setNotice({
        title: 'Check your inbox to confirm your email',
        body: `We sent a confirmation link to ${trimmed}. Open the link to activate your account and continue.`,
      });
      pushToast({
        tone: 'success',
        title: 'Confirmation sent',
        message: `Check ${trimmed} to verify your account.`,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to create account.';
      setEmailError(msg);
      pushToast({ tone: 'error', title: 'Sign-up failed', message: msg });
    } finally {
      setSubmitting(false);
    }
  };

  const handleMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = validateEmail();
    if (!trimmed) return;

    setSubmitting(true);
    setNotice(null);

    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithOtp({
        email: trimmed,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNext)}`,
        },
      });
      if (error) throw error;
      setNotice({
        title: 'Check your inbox',
        body: `We sent a one-click sign-in link to ${trimmed}.`,
      });
      pushToast({
        tone: 'success',
        title: 'Magic link sent',
        message: `Check ${trimmed} to sign in.`,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to send magic link.';
      setEmailError(msg);
      pushToast({ tone: 'error', title: 'Sign-in failed', message: msg });
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setOauthLoading(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNext)}`,
        },
      });
      if (error) throw error;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Unable to start Google sign-in.';
      pushToast({ tone: 'error', title: 'Google OAuth error', message: msg });
      setOauthLoading(false);
    }
  };

  const headingTitle =
    mode === 'signin'
      ? 'Sign in'
      : mode === 'signup'
        ? 'Create account'
        : 'Magic link';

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
        <div className="flex items-center gap-12">
          <Link
            href="/design"
            className="inline-flex items-center min-h-[44px] px-12 font-mono text-[13px] underline text-ink"
          >
            /design
          </Link>
          <ThemeToggle />
        </div>
      </div>

      <main className="flex-1 flex items-center justify-center px-16 py-32">
        <div className="w-full max-w-[460px]">
          <Card tape="center" padding="lg" className="flex flex-col gap-24">
            <div className="flex flex-col gap-8">
              <span className="text-label uppercase text-ink-soft">
                Paper Desk Auth
              </span>
              <h1 className="text-h1 font-bold text-ink">{headingTitle}</h1>
              <p className="text-small text-ink-soft">
                Evidence-backed talent market briefs. Session managed via
                Supabase SSR cookies.
              </p>
            </div>

            {!configured ? (
              <div
                role="status"
                className="p-12 border-3 border-ink bg-orange text-[#111111] text-small font-medium shadow-sm"
              >
                Supabase environment variables are not configured yet. Configure{' '}
                <code className="font-mono">NEXT_PUBLIC_SUPABASE_URL</code> and{' '}
                <code className="font-mono">NEXT_PUBLIC_SUPABASE_ANON_KEY</code>{' '}
                to enable live auth.
              </div>
            ) : null}

            {urlError ? (
              <div
                role="alert"
                className="p-12 border-3 border-ink bg-red text-[#111111] text-small font-medium shadow-sm"
              >
                {urlError}
              </div>
            ) : null}

            {/* Paper Desk Mode Selector Tabs */}
            <div
              role="tablist"
              aria-label="Authentication method"
              className="grid grid-cols-3 gap-8"
            >
              {AUTH_TABS.map((tab) => {
                const selected = mode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => switchMode(tab.id)}
                    className={[
                      'min-h-[44px] px-8 py-8 border-3 border-ink rounded-[8px]',
                      'font-sans text-small font-bold transition-colors cursor-pointer',
                      'focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-blue focus-visible:outline-offset-[3px]',
                      selected
                        ? 'bg-yellow text-[#111111] shadow-sm'
                        : 'bg-paper text-ink hover:bg-card',
                    ].join(' ')}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {notice ? (
              <div
                role="status"
                className="p-16 border-3 border-ink bg-green text-[#111111] shadow-sm flex flex-col gap-4"
              >
                <p className="font-bold text-body">{notice.title}</p>
                <p className="text-small">{notice.body}</p>
              </div>
            ) : null}

            {mode === 'signin' ? (
              <form
                onSubmit={handleSignInPassword}
                className="flex flex-col gap-16"
                noValidate
              >
                <Input
                  label="Work Email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  error={emailError}
                />

                <Input
                  label="Password"
                  type="password"
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  error={passwordError}
                />

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleForgotPassword}
                    disabled={resettingPassword || submitting}
                    className="inline-flex items-center min-h-[44px] px-8 font-mono text-[13px] font-bold underline text-ink-soft hover:text-ink disabled:opacity-50 cursor-pointer"
                  >
                    {resettingPassword
                      ? 'Sending reset link...'
                      : 'Forgot password?'}
                  </button>
                </div>

                <BlockButton
                  type="submit"
                  variant="primary"
                  loading={submitting}
                  className="w-full"
                >
                  <span className="inline-flex items-center gap-8">
                    <Lock className="w-[18px] h-[18px]" aria-hidden="true" />
                    <span>Sign In</span>
                  </span>
                </BlockButton>
              </form>
            ) : null}

            {mode === 'signup' ? (
              <form
                onSubmit={handleSignUpPassword}
                className="flex flex-col gap-16"
                noValidate
              >
                <Input
                  label="Work Email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  error={emailError}
                />

                <Input
                  label="Password"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Minimum 6 characters"
                  helperText="Use at least 6 characters."
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  error={passwordError}
                />

                <Input
                  label="Confirm Password"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Re-enter password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  error={confirmPasswordError}
                />

                <BlockButton
                  type="submit"
                  variant="primary"
                  loading={submitting}
                  className="w-full"
                >
                  <span className="inline-flex items-center gap-8">
                    <UserPlus
                      className="w-[18px] h-[18px]"
                      aria-hidden="true"
                    />
                    <span>Create Account</span>
                  </span>
                </BlockButton>
              </form>
            ) : null}

            {mode === 'magic' ? (
              <form
                onSubmit={handleMagicLink}
                className="flex flex-col gap-16"
                noValidate
              >
                <Input
                  label="Work Email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  error={emailError}
                />

                <BlockButton
                  type="submit"
                  variant="primary"
                  loading={submitting}
                  className="w-full"
                >
                  <span className="inline-flex items-center gap-8">
                    <Mail className="w-[18px] h-[18px]" aria-hidden="true" />
                    <span>Send Magic Link</span>
                  </span>
                </BlockButton>
              </form>
            ) : null}

            <div className="flex items-center gap-12">
              <div className="flex-1 border-t-2 border-dashed border-ink" />
              <span className="font-mono text-[12px] uppercase text-ink-soft">
                or
              </span>
              <div className="flex-1 border-t-2 border-dashed border-ink" />
            </div>

            <BlockButton
              type="button"
              variant="secondary"
              loading={oauthLoading}
              onClick={handleGoogleSignIn}
              className="w-full"
            >
              <span className="inline-flex items-center gap-8">
                <KeyRound className="w-[18px] h-[18px]" aria-hidden="true" />
                <span>Continue with Google</span>
              </span>
            </BlockButton>
          </Card>
        </div>
      </main>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-paper flex items-center justify-center font-mono text-small">
          Loading sign-in desk...
        </div>
      }
    >
      <LoginFormContent />
    </Suspense>
  );
}
