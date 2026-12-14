'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Feather, LogOut, Menu, X } from 'lucide-react';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { BlockButton } from '@/components/ui/BlockButton';
import { useToast } from '@/components/ui/Toast';

const NAV_LINKS = [
  { href: '/', label: 'New Run' },
  { href: '/history', label: 'History' },
  { href: '/design', label: 'Design System' },
];

export function Header() {
  const pathname = usePathname();
  const router = useRouter();
  const { pushToast } = useToast();
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    const supabase = createClient();
    let active = true;

    supabase.auth.getUser().then(({ data }) => {
      if (active) setUserEmail(data.user?.email ?? null);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) setUserEmail(session?.user?.email ?? null);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const handleSignOut = async () => {
    setMenuOpen(false);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signOut();
      if (error) {
        pushToast({
          tone: 'error',
          title: 'Sign-out failed',
          message: error.message,
        });
        return;
      }
      router.push('/login');
      router.refresh();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Sign-out failed',
        message:
          err instanceof Error ? err.message : 'Unable to sign out right now.',
      });
    }
  };

  return (
    <header className="sticky top-0 z-sticky bg-card border-b-3 border-ink">
      <div className="max-w-[1200px] mx-auto px-16 sm:px-24 min-h-[68px] flex items-center justify-between gap-16">
        <div className="flex items-center gap-24">
          <Link
            href="/"
            className="inline-flex items-center gap-12 min-h-[44px] font-sans font-bold text-h3 text-ink tracking-[-0.02em]"
          >
            <span
              aria-hidden="true"
              className="w-[36px] h-[36px] border-3 border-ink bg-yellow text-[#111111] shadow-sm flex items-center justify-center"
            >
              <Feather className="w-[18px] h-[18px]" />
            </span>
            <span>Tallyquill</span>
          </Link>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-8"
          >
            {NAV_LINKS.map((link) => {
              const active =
                link.href === '/'
                  ? pathname === '/'
                  : pathname.startsWith(link.href);

              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={active ? 'page' : undefined}
                  className={[
                    'inline-flex items-center min-h-[44px] px-16 border-2 rounded-[8px] font-sans text-small font-bold transition-colors',
                    active
                      ? 'border-ink bg-yellow text-[#111111] shadow-sm'
                      : 'border-transparent text-ink hover:border-ink hover:bg-paper',
                  ].join(' ')}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="hidden md:flex items-center gap-12">
          <ThemeToggle />

          {userEmail ? (
            <div className="flex items-center gap-8">
              <span className="font-mono text-[12px] text-ink-soft px-8 py-4 border-2 border-ink bg-paper max-w-[180px] truncate">
                {userEmail}
              </span>
              <BlockButton
                variant="secondary"
                onClick={handleSignOut}
                className="min-h-[44px] px-16 py-8"
              >
                <span className="inline-flex items-center gap-8">
                  <LogOut className="w-[16px] h-[16px]" aria-hidden="true" />
                  <span>Sign out</span>
                </span>
              </BlockButton>
            </div>
          ) : (
            <Link
              href="/login"
              className="inline-flex items-center justify-center min-h-[44px] px-16 border-3 border-ink rounded-[8px] bg-yellow text-[#111111] font-sans text-small font-bold shadow-sm hover:shadow-md"
            >
              Sign in
            </Link>
          )}
        </div>

        {/* Mobile Menu Button */}
        <div className="flex md:hidden items-center gap-8">
          <ThemeToggle />
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            onClick={() => setMenuOpen((prev) => !prev)}
            className="inline-flex items-center justify-center w-[44px] h-[44px] border-3 border-ink rounded-[8px] bg-paper text-ink"
          >
            {menuOpen ? (
              <X className="w-[20px] h-[20px]" aria-hidden="true" />
            ) : (
              <Menu className="w-[20px] h-[20px]" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Mobile Drawer Nav */}
      {menuOpen ? (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden border-t-3 border-ink bg-paper p-16 flex flex-col gap-8"
        >
          {NAV_LINKS.map((link) => {
            const active =
              link.href === '/'
                ? pathname === '/'
                : pathname.startsWith(link.href);

            return (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setMenuOpen(false)}
                aria-current={active ? 'page' : undefined}
                className={[
                  'inline-flex items-center min-h-[44px] px-16 border-2 border-ink rounded-[8px] font-sans text-body font-bold',
                  active
                    ? 'bg-yellow text-[#111111] shadow-sm'
                    : 'bg-card text-ink',
                ].join(' ')}
              >
                {link.label}
              </Link>
            );
          })}

          {userEmail ? (
            <div className="pt-8 border-t-2 border-dashed border-ink flex items-center justify-between gap-12">
              <span className="font-mono text-[12px] text-ink-soft truncate">
                {userEmail}
              </span>
              <BlockButton
                variant="secondary"
                onClick={handleSignOut}
                className="min-h-[44px] px-16 py-8"
              >
                Sign out
              </BlockButton>
            </div>
          ) : (
            <Link
              href="/login"
              onClick={() => setMenuOpen(false)}
              className="inline-flex items-center justify-center min-h-[44px] px-16 border-3 border-ink rounded-[8px] bg-yellow text-[#111111] font-sans text-body font-bold shadow-sm"
            >
              Sign in
            </Link>
          )}
        </nav>
      ) : null}
    </header>
  );
}
