import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { add, compare, lineTotal, multiply, parseFixed, rescale, sum, toPlainString } from "../../lib/fixed-decimal";

const q = (s: string) => parseFixed(s, 3)!;
const c = (s: string) => parseFixed(s, 4)!;
const m = (s: string) => parseFixed(s, 2)!;

describe("parseFixed", () => {
  it("parses integers and decimals at the requested scale", () => {
    assert.deepEqual(parseFixed("12", 3), { units: 12000n, scale: 3 });
    assert.deepEqual(parseFixed("0.125", 3), { units: 125n, scale: 3 });
    assert.deepEqual(parseFixed("7.", 2), { units: 700n, scale: 2 });
    assert.deepEqual(parseFixed("007.5", 2), { units: 750n, scale: 2 });
  });

  it("rejects negatives, exponents, extra decimals, junk and oversize values", () => {
    for (const bad of ["-1", "1e3", "1.2345", "", " ", "abc", "1,000", ".5", "1.2.3", "Infinity", "NaN"]) {
      assert.equal(parseFixed(bad, 3), null, bad);
    }
    assert.equal(parseFixed("1234567890123", 2, 12), null); // 13 integer digits
  });
});

describe("line totals (round half-up to 2 dp, like PostgreSQL round)", () => {
  it("case price split into units adds back up", () => {
    assert.equal(toPlainString(lineTotal(q("24"), c("208.3333"))), "5000.00"); // 4999.9992
    assert.equal(toPlainString(lineTotal(q("4"), c("208.3333"))), "833.33"); // 833.3332
  });

  it("rounds half up at the boundary", () => {
    assert.equal(toPlainString(lineTotal(q("1"), c("0.0050"))), "0.01");
    assert.equal(toPlainString(lineTotal(q("1"), c("0.0049"))), "0.00");
    assert.equal(toPlainString(lineTotal(q("2.5"), c("10.0010"))), "25.00"); // 25.0025 -> 25.00
    assert.equal(toPlainString(lineTotal(q("2.5"), c("10.0030"))), "25.01"); // 25.0075 -> 25.01
  });

  it("handles fractional quantities (kg / litre)", () => {
    assert.equal(toPlainString(lineTotal(q("1.250"), c("480.0000"))), "600.00");
    assert.equal(toPlainString(lineTotal(q("0.333"), c("3.0000"))), "1.00"); // 0.999
  });

  it("never loses precision on large values (no floats)", () => {
    assert.equal(toPlainString(lineTotal(q("99999999.999"), c("9999.9999"))), "999999989990.00");
    assert.equal(toPlainString(multiply(m("0.10"), m("0.20"), 2)), "0.02");
  });
});

describe("sums and comparisons", () => {
  it("adds across scales exactly", () => {
    assert.equal(toPlainString(add(m("0.10"), m("0.20"))), "0.30"); // float would give 0.30000000000000004
    assert.equal(toPlainString(sum([m("5000.00"), m("1500.00"), m("0.01")], 2)), "6500.01");
    assert.equal(toPlainString(rescale(q("1.5"), 2)), "1.50");
  });

  it("compares values at different scales", () => {
    assert.equal(compare(m("2000.00"), parseFixed("2000", 4)!), 0);
    assert.equal(compare(m("1999.99"), m("2000.00")), -1);
    assert.equal(compare(m("2000.01"), m("2000.00")), 1);
  });
});
