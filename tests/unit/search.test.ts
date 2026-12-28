import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  GROUP_ORDER,
  RECENT_LIMIT,
  SEARCH_MAX_LENGTH,
  SEARCH_PAGES,
  addRecent,
  escapeLike,
  matchParts,
  matchRank,
  normalizeQuery,
  orderGroups,
  parseRecent,
  phoneDigits,
  rankBy,
  searchPages,
  searchReports,
} from "../../lib/search/rules";

describe("global search: the query (T128)", () => {
  it("is trimmed, single-spaced, NFC and capped; anything not text is empty", () => {
    assert.equal(normalizeQuery("  Rice   1kg  "), "Rice 1kg");
    assert.equal(normalizeQuery("x".repeat(500)).length, SEARCH_MAX_LENGTH);
    assert.equal(normalizeQuery("ක\u0DCA"), "ක\u0DCA".normalize("NFC"));
    for (const bad of [undefined, null, 12, {}, ["a"]]) assert.equal(normalizeQuery(bad), "");
  });

  it("a phone-like query gives its digits, however it was typed", () => {
    assert.equal(phoneDigits("077 123-4567"), "0771234567");
    assert.equal(phoneDigits("+94 (77) 1234567"), "94771234567");
    assert.equal(phoneDigits("07"), null); // too short to mean a phone number
    assert.equal(phoneDigits("INV-0001"), null);
  });
});

describe("global search: ranking and highlighting", () => {
  it("exact beats starts-with beats a word start beats anywhere; case does not matter", () => {
    assert.equal(matchRank("Rice", "rice"), 4);
    assert.equal(matchRank("Rice 1kg", "RICE"), 3);
    assert.equal(matchRank("Red rice", "rice"), 2);
    assert.equal(matchRank("INV-0042", "0042"), 2);
    assert.equal(matchRank("Licorice", "rice"), 1);
    assert.equal(matchRank("Sugar", "rice"), 0);
    assert.equal(matchRank(null, "rice"), 0);
  });

  it("best matches first, ties keep their order (newest first), and only the limit", () => {
    const rows = ["Licorice", "Red rice", "Rice", "Rice flour", "Brown rice"];
    assert.deepEqual(
      rankBy(rows, (r) => [r], "rice", 4),
      ["Rice", "Rice flour", "Red rice", "Brown rice"],
    );
  });

  it("marks every match, in any case, and treats regex characters as text", () => {
    assert.deepEqual(matchParts("Rice and rice", "RICE"), [
      { text: "Rice", match: true },
      { text: " and ", match: false },
      { text: "rice", match: true },
    ]);
    assert.deepEqual(matchParts("Cost (Rs.)", "(rs.)"), [
      { text: "Cost ", match: false },
      { text: "(Rs.)", match: true },
    ]);
    assert.deepEqual(matchParts("Sugar", "rice"), [{ text: "Sugar", match: false }]);
    assert.deepEqual(matchParts("සීනි 1kg", "සීනි"), [
      { text: "සීනි", match: true },
      { text: " 1kg", match: false },
    ]);
  });
});

describe("global search: pages and reports", () => {
  it("every page it offers is a real page of the app", () => {
    for (const page of SEARCH_PAGES) {
      const file = join(process.cwd(), "app", "(app)", ...page.href.split("/").filter(Boolean), "page.tsx");
      assert.ok(existsSync(file), `${page.href} has no page`);
    }
    assert.equal(new Set(SEARCH_PAGES.map((p) => p.href)).size, SEARCH_PAGES.length, "each page once");
  });

  it("finds each main section by the words the owner uses", () => {
    const expected: [string, string][] = [
      ["Dashboard", "/dashboard"],
      ["Products", "/products"],
      ["Categories", "/products/categories"],
      ["Stock", "/inventory"],
      ["Purchasing", "/purchases"],
      ["Suppliers", "/suppliers"],
      ["Shops", "/shops"],
      ["Deliveries", "/deliveries"],
      ["Invoices", "/invoices"],
      ["Payments", "/payments"],
      ["Expenses", "/expenses"],
      ["Reports", "/reports"],
      ["Settings", "/settings"],
    ];
    for (const [words, href] of expected) {
      const hrefs = searchPages(words).map((p) => p.href);
      assert.ok(hrefs.includes(href), `"${words}" should offer ${href}; got ${hrefs.join(", ")}`);
    }
    assert.equal(searchPages("dash")[0].href, "/dashboard");
    assert.equal(searchPages("low stock")[0].href, "/inventory/low-stock");
    assert.deepEqual(searchPages("   "), []);
    assert.deepEqual(searchPages("zzzz-nothing"), []);
  });

  it("a title match comes before a match in another name", () => {
    // "Suppliers" is a page title; "owed to suppliers" is another name of Supplier balances.
    const hrefs = searchPages("suppliers").map((p) => p.href);
    assert.equal(hrefs[0], "/suppliers");
    assert.ok(hrefs.indexOf("/payments/payables") > 0);
  });

  it("cash words lead to the business balance (the cashbook page was removed)", () => {
    assert.equal(searchPages("cash")[0].href, "/payments/business-balance");
    assert.ok(!SEARCH_PAGES.some((p) => p.href.startsWith("/payments/cashbook")));
  });

  it("finds reports by name or category, from two characters, opening the report viewer", () => {
    const found = searchReports("profit");
    assert.ok(found.length > 0);
    assert.ok(found.every((r) => r.href.startsWith("/reports/view?report=")));
    assert.ok(found.some((r) => r.href === "/reports/view?report=profit-loss"));
    assert.deepEqual(searchReports("p"), []);
  });
});

describe("global search: recent searches and groups", () => {
  it("newest first, no repeats in any case, at most the limit", () => {
    let list: string[] = [];
    for (const q of ["rice", "INV-1", "Rice ", "sugar"]) list = addRecent(list, q);
    assert.deepEqual(list, ["sugar", "Rice", "INV-1"]);
    for (let i = 0; i < 10; i++) list = addRecent(list, `q${i}`);
    assert.equal(list.length, RECENT_LIMIT);
    assert.deepEqual(addRecent(["a"], "   "), ["a"]);
  });

  it("reads only a stored list of words", () => {
    assert.deepEqual(parseRecent(null), []);
    assert.deepEqual(parseRecent("not json"), []);
    assert.deepEqual(parseRecent('{"a":1}'), []);
    assert.deepEqual(parseRecent('["rice", 5, "", " sugar "]'), ["rice", "sugar"]);
  });

  it("groups come in display order and empty ones are dropped", () => {
    const item = { key: "k", title: "t", href: "/x" };
    const groups = orderGroups([
      { key: "reports", label: "Reports", items: [item] },
      { key: "shops", label: "Shops", items: [] },
      { key: "products", label: "Products", items: [item] },
      { key: "pages", label: "Pages", items: [item] },
    ]);
    assert.deepEqual(groups.map((g) => g.key), ["pages", "products", "reports"]);
    assert.equal(GROUP_ORDER[0], "pages");
    assert.equal(GROUP_ORDER.at(-1), "reports");
  });
});

describe("global search: typed % and _ are text, not wildcards", () => {
  it("escapes them (and the escape character) for LIKE", () => {
    assert.equal(escapeLike("50%"), "50\\%");
    assert.equal(escapeLike("A_B"), "A\\_B");
    assert.equal(escapeLike("C:\\x"), "C:\\\\x");
    assert.equal(escapeLike("INV-0001"), "INV-0001");
  });
});
