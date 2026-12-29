import assert from "node:assert/strict";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { NAV_TREE, activeNav } from "../../lib/navigation";
import { parseSidebar } from "../../lib/sidebar";

/** Every static page route under app/(app), e.g. "/payments/receivables". */
function appRoutes(dir = join(process.cwd(), "app", "(app)"), prefix = ""): string[] {
  const routes: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (!statSync(full).isDirectory() || name.startsWith("[")) continue;
    const route = `${prefix}/${name}`;
    try {
      statSync(join(full, "page.tsx"));
      routes.push(route);
    } catch {
      // a folder without its own page
    }
    routes.push(...appRoutes(full, route));
  }
  return routes;
}

const links = NAV_TREE.flatMap((e) => (e.href ? [e.href] : (e.children ?? []).map((c) => c.href)));

describe("sidebar menu", () => {
  it("links only to pages that exist, each once", () => {
    const routes = new Set(appRoutes());
    for (const href of links) assert.ok(routes.has(href.split("?")[0]), `${href} is not an existing page`);
    assert.equal(new Set(links).size, links.length, "a page is listed twice");
    assert.equal(new Set(NAV_TREE.map((e) => e.label)).size, NAV_TREE.length);
  });

  it("every report link opens a report that exists", () => {
    for (const href of links.filter((h) => h.startsWith("/reports/view?report="))) {
      const kind = href.split("report=")[1];
      assert.ok(activeNav("/reports/view", kind).child === href, `${kind} doesn't light its own link`);
    }
  });

  it("lights the page's own link, the most specific one", () => {
    const cases: [string, string, string | null][] = [
      ["/dashboard", "dashboard", null],
      ["/products", "products", "/products"],
      ["/products/new", "products", "/products/new"],
      ["/products/0190a000-0000-7000-8000-000000000001", "products", "/products"],
      ["/purchases/new", "purchasing", "/purchases/new"],
      ["/purchases/0190a000-0000-7000-8000-000000000001/edit", "purchasing", "/purchases"],
      ["/grn/new", "purchasing", "/grn"],
      ["/suppliers/new", "purchasing", "/suppliers"],
      ["/payments/payables", "purchasing", "/payments/payables"],
      ["/payments/suppliers/0190a000-0000-7000-8000-000000000001", "purchasing", "/payments/payables"],
      ["/orders/new", "sales", "/orders/new"],
      ["/orders", "sales", "/orders"],
      ["/deliveries/0190a000-0000-7000-8000-000000000001/edit", "sales", "/deliveries"],
      ["/invoices", "sales", "/invoices"],
      ["/shops/0190a000-0000-7000-8000-000000000001/opening-balance", "shops", "/shops"],
      ["/payments/receivables", "shops", "/payments/receivables"],
      ["/payments/shops/0190a000-0000-7000-8000-000000000001", "shops", "/payments/receivables"],
      ["/payments", "payments", "/payments"],
      ["/payments/collect", "payments", "/payments/received"],
      ["/payments/pay-supplier", "payments", "/payments/supplier-payments"],
      ["/payments/adjustments/new", "payments", "/payments/adjustments"],
      ["/payments/business-balance", "payments", "/payments/business-balance"],
      ["/inventory", "inventory", "/inventory"],
      ["/inventory/adjustments/new", "inventory", "/inventory/adjustments"],
      ["/expenses/categories", "expenses", "/expenses/categories"],
      ["/settings", "settings", null],
    ];
    for (const [path, entry, child] of cases) assert.deepEqual(activeNav(path), { entry, child }, path);
  });

  it("an overview lights only on itself; a page without a link of its own still lights its group", () => {
    assert.deepEqual(activeNav("/inventory/reports"), { entry: "inventory", child: null });
    assert.deepEqual(activeNav("/inventory/products/0190a000-0000-7000-8000-000000000001"), { entry: "inventory", child: null });
    assert.deepEqual(activeNav("/reports"), { entry: "reports", child: "/reports" });
    assert.deepEqual(activeNav("/reports/view", "shop-statement"), { entry: "reports", child: null });
    assert.deepEqual(activeNav("/reports/view", null), { entry: "reports", child: null });
  });

  it("a report lights its category's link", () => {
    assert.equal(activeNav("/reports/view", "sales-by-shop").child, "/reports/view?report=sales-trend");
    assert.equal(activeNav("/reports/view", "grn-damaged").child, "/reports/view?report=purchases-trend");
    assert.equal(activeNav("/reports/view", "profit-by-batch").child, "/reports/view?report=profit-loss");
    assert.equal(activeNav("/reports/view", "batch-stock").child, "/reports/view?report=stock-current");
  });

  it("pages outside the menu light nothing", () => {
    assert.deepEqual(activeNav("/account"), { entry: null, child: null });
    assert.deepEqual(activeNav("/productsx"), { entry: null, child: null });
  });

  it("the collapsed setting defaults to expanded", () => {
    assert.equal(parseSidebar("collapsed"), "collapsed");
    assert.equal(parseSidebar(null), "expanded");
    assert.equal(parseSidebar("anything"), "expanded");
  });
});
