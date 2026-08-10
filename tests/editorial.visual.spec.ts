import { mkdir, writeFile } from "node:fs/promises";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { PNG } from "pngjs";
import { comparePngBuffers } from "../src/visual/diff";

const SOURCE_URL =
  process.env.SOURCE_URL ??
  "https://tree-of-life-diamonds-5b313b7b0a66bcc8a.webflow.io";
const LOCAL_URL = process.env.LOCAL_URL ?? "http://127.0.0.1:3000";

const routes = [
  "/",
  "/4cs",
  "/about",
  "/bespoke",
  "/diamonds-do-good",
  "/unearthed-marvels",
  "/code-of-origine",
  "/real-rare-and-responsable",
  "/terms-and-conditions",
] as const;

const viewports = {
  desktop: { width: 1440, height: 1000 },
  tablet: { width: 768, height: 1024 },
  mobile: { width: 390, height: 844 },
} as const;

test.setTimeout(180_000);

for (const route of routes) {
  for (const viewport of ["desktop", "tablet", "mobile"] as const) {
    test(`${route} ${viewport} matches source presentation`, async ({
      page,
    }, testInfo) => {
      await expectVisualCase(page, testInfo, { route, viewport });
    });
  }
}

async function expectVisualCase(
  page: Page,
  testInfo: TestInfo,
  visualCase: {
    route: (typeof routes)[number];
    viewport: keyof typeof viewports;
  },
) {
  await page.setViewportSize(viewports[visualCase.viewport]);
  const source = await capture(page, SOURCE_URL, visualCase.route);
  const local = await capture(page, LOCAL_URL, visualCase.route);
  const sourceImage = PNG.sync.read(source);
  const localImage = PNG.sync.read(local);
  const artifactDirectory = testInfo.outputPath("strict-editorial");
  await mkdir(artifactDirectory, { recursive: true });
  await Promise.all([
    writeFile(`${artifactDirectory}/source.png`, source),
    writeFile(`${artifactDirectory}/local.png`, local),
  ]);

  expect(
    { width: localImage.width, height: localImage.height },
    `source is ${sourceImage.width}x${sourceImage.height}; artifacts: ${artifactDirectory}`,
  ).toEqual({ width: sourceImage.width, height: sourceImage.height });

  const comparison = comparePngBuffers(source, local, []);
  await writeFile(`${artifactDirectory}/diff.png`, comparison.diff);
  expect(
    comparison.mismatchPixels,
    `strict editorial mismatch; artifacts: ${artifactDirectory}`,
  ).toBe(0);
}

async function capture(page: Page, baseUrl: string, route: string) {
  const response = await page.goto(new URL(route, `${baseUrl}/`).toString(), {
    waitUntil: "networkidle",
    timeout: 120_000,
  });
  expect(response?.ok(), `${baseUrl}${route} should load`).toBe(true);
  await page.addStyleTag({
    content:
      "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}",
  });
  await settle(page);
  await activateLazyContent(page);
  await settle(page);
  return page.screenshot({
    fullPage: true,
    animations: "disabled",
    caret: "hide",
    scale: "css",
  });
}

async function activateLazyContent(page: Page) {
  const height = await page.evaluate(
    () => document.documentElement.scrollHeight,
  );
  for (let y = 0; y < height; y += Math.max(240, windowHeight(page))) {
    await page.evaluate((scrollTop) => window.scrollTo(0, scrollTop), y);
    await page.waitForTimeout(32);
  }
  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  await page.waitForTimeout(100);
  await page.evaluate(() => window.scrollTo(0, 0));
}

function windowHeight(page: Page) {
  return page.viewportSize()?.height ?? 844;
}

async function settle(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
}
