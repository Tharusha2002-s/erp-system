// Shared auth constants. Safe to import from proxy.ts (no Node-only APIs).

const isProduction = process.env.NODE_ENV === "production";

/**
 * Session cookie. In production the `__Host-` prefix makes the browser
 * enforce Secure + Path=/ + no Domain, so the cookie can't be overwritten by
 * a subdomain or sent over plain HTTP.
 */
export const SESSION_COOKIE_NAME = isProduction ? "__Host-erp_session" : "erp_session";
export const SESSION_COOKIE_SECURE = isProduction;

/** Absolute session lifetime. */
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/** How often `last_used_at` is refreshed (throttles writes). */
export const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

/** Login rate limiting (FR-AUTH-04). */
export const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const MAX_FAILURES_PER_EMAIL = 5;
export const MAX_FAILURES_PER_IP = 20;

export const LOGIN_PATH = "/login";
export const DEFAULT_AFTER_LOGIN_PATH = "/dashboard";

/**
 * Accept only same-site relative paths for the post-login redirect
 * (prevents open redirects such as `?next=//evil.example`).
 */
export function safeRedirectPath(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_AFTER_LOGIN_PATH;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return DEFAULT_AFTER_LOGIN_PATH;
  }
  if (value === LOGIN_PATH || value.startsWith(`${LOGIN_PATH}?`)) {
    return DEFAULT_AFTER_LOGIN_PATH;
  }
  return value;
}
