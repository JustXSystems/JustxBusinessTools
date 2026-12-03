import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Invariant: cancelling, expiring or withdrawing a licence never deletes or clears tool data. Licences only flip
 * a status / period; the records stay and come back when the tool is licensed again. Wiping data is a separate,
 * explicit action by the org owner and must never be wired into these modules.
 */
const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");
const LICENSING_FILES = [
  "lib/tool-licenses.ts",
  "lib/commerce.ts",
  "lib/subscription.ts",
  "lib/subscription-items.ts",
  "lib/meridian-saas-provision.ts",
  "lib/onprem-licenses.ts",
  "routes/subscription.ts",
  "jobs/renewal-notices.ts",
  "jobs/onprem-license-reminders.ts",
];

/** Bookkeeping rows only (the migration marker rollback); never tool data. */
const ALLOWED = [/DELETE FROM schema_migrations/i];

describe("licence changes never destroy tool data", () => {
  for (const file of LICENSING_FILES) {
    it(`${file} has no destructive SQL`, () => {
      const src = readFileSync(join(SRC, file), "utf8");
      const hits = (src.match(/(DELETE\s+FROM\s+\w+|TRUNCATE\s+(TABLE\s+)?\w+|DROP\s+TABLE\s+\w+)/gi) ?? []).filter(
        (h) => !ALLOWED.some((re) => re.test(h)),
      );
      expect(hits).toEqual([]);
    });
  }
});
