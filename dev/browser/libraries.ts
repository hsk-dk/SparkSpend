import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Page } from "@playwright/test";

const require = createRequire(import.meta.url);
const TYPES: Record<string, string> = { css: "text/css", js: "text/javascript" };

/**
 * The page loads Bootstrap, Chart.js and flatpickr from cdn.jsdelivr.net. The tests answer those requests with the same
 * versions from npm, so they need no network. The browser still checks the integrity hashes in index.php.
 */
export async function serveLibraries(page: Page) {
  await page.route("https://cdn.jsdelivr.net/npm/**", async (route) => {
    const [, name, version, file] = /\/npm\/([^@/]+)@([^/]+)\/(.+)$/.exec(route.request().url()) ?? [];
    const folder = join(dirname(require.resolve("@playwright/test/package.json")), "../..", name);
    const installed = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")).version;
    if (installed !== version) throw new Error(`index.php loads ${name}@${version}, but dev/browser has ${installed}`);
    await route.fulfill({
      body: readFileSync(join(folder, file)),
      contentType: TYPES[file.split(".").pop()!] ?? "application/octet-stream",
      headers: { "access-control-allow-origin": "*" },
    });
  });
}
