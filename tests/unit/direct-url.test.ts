import assert from "node:assert/strict";
import { test } from "node:test";
import { directUrlFrom } from "../../lib/db/direct-url";

test("drops -pooler from a Neon host and keeps credentials and query", () => {
  assert.equal(
    directUrlFrom("postgresql://u:p@ep-cool-123456-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require"),
    "postgresql://u:p@ep-cool-123456.ap-southeast-1.aws.neon.tech/neondb?sslmode=require",
  );
});

test("leaves a URL without -pooler unchanged", () => {
  const url = "postgresql://ci:ci@127.0.0.1:5432/ci_placeholder";
  assert.equal(directUrlFrom(url), url);
});

test("passes undefined through", () => {
  assert.equal(directUrlFrom(undefined), undefined);
});
