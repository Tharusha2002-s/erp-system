import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runInNewContext } from "node:vm";
import { THEME_KEY, THEME_SCRIPT, isDark, parseTheme } from "../../lib/theme";

/** Runs the <head> script against a fake page: returns whether <html> ends up dark. */
function runScript(stored: string | null, systemDark: boolean, storageThrows = false): boolean {
  const classes = new Set<string>();
  runInNewContext(THEME_SCRIPT, {
    localStorage: {
      getItem: (key: string) => {
        if (storageThrows) throw new Error("blocked");
        return key === THEME_KEY ? stored : null;
      },
    },
    matchMedia: (query: string) => ({ matches: query === "(prefers-color-scheme: dark)" && systemDark }),
    document: { documentElement: { classList: { toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)) } } },
  });
  return classes.has("dark");
}

describe("appearance (light / dark / system)", () => {
  it("defaults to light, the look the app always had", () => {
    assert.equal(parseTheme(null), "light");
    assert.equal(parseTheme("nonsense"), "light");
    assert.equal(parseTheme("dark"), "dark");
    assert.equal(parseTheme("system"), "system");
  });
  it("system follows the device; light and dark ignore it", () => {
    assert.equal(isDark("system", true), true);
    assert.equal(isDark("system", false), false);
    assert.equal(isDark("light", true), false);
    assert.equal(isDark("dark", false), true);
  });
  it("the pre-paint script applies the stored choice and never throws", () => {
    assert.equal(runScript("dark", false), true);
    assert.equal(runScript("light", true), false);
    assert.equal(runScript(null, true), false); // nothing chosen yet: light
    assert.equal(runScript("system", true), true);
    assert.equal(runScript("system", false), false);
    assert.equal(runScript("dark", false, true), false); // storage blocked: light, no error
  });
});
