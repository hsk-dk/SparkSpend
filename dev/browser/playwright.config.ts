import { defineConfig, devices } from "@playwright/test";

// The pages in a real browser on synthetic data (serve.php). Run `npm ci` once in this folder, then `npm test`.
// CHROMIUM_PATH: a Chromium that is already installed.
const launchOptions = { executablePath: process.env.CHROMIUM_PATH };
const locale = { timezoneId: "Europe/Copenhagen", locale: "da-DK" };

export default defineConfig({
  testDir: ".",
  timeout: 30_000,
  workers: 1, // one PHP server and one database
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  // Reduced motion: axe measures the colours a view ends on, not a transition halfway.
  // No service worker: its requests would go past page.route in the tests.
  use: { serviceWorkers: "block", baseURL: "http://127.0.0.1:8099", trace: "off", contextOptions: { reducedMotion: "reduce" } },
  webServer: { command: "php serve.php 8099", port: 8099, reuseExistingServer: false, gracefulShutdown: { signal: "SIGTERM", timeout: 5000 } },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], ...locale, launchOptions } },
    { name: "mobile", use: { ...devices["Pixel 7"], ...locale, launchOptions } },
  ],
});
