import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_PATHS = ["/", "/login", "/auth/callback", "/design"];

function sanitizeNextPath(rawNext: string | null | undefined): string {
  if (!rawNext) return "/";
  return rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/";
}

function redirectWithCookies(
  targetUrl: URL,
  supabaseResponse: NextResponse,
): NextResponse {
  const redirectRes = NextResponse.redirect(targetUrl);
  supabaseResponse.cookies.getAll().forEach((cookie) => {
    redirectRes.cookies.set(cookie.name, cookie.value, cookie);
  });
  return redirectRes;
}

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  const supabaseAnonKey = (
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ""
  ).trim();

  if (
    !supabaseUrl ||
    !supabaseAnonKey ||
    supabaseUrl.includes("[YOUR-PROJECT-REF]") ||
    supabaseUrl.includes("placeholder.supabase.co") ||
    supabaseAnonKey === "your-supabase-anon-key" ||
    supabaseAnonKey.startsWith("your-") ||
    supabaseAnonKey.includes("placeholder-anon-key")
  ) {
    return supabaseResponse;
  }

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(
        cookiesToSet: { name: string; value: string; options: CookieOptions }[],
      ) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value),
        );
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options),
        );
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const pathname = request.nextUrl.pathname;
  const isPublic = PUBLIC_PATHS.some((p) =>
    p === "/" ? pathname === "/" : pathname === p || pathname.startsWith(`${p}/`),
  );

  // Allow /reset-password when authenticated OR when arriving directly with recovery query params
  const isResetPasswordRoute =
    pathname === "/reset-password" || pathname.startsWith("/reset-password/");
  const hasRecoveryParams =
    request.nextUrl.searchParams.has("code") ||
    (request.nextUrl.searchParams.has("token_hash") &&
      request.nextUrl.searchParams.get("type") === "recovery");

  if (!user && !isPublic && !(isResetPasswordRoute && hasRecoveryParams)) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    const intendedPath = `${pathname}${request.nextUrl.search}`;
    loginUrl.searchParams.set("next", sanitizeNextPath(intendedPath));
    return redirectWithCookies(loginUrl, supabaseResponse);
  }

  if (user && pathname === "/login") {
    const safeNext = sanitizeNextPath(request.nextUrl.searchParams.get("next"));
    const targetPath = safeNext.startsWith("/login") ? "/" : safeNext;
    const targetUrl = new URL(targetPath, request.url);
    return redirectWithCookies(targetUrl, supabaseResponse);
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
