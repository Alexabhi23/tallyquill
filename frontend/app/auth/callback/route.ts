import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import type { EmailOtpType } from '@supabase/supabase-js';
import { sanitizeNextPath } from '@/lib/supabase/client';
import { createClient } from '@/lib/supabase/server';

const ALLOWED_OTP_TYPES = new Set<EmailOtpType>([
  'signup',
  'magiclink',
  'recovery',
  'email',
  'email_change',
]);

function redirectAndClearNext(url: string): NextResponse {
  const res = NextResponse.redirect(url);
  res.cookies.set('tq_auth_next', '', { path: '/', maxAge: 0 });
  return res;
}

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const tokenHash = searchParams.get('token_hash');
  const type = searchParams.get('type');
  const errorDescription =
    searchParams.get('error_description') || searchParams.get('error');
  const cookieStore = cookies();
  const rawNext =
    searchParams.get('next') ??
    cookieStore.get('tq_auth_next')?.value ??
    (type === 'recovery' ? '/reset-password' : null);
  const safeNext = sanitizeNextPath(rawNext);

  if (errorDescription) {
    return redirectAndClearNext(
      `${origin}/login?error=${encodeURIComponent(errorDescription)}`,
    );
  }

  const supabase = createClient();

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return redirectAndClearNext(`${origin}${safeNext}`);
    }
    return redirectAndClearNext(
      `${origin}/login?error=${encodeURIComponent(error.message)}`,
    );
  }

  if (tokenHash && type) {
    if (!ALLOWED_OTP_TYPES.has(type as EmailOtpType)) {
      return redirectAndClearNext(
        `${origin}/login?error=${encodeURIComponent('Unsupported authentication verification type')}`,
      );
    }
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: type as EmailOtpType,
    });
    if (!error) {
      return redirectAndClearNext(`${origin}${safeNext}`);
    }
    return redirectAndClearNext(
      `${origin}/login?error=${encodeURIComponent(error.message)}`,
    );
  }

  return redirectAndClearNext(
    `${origin}/login?error=${encodeURIComponent('Missing authentication code or token')}`,
  );
}
