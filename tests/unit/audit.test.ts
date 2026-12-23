import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clientIpFrom } from "../../lib/auth/client-ip";
import { safeRedirectPath } from "../../lib/auth/constants";
import { INTEGRITY_CHECKS } from "../../lib/integrity/checks";
import { isCalendarDay } from "../../lib/time";

describe("post-login redirect (Stage 11 fix)", () => {
  it("keeps same-site paths with their query and hash", () => {
    assert.equal(safeRedirectPath("/payments?shop=1#top"), "/payments?shop=1#top");
    assert.equal(safeRedirectPath("/reports/view?report=cashbook"), "/reports/view?report=cashbook");
  });

  it("refuses anything that a browser could turn into another site", () => {
    for (const bad of ["/\t/evil.example", "/\n/evil.example", "/\r/evil.example", "//evil.example", "/\\evil.example", "https://evil.example", "evil.example", "", "/x".padEnd(3000, "x")]) {
      assert.equal(safeRedirectPath(bad), "/dashboard", JSON.stringify(bad.slice(0, 30)));
    }
    assert.equal(safeRedirectPath(undefined), "/dashboard");
    assert.equal(safeRedirectPath(["/payments"]), "/dashboard");
  });

  it("never loops back to the login page", () => {
    assert.equal(safeRedirectPath("/login"), "/dashboard");
    assert.equal(safeRedirectPath("/login?next=/x"), "/dashboard");
  });
});

describe("calendar days (Stage 11 fix)", () => {
  it("accepts real days, including 29 February in a leap year", () => {
    for (const day of ["2026-12-24", "2028-02-29", "2026-01-31"]) assert.ok(isCalendarDay(day), day);
  });
  it("rejects impossible or malformed days", () => {
    for (const day of ["2026-02-30", "2027-02-29", "2026-13-01", "2026-04-31", "2026-1-1", "26-01-01", "2026-01-01T00:00", "", "2026-00-10"]) assert.equal(isCalendarDay(day), false, day);
  });
});

describe("integrity checks", () => {
  it("have unique ids and each is one read-only SELECT", () => {
    assert.equal(new Set(INTEGRITY_CHECKS.map((c) => c.id)).size, INTEGRITY_CHECKS.length);
    for (const c of INTEGRITY_CHECKS) {
      assert.match(c.sql.trim(), /^SELECT/i, c.id);
      assert.doesNotMatch(c.sql, /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE)\b/i, c.id);
      assert.ok(!c.sql.includes(";"), c.id);
    }
  });
});

describe("client IP for the login limit (Stage 11 follow-up)", () => {
  it("uses the address the nearest proxy saw, not one the client typed in", () => {
    // Client sends "X-Forwarded-For: 1.2.3.4"; the proxy appends the real address.
    assert.equal(clientIpFrom("1.2.3.4, 203.0.113.7", null), "203.0.113.7");
    assert.equal(clientIpFrom("203.0.113.7", null), "203.0.113.7"); // hosts that replace the header (Vercel)
    assert.equal(clientIpFrom(" 10.0.0.1 ,  198.51.100.2 ", null), "198.51.100.2");
  });
  it("falls back to X-Real-IP, then to nothing", () => {
    assert.equal(clientIpFrom(null, "198.51.100.9"), "198.51.100.9");
    assert.equal(clientIpFrom("", ""), null);
    assert.equal(clientIpFrom(null, null), null);
    assert.equal(clientIpFrom("x".repeat(100), null)?.length, 64);
  });
});
