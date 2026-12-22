import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { serveLibraries } from "./libraries";

const PAGES: { name: string; tab: string; sub?: string; shows: string }[] = [
  { name: "Ladninger", tab: "elbil-section", sub: "elbil-ladninger", shows: "#chargeTableBody tr" },
  { name: "Analyse", tab: "elbil-section", sub: "elbil-analyse", shows: "#elbil-section canvas" },
  { name: "Effektivitet", tab: "elbil-section", sub: "elbil-effektivitet", shows: "#elbil-section canvas" },
  { name: "Sammenligning", tab: "elbil-section", sub: "elbil-sammenligning", shows: "#elbil-section table tbody tr" },
  { name: "Jordvarme", tab: "jordvarme-section", shows: "#jordvarme-section canvas" },
  { name: "Forbrug", tab: "hus-section", sub: "hus-forbrug", shows: "#hus-section canvas" },
  { name: "Regning", tab: "hus-section", sub: "hus-regning", shows: "#regningTableWrapper tbody tr" },
  { name: "Årsrapport", tab: "aarsrapport-section", shows: "#aarsrapport-section table tbody tr" },
];

const errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await serveLibraries(page);
  // The weather comes from Open-Meteo, the only outside service the mocked app still asks.
  await page.route(/action=weather/, (route) => {
    const query = new URL(route.request().url()).searchParams;
    const time: string[] = [];
    for (let day = new Date(query.get("start")!); day <= new Date(query.get("end")!); day.setUTCDate(day.getUTCDate() + 1)) {
      time.push(day.toISOString().slice(0, 10));
    }
    return route.fulfill({ json: { daily: { time, temperature_2m_mean: time.map((_, i) => 2 + (i % 5)) } } });
  });
  await page.goto("/index.php");
  await expect(page.locator("#ev-dashboard-card .dash-fig")).toContainText("kr");
});

test.afterEach(() => {
  expect(errors, "errors in the browser console").toEqual([]);
});

async function open(page: Page, { tab, sub, shows }: (typeof PAGES)[number]) {
  await page.locator(`.header-tab-button[data-target="${tab}"]`).click();
  if (sub) await page.locator(`.sub-nav-btn[data-sub="${sub}"]`).click();
  await expect(page.locator(shows).filter({ visible: true }).first()).toBeVisible();
  await page.waitForLoadState("networkidle");
}

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

/** The page itself never scrolls sideways: wide tables scroll in their own box. */
async function expectFits(page: Page) {
  const tooWide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await expect.poll(tooWide).toBeLessThanOrEqual(0); // a chart follows its box a moment later
}

test("Oversigt, without and with details", async ({ page }) => {
  await page.waitForLoadState("networkidle");
  await expect(page.locator(".dash-toolbar")).toContainText("Elbil, jordvarme og hus");
  await expectAccessible(page);
  await page.getByRole("button", { name: "Vis detaljer" }).click();
  await expect(page.getByRole("button", { name: "Skjul detaljer" })).toBeVisible();
  await expectAccessible(page);
  await expectFits(page);
});

for (const target of PAGES) {
  test(`${target.name}: shows its data and passes axe`, async ({ page }) => {
    await open(page, target);
    await expectAccessible(page);
    await expectFits(page);
  });
}

test("every page fits a screen of 320 px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await expectFits(page);
  for (const target of PAGES) {
    await open(page, target);
    await expectFits(page);
  }
});

test("a table wider than its box is reached and scrolled with the keyboard, and one that fits is no stop", async ({ page }, info) => {
  await open(page, PAGES[0]);
  const summary = page.locator("#summaryText");
  if (info.project.name === "desktop") {
    await expect(summary).not.toHaveAttribute("tabindex");
    return;
  }
  await expect(summary).toHaveAttribute("role", "region");
  await expect(summary).toHaveAccessibleName(/, kan rulles til siden$/);
  await summary.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => summary.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
});
