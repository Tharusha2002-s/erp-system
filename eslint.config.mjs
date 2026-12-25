import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Generated Prisma client:
    "lib/generated/**",
    // Android project: Gradle build output and web assets Capacitor copies in.
    "android/**/build/**",
    "android/app/src/main/assets/**",
    "mobile/www/**",
    // Local Playwright output (HTML report with its bundled trace viewer, failure artifacts).
    "playwright-report/**",
    "test-results/**",
  ]),
]);

export default eslintConfig;
