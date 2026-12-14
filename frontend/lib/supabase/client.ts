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

export function createClient() {
  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL || "https://placeholder.supabase.co";
  const anonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "placeholder-anon-key";
  return createBrowserClient(url, anonKey);
}
