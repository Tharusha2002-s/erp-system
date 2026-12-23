import { NextResponse, type NextRequest } from "next/server";
import { LOGIN_PATH, SESSION_COOKIE_NAME } from "@/lib/auth/constants";

/**
 * Optimistic auth gate. It only checks that a session cookie is present, so
 * signed-out visitors are sent to the login page before any rendering work.
 * It does NOT validate the session: that happens in the Data Access Layer
 * (lib/auth/dal.ts) on every protected page and Server Action.
 */
const PUBLIC_PATHS = new Set([LOGIN_PATH]);

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (PUBLIC_PATHS.has(pathname)) {
    return NextResponse.next();
  }

  // Server Action calls (POST with a Next-Action header) must reach the action:
  // every action verifies the session itself and answers with a redirect the
  // client router understands. Redirecting the POST here would hand the client
  // an HTML login page where it expects an action response.
  if (request.method === "POST" && request.headers.has("next-action")) {
    return NextResponse.next();
  }

  if (!request.cookies.has(SESSION_COOKIE_NAME)) {
    const loginUrl = new URL(LOGIN_PATH, request.nextUrl);
    if (pathname !== "/") {
      loginUrl.searchParams.set("next", `${pathname}${search}`);
    }
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  // Everything except Next.js internals and static files (anything with an extension).
  matcher: ["/((?!_next/static|_next/image|.*\\.[\\w]+$).*)"],
};
