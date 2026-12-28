import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deltaOf, deltaTone, previousDay, sameDaysLastMonth, sparkline } from "../../lib/dashboard/kpi";

describe("dashboard KPI comparison period", () => {
  it("compares this month so far with the same days of last month", () => {
    assert.deepEqual(sameDaysLastMonth("2026-12-28"), { from: "2026-11-01", to: "2026-11-28", label: "1–28 Nov" });
    assert.deepEqual(sameDaysLastMonth("2026-12-01"), { from: "2026-11-01", to: "2026-11-01", label: "1 Nov" });
  });
  it("crosses the year and clamps to a shorter month", () => {
    assert.deepEqual(sameDaysLastMonth("2027-01-15"), { from: "2026-12-01", to: "2026-12-15", label: "1–15 Dec" });
    assert.deepEqual(sameDaysLastMonth("2027-03-31"), { from: "2027-02-01", to: "2027-02-28", label: "1–28 Feb" });
    assert.deepEqual(sameDaysLastMonth("2028-03-31"), { from: "2028-02-01", to: "2028-02-29", label: "1–29 Feb" });
  });
});

describe("dashboard KPI change", () => {
  it("gives a percentage when last month had a positive figure", () => {
    assert.deepEqual(deltaOf("2200.00", "920.00"), { direction: "up", percent: "+139%", change: "1280.00" });
    assert.deepEqual(deltaOf("900.00", "1000.00"), { direction: "down", percent: "−10.0%", change: "-100.00" });
    assert.deepEqual(deltaOf("1012.50", "1000.00"), { direction: "up", percent: "+1.3%", change: "12.50" });
    assert.deepEqual(deltaOf("500.00", "500.00"), { direction: "flat", percent: "0%", change: "0.00" });
  });
  it("gives only the amount when last month was zero or a loss (a percentage of those means nothing)", () => {
    assert.deepEqual(deltaOf("2200.00", "0.00"), { direction: "up", percent: null, change: "2200.00" });
    assert.deepEqual(deltaOf("150.00", "-50.00"), { direction: "up", percent: null, change: "200.00" });
    assert.deepEqual(deltaOf("0", "0"), { direction: "flat", percent: null, change: "0.00" });
  });
  it("counts are whole numbers", () => {
    assert.deepEqual(deltaOf("3", "2", 0), { direction: "up", percent: "+50.0%", change: "1" });
    assert.deepEqual(deltaOf("1", "0", 0), { direction: "up", percent: null, change: "1" });
  });
  it("is exact to the cent (no floating-point drift)", () => {
    assert.equal(deltaOf("0.30", "0.10").change, "0.20");
    assert.equal(deltaOf("123456789.99", "0.01").change, "123456789.98");
  });
  it("colours by whether a rise is good news", () => {
    const up = deltaOf("2", "1", 0);
    const down = deltaOf("1", "2", 0);
    assert.equal(deltaTone(up, "up-good"), "good");
    assert.equal(deltaTone(down, "up-good"), "bad");
    assert.equal(deltaTone(up, "up-bad"), "bad"); // expenses rising
    assert.equal(deltaTone(down, "up-bad"), "good");
    assert.equal(deltaTone(up, "neutral"), "neutral"); // purchases, supplier payments
    assert.equal(deltaTone(deltaOf("1", "1", 0), "up-good"), "neutral");
  });
});

describe("dashboard KPI sparkline", () => {
  it("spans the box left to right; the highest month is near the top", () => {
    const g = sparkline([0, 50, 100])!;
    assert.equal(g.line, "M0 92 L50 50 L100 8");
    assert.deepEqual(g.last, { x: 100, y: 8 });
    assert.ok(g.area.endsWith("L100 100 L0 100 Z"));
  });
  it("draws an all-zero year along the bottom, and nothing for fewer than 2 points", () => {
    assert.equal(sparkline([0, 0, 0])!.line, "M0 92 L50 92 L100 92");
    assert.equal(sparkline([5]), null);
  });
});

describe("today vs yesterday (daily financial overview)", () => {
  it("yesterday is the previous calendar day, across month and year ends and leap days", () => {
    assert.equal(previousDay("2026-12-28"), "2026-12-27");
    assert.equal(previousDay("2026-12-01"), "2026-11-30");
    assert.equal(previousDay("2027-01-01"), "2026-12-31");
    assert.equal(previousDay("2028-03-01"), "2028-02-29");
    assert.equal(previousDay("2027-03-01"), "2027-02-28");
  });
  it("nothing yesterday: the change is the amount itself, never a percentage of zero", () => {
    assert.deepEqual(deltaOf("2200.00", "0.00"), { direction: "up", percent: null, change: "2200.00" });
    assert.equal(deltaOf("1500.00", "1000.00").percent, "+50.0%");
  });
});
