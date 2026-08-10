import { mkdir, writeFile } from "node:fs/promises";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { PNG } from "pngjs";
import { comparePngBuffers } from "../src/visual/diff";

const SOURCE_URL =
  process.env.SOURCE_URL ??
  "https://tree-of-life-diamonds-5b313b7b0a66bcc8a.webflow.io";
const LOCAL_URL = process.env.LOCAL_URL ?? "http://127.0.0.1:3000";

const viewports = {
  desktop: { width: 1440, height: 1000 },
  tablet: { width: 768, height: 1024 },
  mobile: { width: 390, height: 844 },
} as const;

test.setTimeout(180_000);

for (const viewport of ["desktop", "tablet", "mobile"] as const) {
  test(`${viewport} resting header matches the source`, async ({
    page,
  }, testInfo) => {
    await expectChromeRegion(page, testInfo, {
      id: `${viewport}-header-rest`,
      viewport,
      sourceSelector: ".navbar2_component",
      localSelector: '[data-visual="header"]',
    });
  });

  test(`${viewport} footer matches the source`, async ({ page }, testInfo) => {
    await expectChromeRegion(page, testInfo, {
      id: `${viewport}-footer-rest`,
      viewport,
      sourceSelector: ".footer_section",
      localSelector: '[data-visual="footer"]',
      prepareSource: async (sourcePage) => {
        await sourcePage.addStyleTag({
          content: ".navbar2_component{display:none!important}",
        });
      },
      prepareLocal: async (localPage) => {
        await localPage.addStyleTag({
          content: '[data-visual="header"]{display:none!important}',
        });
      },
    });
  });
}

test("desktop jewellery hover state matches the source", async ({
  page,
}, testInfo) => {
  await expectChromeRegion(page, testInfo, {
    id: "desktop-jewellery-hover",
    viewport: "desktop",
    clip: { x: 0, y: 0, width: 1440, height: 260 },
    prepareSource: async (sourcePage) => {
      await applyDarkCapturePlate(sourcePage, ".navbar2_component");
      await sourcePage.locator(".navbar2-link").hover();
      await expect(sourcePage.locator(".dropdown_list")).toBeVisible();
      await sourcePage.waitForTimeout(500);
    },
    prepareLocal: async (localPage) => {
      await applyDarkCapturePlate(localPage, '[data-visual="header"]');
      await localPage.locator(".nav-dropdown").hover();
      await expect(localPage.locator(".nav-dropdown-menu")).toBeVisible();
      await localPage.waitForTimeout(500);
    },
  });
});

for (const viewport of ["tablet", "mobile"] as const) {
  test(`${viewport} navigation matches the source open state`, async ({
    page,
  }, testInfo) => {
    await expectChromeRegion(page, testInfo, {
      id: `${viewport}-navigation-open`,
      viewport,
      clip: { x: 0, y: 0, ...viewports[viewport] },
      prepareSource: async (sourcePage) => {
        await sourcePage.locator(".navbar2_menu-button").click();
        await expect(sourcePage.locator(".navbar2_menu")).toBeVisible();
        await sourcePage.waitForTimeout(500);
      },
      prepareLocal: async (localPage) => {
        await localPage.waitForTimeout(100);
        await localPage.getByRole("button", { name: "menu" }).click();
        await expect(
          localPage.locator('[data-visual="mobile-menu"]'),
        ).toBeVisible();
        await localPage.waitForTimeout(500);
      },
    });
  });
}

for (const viewport of ["desktop", "tablet", "mobile"] as const) {
  test(`${viewport} empty cart matches the source`, async ({
    page,
  }, testInfo) => {
    await expectChromeRegion(page, testInfo, {
      id: `${viewport}-cart-empty`,
      viewport,
      clip: { x: 0, y: 0, ...viewports[viewport] },
      prepareSource: async (sourcePage) => {
        await sourcePage.locator(".w-commerce-commercecartopenlink").click();
        await expect(
          sourcePage.locator(".w-commerce-commercecartcontainerwrapper"),
        ).toBeVisible();
        await applyCartCapturePlate(
          sourcePage,
          ".w-commerce-commercecartcontainerwrapper",
        );
        await sourcePage.waitForTimeout(500);
      },
      prepareLocal: async (localPage) => {
        await localPage.waitForTimeout(100);
        await localPage
          .getByRole("button", { name: "Open empty cart" })
          .click();
        await expect(
          localPage.locator('[data-visual="cart-drawer"]'),
        ).toBeVisible();
        await applyCartCapturePlate(localPage, ".cart-backdrop");
        await localPage.waitForTimeout(500);
      },
    });
  });
}

test("light routes initialize the dark header presentation", async ({
  page,
}) => {
  await page.goto(new URL("/rings", `${LOCAL_URL}/`).toString(), {
    waitUntil: "networkidle",
  });
  const header = page.locator('[data-visual="header"]');
  await expect(header).toHaveClass(/scrolled/);
  await expect(header).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(header).toHaveCSS("color", "rgb(18, 23, 25)");
});

interface ChromeCase {
  id: string;
  viewport: keyof typeof viewports;
  sourceSelector?: string;
  localSelector?: string;
  clip?: { x: number; y: number; width: number; height: number };
  prepareSource?: (page: Page) => Promise<void>;
  prepareLocal?: (page: Page) => Promise<void>;
}

async function expectChromeRegion(
  page: Page,
  testInfo: TestInfo,
  visualCase: ChromeCase,
) {
  await page.setViewportSize(viewports[visualCase.viewport]);
  const source = await captureSide(
    page,
    SOURCE_URL,
    visualCase.sourceSelector,
    visualCase.clip,
    visualCase.prepareSource,
  );
  const local = await captureSide(
    page,
    LOCAL_URL,
    visualCase.localSelector,
    visualCase.clip,
    visualCase.prepareLocal,
  );
  const sourceImage = PNG.sync.read(source);
  const localImage = PNG.sync.read(local);

  const artifactDirectory = testInfo.outputPath(visualCase.id);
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
    `strict shared-chrome mismatch; artifacts: ${artifactDirectory}`,
  ).toBe(0);
}

async function captureSide(
  page: Page,
  baseUrl: string,
  selector: string | undefined,
  clip: ChromeCase["clip"],
  prepare: ChromeCase["prepareSource"],
) {
  const response = await page.goto(new URL("/", `${baseUrl}/`).toString(), {
    waitUntil: "networkidle",
    timeout: 120_000,
  });
  expect(response?.ok()).toBe(true);
  await settle(page);
  await page.addStyleTag({
    content:
      "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}",
  });
  await prepare?.(page);
  if (selector && visualCaseIsRestingHeader(selector)) {
    await applyDarkCapturePlate(page, selector);
  }
  await settle(page);

  if (selector) {
    return page.locator(selector).screenshot({
      animations: "disabled",
      caret: "hide",
      scale: "css",
    });
  }
  return page.screenshot({
    clip,
    animations: "disabled",
    caret: "hide",
    scale: "css",
  });
}

function visualCaseIsRestingHeader(selector: string | undefined) {
  return selector === ".navbar2_component" || selector?.includes("header");
}

async function applyDarkCapturePlate(page: Page, headerSelector: string) {
  await page.addStyleTag({
    content: `${headerSelector}{background:#121719!important}`,
  });
}

async function applyCartCapturePlate(page: Page, cartSelector: string) {
  await page.addStyleTag({
    content: `${cartSelector}{background:rgb(51 51 51)!important}`,
  });
}

async function settle(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
}
