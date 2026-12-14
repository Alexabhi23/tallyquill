import { createBrowserClient } from "@supabase/ssr";

export function isSupabaseConfigured(): boolean {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  const key = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "").trim();
  if (!url || !key) return false;
  if (
    url.includes("[YOUR-PROJECT-REF]") ||
    url.includes("placeholder.supabase.co")
  ) {
    return false;
  }
  if (
    key === "your-supabase-anon-key" ||
    key.startsWith("your-") ||
    key.includes("placeholder-anon-key")
  ) {
    return false;
  }
  return true;
}

export function sanitizeNextPath(rawNext: string | null | undefined): string {
  return rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//")
    ? rawNext
    : "/";
}

export function getAuthSiteOrigin(): string {
  const configured = (process.env.NEXT_PUBLIC_SITE_URL ?? "")
    .trim()
    .replace(/\/+$/, "");
  if (configured) {
    const low = configured.toLowerCase();
    if (
      !low.includes("[your-") &&
      !low.startsWith("your-") &&
      !low.includes("your-app.vercel.app") &&
      !low.includes("placeholder")
    ) {
      return configured;
    }
  }
  return typeof window !== "undefined" ? window.location.origin : "";
}

export function getAuthRedirectUrl(nextPath: string = "/"): string {
  const safeNext = sanitizeNextPath(nextPath);
  if (typeof document !== "undefined") {
    const secure =
      typeof window !== "undefined" && window.location.protocol === "https:"
        ? "; Secure"
        : "";
    if (safeNext !== "/") {
      document.cookie = `tq_auth_next=${encodeURIComponent(safeNext)}; path=/; max-age=900; SameSite=Lax${secure}`;
    } else {
      document.cookie = `tq_auth_next=; path=/; max-age=0; SameSite=Lax${secure}`;
    }
  }
  return `${getAuthSiteOrigin()}/auth/callback`;
}

export function createClient() {
  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL || "https://placeholder.supabase.co";
  const anonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "placeholder-anon-key";
  return createBrowserClient(url, anonKey);
}
