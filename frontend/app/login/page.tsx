'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Feather, Mail } from 'lucide-react';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { BlockButton } from '@/components/ui/BlockButton';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { useToast } from '@/components/ui/Toast';

function LoginFormContent() {
  const searchParams = useSearchParams();
  const urlError = searchParams.get('error');
  const { pushToast } = useToast();

  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState('');
  const [sendingLink, setSendingLink] = useState(false);
  const [oauthLoading, setOauthLoading] = useState(false);
  const [magicLinkSent, setMagicLinkSent] = useState(false);

  const configured = isSupabaseConfigured();

  const handleMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes('@')) {
      setEmailError('Enter a valid email address.');
      return;
    }

    setEmailError('');
    setSendingLink(true);

    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithOtp({
        email: trimmed,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback`,
        },
      });
      if (error) throw error;
      setMagicLinkSent(true);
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
      setSendingLink(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setOauthLoading(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/auth/callback`,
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
        <div className="w-full max-w-[440px]">
          <Card tape="center" padding="lg" className="flex flex-col gap-24">
            <div className="flex flex-col gap-8">
              <span className="text-label uppercase text-ink-soft">
                Paper Desk Auth
              </span>
              <h1 className="text-h1 font-bold text-ink">Sign in</h1>
              <p className="text-small text-ink-soft">
                Evidence-backed talent market briefs. Session managed via
                Supabase SSR cookies.
              </p>
            </div>

            {!configured ? (
              <div
                role="status"
                className="p-12 border-2 border-ink bg-orange text-[#111111] text-small font-medium"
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
                className="p-12 border-2 border-ink bg-red text-[#111111] text-small font-medium"
              >
                {urlError}
              </div>
            ) : null}

            {magicLinkSent ? (
              <div
                role="status"
                className="p-16 border-3 border-ink bg-green text-[#111111] flex flex-col gap-4"
              >
                <p className="font-bold text-body">Check your inbox</p>
                <p className="text-small">
                  We sent a one-click sign-in link to{' '}
                  <span className="font-mono font-bold">{email}</span>.
                </p>
              </div>
            ) : null}

            <form onSubmit={handleMagicLink} className="flex flex-col gap-16">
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
                loading={sendingLink}
                className="w-full"
              >
                <span className="inline-flex items-center gap-8">
                  <Mail className="w-[18px] h-[18px]" aria-hidden="true" />
                  <span>Send Magic Link</span>
                </span>
              </BlockButton>
            </form>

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
              Continue with Google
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
