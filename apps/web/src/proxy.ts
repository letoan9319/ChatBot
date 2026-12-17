import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { rootAuthRedirectPath } from "@/core/auth-flow";
import { filterNonClearingCookies } from "@/core/session-cookies";

export async function proxy(request: NextRequest) {
  const authRedirect = rootAuthRedirectPath(request.nextUrl);
  if (authRedirect) {
    return NextResponse.redirect(new URL(authRedirect, request.url));
  }
  let response = NextResponse.next({ request });
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )
    return response;
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(items) {
          const safeItems = filterNonClearingCookies(items);
          if (!safeItems.length) return;
          for (const { name, value } of safeItems) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of safeItems)
            response.cookies.set(name, value, options);
        },
      },
    },
  );
  await supabase.auth.getUser();
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  matcher: [
    // API routes authenticate directly via sessionClient() to avoid double refresh races.
    "/((?!api(?:/|$)|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
