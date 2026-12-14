'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Sparkles } from 'lucide-react';
import { getPrefs, updatePrefs } from '@/lib/api';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { useRunStream } from '@/lib/run-stream-context';
import { Header } from '@/components/ui/Header';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Chip } from '@/components/ui/Chip';
import { BlockButton } from '@/components/ui/BlockButton';
import { MemoryChip } from '@/components/ui/MemoryChip';
import { useToast } from '@/components/ui/Toast';
import type { UserPrefs } from '@/lib/types';

const SENIORITY_OPTIONS = [
  { id: 'junior', label: 'Junior' },
  { id: 'mid', label: 'Mid' },
  { id: 'senior', label: 'Senior' },
  { id: 'staff', label: 'Staff' },
  { id: 'lead', label: 'Lead' },
];

const REMOTE_OPTIONS = [
  { id: 'any', label: 'Any' },
  { id: 'remote', label: 'Remote' },
  { id: 'hybrid', label: 'Hybrid' },
  { id: 'onsite', label: 'On-site' },
];

const CURRENCY_OPTIONS = ['USD', 'INR', 'GBP', 'EUR', 'CAD', 'AUD'];

export default function RequestPage() {
  const router = useRouter();
  const { startRun } = useRunStream();
  const { pushToast } = useToast();

  const [role, setRole] = useState('');
  const [location, setLocation] = useState('');
  const [seniority, setSeniority] = useState('mid');
  const [remote, setRemote] = useState('any');
  const [currency, setCurrency] = useState('USD');

  const [prefs, setPrefs] = useState<UserPrefs>({
    currency: 'USD',
    default_location: '',
    seniority: 'mid',
  });

  const [errors, setErrors] = useState<{ role?: string; location?: string }>({});
  const [submitting, setSubmitting] = useState(false);

  const dirtyCurrencyRef = useRef(false);
  const dirtySeniorityRef = useRef(false);
  const dirtyLocationRef = useRef(false);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (isSupabaseConfigured()) {
        const supabase = createClient();
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session) return;
      }

      getPrefs()
        .then((loaded) => {
          if (!active) return;
          setPrefs((prev) => ({
            currency: dirtyCurrencyRef.current
              ? prev.currency
              : loaded.currency || prev.currency,
            seniority: dirtySeniorityRef.current
              ? prev.seniority
              : loaded.seniority || prev.seniority,
            default_location: dirtyLocationRef.current
              ? prev.default_location
              : loaded.default_location ?? prev.default_location,
          }));
          if (loaded.currency && !dirtyCurrencyRef.current) {
            setCurrency(loaded.currency);
          }
          if (loaded.seniority && !dirtySeniorityRef.current) {
            setSeniority(loaded.seniority);
          }
          if (loaded.default_location && !dirtyLocationRef.current) {
            setLocation((prev) => prev || loaded.default_location);
          }
        })
        .catch(() => {
          // Backend may not be running yet; keep defaults.
        });
    };

    load();

    return () => {
      active = false;
    };
  }, []);

  const handlePrefSave = async (
    key: keyof UserPrefs,
    nextVal: string,
  ) => {
    const optimistic = { ...prefs, [key]: nextVal };
    setPrefs(optimistic);

    if (key === 'currency') {
      dirtyCurrencyRef.current = true;
      if (nextVal) setCurrency(nextVal);
    }
    if (key === 'seniority') {
      dirtySeniorityRef.current = true;
      if (nextVal) setSeniority(nextVal);
    }
    if (key === 'default_location') {
      dirtyLocationRef.current = true;
      if (nextVal) setLocation(nextVal);
    }

    if (isSupabaseConfigured()) {
      const supabase = createClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) {
        pushToast({
          tone: 'info',
          title: 'Applied locally',
          message: 'Sign in to save defaults across sessions.',
        });
        return;
      }
    }

    try {
      const saved = await updatePrefs({ [key]: nextVal });
      setPrefs(saved);
      pushToast({
        tone: 'success',
        title: 'Memory updated',
        message: `Saved ${key.replace('_', ' ')}: ${nextVal || 'cleared'}`,
      });
    } catch (err) {
      pushToast({
        tone: 'warning',
        title: 'Saved locally',
        message:
          err instanceof Error
            ? `Backend prefs unavailable (${err.message})`
            : 'Could not sync preferences to server.',
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextErrors: { role?: string; location?: string } = {};

    if (!role.trim()) {
      nextErrors.role = 'Enter a target role title (e.g. Data Analyst).';
    }
    if (!location.trim()) {
      nextErrors.location = 'Enter a city, state, or country.';
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    setErrors({});
    setSubmitting(true);

    if (isSupabaseConfigured()) {
      const supabase = createClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) {
        pushToast({
          tone: 'info',
          title: 'Sign in required',
          message: 'Please sign in to launch a market research run.',
        });
        setSubmitting(false);
        router.push('/login?next=/');
        return;
      }
    }

    try {
      const runId = await startRun({
        role: role.trim(),
        location: location.trim(),
        seniority,
        remote,
        currency,
      });
      router.push(`/runs/${runId}`);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Could not start market run.';
      pushToast({
        tone: 'error',
        title: 'Run failed to start',
        message: msg,
      });
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-paper text-ink flex flex-col">
      <Header />

      <main className="flex-1 max-w-[960px] w-full mx-auto px-16 sm:px-24 py-32 sm:py-48 flex flex-col gap-24">
        <div className="flex flex-col gap-12">
          <div className="inline-flex items-center gap-8 self-start px-12 py-4 border-2 border-ink bg-tape text-[#111111] font-mono text-[12px] uppercase tracking-[0.08em]">
            <Sparkles className="w-[14px] h-[14px]" aria-hidden="true" />
            <span>LangGraph Talent Market Agent</span>
          </div>
          <h1 className="text-h1 sm:text-display font-bold text-ink">
            New Talent Brief
          </h1>
          <p className="text-body text-ink-soft max-w-[640px]">
            Describe the role and market. Tallyquill checks clarity, plans
            search titles, fetches live job postings, computes verified salary
            and skill statistics, and cites every insight.
          </p>
        </div>

        {/* Long-Term Memory Chips */}
        <section
          aria-label="Saved hiring defaults"
          className="flex flex-wrap items-center gap-12"
        >
          <span className="text-label uppercase text-ink-soft mr-4">
            Memory:
          </span>
          <MemoryChip
            label="Currency"
            value={prefs.currency}
            options={CURRENCY_OPTIONS}
            onSave={(val) => handlePrefSave('currency', val)}
          />
          <MemoryChip
            label="Location"
            value={prefs.default_location}
            placeholder="Any city"
            onSave={(val) => handlePrefSave('default_location', val)}
          />
          <MemoryChip
            label="Seniority"
            value={prefs.seniority}
            options={SENIORITY_OPTIONS.map((s) => s.id)}
            onSave={(val) => handlePrefSave('seniority', val)}
          />
        </section>

        {/* Request Form Card */}
        <Card tape="left" padding="lg">
          <form onSubmit={handleSubmit} className="flex flex-col gap-24">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-24">
              <Input
                label="Target Role"
                placeholder="e.g. Senior Data Analyst"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                error={errors.role}
                helperText="Be broad or specific — Tallyquill will ask if ambiguous."
              />

              <Input
                label="Location"
                placeholder="e.g. Bengaluru, India or Austin, TX"
                value={location}
                onChange={(e) => {
                  dirtyLocationRef.current = true;
                  setLocation(e.target.value);
                }}
                error={errors.location}
                helperText="City, state, or country supported by Adzuna."
              />
            </div>

            {/* Seniority Chips */}
            <fieldset className="flex flex-col gap-8">
              <legend className="text-label uppercase text-ink mb-4">
                Seniority
              </legend>
              <div className="flex flex-wrap gap-8">
                {SENIORITY_OPTIONS.map((opt) => (
                  <Chip
                    key={opt.id}
                    selected={seniority === opt.id}
                    onClick={() => {
                      dirtySeniorityRef.current = true;
                      setSeniority(opt.id);
                    }}
                  >
                    {opt.label}
                  </Chip>
                ))}
              </div>
            </fieldset>

            {/* Work Mode Chips */}
            <fieldset className="flex flex-col gap-8">
              <legend className="text-label uppercase text-ink mb-4">
                Work Mode
              </legend>
              <div className="flex flex-wrap gap-8">
                {REMOTE_OPTIONS.map((opt) => (
                  <Chip
                    key={opt.id}
                    selected={remote === opt.id}
                    onClick={() => setRemote(opt.id)}
                  >
                    {opt.label}
                  </Chip>
                ))}
              </div>
            </fieldset>

            {/* Currency Chips */}
            <fieldset className="flex flex-col gap-8">
              <legend className="text-label uppercase text-ink mb-4">
                Reporting Currency
              </legend>
              <div className="flex flex-wrap gap-8">
                {CURRENCY_OPTIONS.map((code) => (
                  <Chip
                    key={code}
                    selected={currency === code}
                    onClick={() => {
                      dirtyCurrencyRef.current = true;
                      setCurrency(code);
                    }}
                  >
                    {code}
                  </Chip>
                ))}
              </div>
            </fieldset>

            <div className="pt-16 border-t-2 border-dashed border-ink flex flex-col sm:flex-row sm:items-center justify-between gap-16">
              <p className="font-mono text-[12px] text-ink-soft">
                Live SSE stream · Human-in-the-loop checkpoints enabled
              </p>
              <BlockButton
                type="submit"
                variant="primary"
                loading={submitting}
              >
                <span className="inline-flex items-center gap-8">
                  <span>Run Market Research</span>
                  <ArrowRight className="w-[18px] h-[18px]" aria-hidden="true" />
                </span>
              </BlockButton>
            </div>
          </form>
        </Card>
      </main>
    </div>
  );
}
