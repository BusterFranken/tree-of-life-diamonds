import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const source = "https://tree-of-life-diamonds-5b313b7b0a66bcc8a.webflow.io";
const local = process.env.LOCAL_URL ?? "http://127.0.0.1:3000";
const output = path.resolve("comparison-artifacts/detailed");
await mkdir(output, { recursive: true });

const viewports = {
  desktop: { width: 1440, height: 1000 },
  tablet: { width: 768, height: 1024 },
  mobile: { width: 390, height: 844 },
};
const report = {
  generatedAt: new Date().toISOString(),
  bases: { source, local },
  viewports,
  scrollMatrix: [],
  header: [],
  interactions: {},
  unverified: [],
};

const browser = await chromium.launch({ headless: true });

const safe = async (scope, task) => {
  try {
    return await task();
  } catch (error) {
    return {
      scope,
      error: error instanceof Error ? error.message : String(error),
    };
  }
};

const headerSnapshot = (page, side) =>
  page.evaluate((which) => {
    const element = document.querySelector(
      which === "source" ? ".navbar2_component" : ".site-header",
    );
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return {
      scrollY: Math.round(scrollY * 100) / 100,
      rect: {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      },
      position: style.position,
      top: style.top,
      zIndex: style.zIndex,
      background: style.backgroundColor,
      transform: style.transform,
      opacity: style.opacity,
    };
  }, side);

// A dense range of wheel cadences covers slow trackpad movement through large,
// fast wheel bursts. Each profile is run from a fresh navigation so smooth-
// scroll internal state cannot bleed between measurements.
const wheelProfiles = [
  { name: "micro-slow", step: 15, count: 12, interval: 100 },
  { name: "micro-medium", step: 15, count: 12, interval: 33 },
  { name: "micro-fast", step: 15, count: 12, interval: 8 },
  { name: "slow", step: 45, count: 12, interval: 100 },
  { name: "steady", step: 45, count: 12, interval: 33 },
  { name: "trackpad-fast", step: 45, count: 12, interval: 8 },
  { name: "wheel-slow", step: 150, count: 6, interval: 100 },
  { name: "wheel-medium", step: 150, count: 6, interval: 33 },
  { name: "wheel-fast", step: 150, count: 6, interval: 8 },
  { name: "burst-300", step: 300, count: 3, interval: 16 },
  { name: "burst-600", step: 600, count: 2, interval: 16 },
  { name: "burst-1200", step: 1200, count: 1, interval: 0 },
];

for (const [side, base] of Object.entries({ source, local })) {
  for (const [viewportName, viewport] of Object.entries(viewports)) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    for (const profile of wheelProfiles) {
      await page.goto(base, { waitUntil: "networkidle", timeout: 90_000 });
      await page.mouse.move(viewport.width / 2, viewport.height / 2);
      const samples = [];
      for (let index = 0; index < profile.count; index += 1) {
        await page.mouse.wheel(0, profile.step);
        if (profile.interval) await page.waitForTimeout(profile.interval);
        samples.push(await headerSnapshot(page, side));
      }
      for (let frame = 0; frame < 12; frame += 1) {
        await page.waitForTimeout(16);
        samples.push(await headerSnapshot(page, side));
      }
      report.scrollMatrix.push({
        side,
        viewportName,
        profile,
        samples,
        finalScrollY: await page.evaluate(() => scrollY),
      });
    }

    await page.goto(base, { waitUntil: "networkidle", timeout: 90_000 });
    const headerStates = [];
    for (const y of [0, 1, 64, 250, 1000, 1800]) {
      await page.evaluate((next) => scrollTo(0, next), y);
      await page.waitForTimeout(100);
      headerStates.push(await headerSnapshot(page, side));
    }
    for (const y of [1000, 250, 0]) {
      await page.evaluate((next) => scrollTo(0, next), y);
      await page.waitForTimeout(100);
      headerStates.push(await headerSnapshot(page, side));
    }
    report.header.push({ side, viewportName, states: headerStates });
    await page.close();
    await context.close();
  }
}

for (const [side, base] of Object.entries({ source, local })) {
  report.interactions[side] = {};

  report.interactions[side].mobileMenu = await safe(
    `${side}:mobile-menu`,
    async () => {
      const page = await browser.newPage({ viewport: viewports.mobile });
      await page.goto(base, { waitUntil: "networkidle", timeout: 90_000 });
      const button = page.getByLabel("menu").first();
      await button.click();
      const frames = [];
      for (const delay of [0, 50, 100, 250, 500]) {
        if (delay) await page.waitForTimeout(delay - frames.at(-1).delay);
        const state = await page.evaluate((which) => {
          const nav = document.querySelector(
            which === "source" ? ".navbar2_menu" : ".main-nav",
          );
          if (!nav) return null;
          const rect = nav.getBoundingClientRect();
          const style = getComputedStyle(nav);
          return {
            rect: {
              x: rect.x,
              y: rect.y,
              width: rect.width,
              height: rect.height,
            },
            display: style.display,
            visibility: style.visibility,
            opacity: style.opacity,
            transform: style.transform,
            background: style.backgroundColor,
          };
        }, side);
        frames.push({ delay, state });
      }
      await page.screenshot({
        path: path.join(output, `${side}--mobile-menu.png`),
      });
      const links = await page.locator("nav a:visible").allTextContents();
      const jewellery =
        side === "source"
          ? page.getByText("JEWELLERY", { exact: true }).first()
          : page.getByRole("button", { name: /JEWELLERY/ }).first();
      await jewellery.click();
      await page.waitForTimeout(550);
      const submenuLinks = await page
        .locator("nav a:visible")
        .allTextContents();
      await page.keyboard.press("Escape");
      const closed = await button.getAttribute("aria-expanded");
      await page.close();
      return { frames, links, submenuLinks, closed };
    },
  );

  report.interactions[side].desktopNavigation = await safe(
    `${side}:desktop-navigation`,
    async () => {
      const page = await browser.newPage({ viewport: viewports.desktop });
      await page.goto(base, { waitUntil: "networkidle", timeout: 90_000 });
      const jewellery =
        side === "source"
          ? page.getByText("JEWELLERY", { exact: true }).first()
          : page.getByRole("button", { name: /JEWELLERY/ }).first();
      await jewellery.hover();
      await page.waitForTimeout(300);
      const visibleLinks = await page
        .locator("nav a:visible")
        .allTextContents();
      await page.keyboard.press("Tab");
      const focus = await page.evaluate(() => {
        const active = document.activeElement;
        if (!(active instanceof HTMLElement)) return null;
        const style = getComputedStyle(active);
        return {
          tag: active.tagName,
          text: active.textContent?.trim(),
          outline: style.outline,
          outlineOffset: style.outlineOffset,
        };
      });
      await page.screenshot({
        path: path.join(output, `${side}--desktop-nav-hover.png`),
      });
      await page.close();
      return { visibleLinks, focus };
    },
  );

  report.interactions[side].emptyCart = await safe(
    `${side}:empty-cart`,
    async () => {
      const page = await browser.newPage({ viewport: viewports.mobile });
      await page.goto(base, { waitUntil: "networkidle", timeout: 90_000 });
      const open = page.getByLabel(/Open empty cart/i).first();
      await open.click();
      const frames = [];
      for (const delay of [0, 50, 100, 200, 350, 500]) {
        if (delay) await page.waitForTimeout(delay - frames.at(-1).delay);
        frames.push({
          delay,
          state: await page.evaluate((which) => {
            const drawer = document.querySelector(
              which === "source"
                ? ".w-commerce-commercecartcontainerwrapper"
                : ".cart-drawer",
            );
            if (!drawer) return null;
            const rect = drawer.getBoundingClientRect();
            const style = getComputedStyle(drawer);
            return {
              rect: {
                x: rect.x,
                y: rect.y,
                width: rect.width,
                height: rect.height,
              },
              transform: style.transform,
              transition: style.transition,
              visibility: style.visibility,
            };
          }, side),
        });
      }
      await page.screenshot({
        path: path.join(output, `${side}--empty-cart.png`),
      });
      await page.keyboard.press("Escape");
      const escaped = await page
        .getByRole("dialog")
        .isHidden()
        .catch(() => true);
      await page.close();
      return { frames, escaped };
    },
  );

  report.interactions[side].ringProduct = await safe(
    `${side}:ring-product`,
    async () => {
      const page = await browser.newPage({ viewport: viewports.desktop });
      await page.goto(`${base}/product/solitair-glad-fijn`, {
        waitUntil: "networkidle",
        timeout: 90_000,
      });
      const accordion = page.getByText(/SIZE & FIT/i).first();
      await accordion.click();
      await page.waitForTimeout(400);
      const accordionText = await accordion.locator("xpath=..").innerText();
      const beforeImages = await page
        .locator("img:visible")
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("src")));
      const next = page
        .locator(
          side === "source"
            ? ".w-slider-arrow-right:visible"
            : ".gallery-arrow.next:visible",
        )
        .first();
      const sliderAvailable = Boolean(await next.count());
      if (sliderAvailable) {
        await next.click();
        await page.waitForTimeout(500);
      }
      const afterImages = await page
        .locator("img:visible")
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("src")));
      const select = page.locator("select:visible").first();
      await select.selectOption({ label: "52" });
      const add = page.getByText(/Add to Cart/i).first();
      await add.click();
      await page.waitForTimeout(500);
      await page.screenshot({
        path: path.join(output, `${side}--ring-cart.png`),
      });
      const drawerText = await page.getByRole("dialog").innerText();
      const quantity = page.locator('input[type="number"]:visible').last();
      if (await quantity.count()) {
        await quantity.fill("2");
        await quantity.press("Enter").catch(() => {});
        await page.waitForTimeout(400);
      }
      const remove = page.getByText(/remove/i).last();
      const removeAvailable = Boolean(await remove.count());
      if (removeAvailable) await remove.click();
      await page.close();
      return {
        accordionText,
        sliderAvailable,
        imageChanged:
          JSON.stringify(beforeImages) !== JSON.stringify(afterImages),
        drawerText,
        removeAvailable,
      };
    },
  );

  report.interactions[side].diamondFilters = await safe(
    `${side}:diamond-filters`,
    async () => {
      const desktop = await browser.newPage({ viewport: viewports.desktop });
      await desktop.goto(`${base}/diamonds`, {
        waitUntil: "networkidle",
        timeout: 90_000,
      });
      const before = await desktop
        .locator('a[href*="/product/"]:visible')
        .count();
      const filterControl =
        side === "source"
          ? desktop
              .locator(".filter_select:visible")
              .filter({ hasText: /Color/i })
              .first()
          : desktop.getByText("COLOR", { exact: true }).first();
      await filterControl.click();
      const checkbox = desktop
        .locator('input[type="checkbox"]:visible')
        .first();
      const checkboxAvailable = Boolean(await checkbox.count());
      if (checkboxAvailable) await checkbox.click();
      await desktop.waitForTimeout(700);
      const after = await desktop
        .locator('a[href*="/product/"]:visible')
        .count();
      await desktop.close();

      const mobile = await browser.newPage({ viewport: viewports.mobile });
      await mobile.goto(`${base}/diamonds`, {
        waitUntil: "networkidle",
        timeout: 90_000,
      });
      const mobileToggle = mobile.getByText(/SORT.*FILTER/i).first();
      const mobileToggleAvailable = Boolean(await mobileToggle.count());
      if (mobileToggleAvailable) await mobileToggle.click();
      await mobile.waitForTimeout(500);
      await mobile.screenshot({
        path: path.join(output, `${side}--mobile-filters.png`),
      });
      const mobileVisibleControls = await mobile
        .locator("button:visible, summary:visible, select:visible")
        .allTextContents();
      await mobile.close();
      return {
        before,
        after,
        checkboxAvailable,
        mobileToggleAvailable,
        mobileVisibleControls,
      };
    },
  );

  report.interactions[side].forms = await safe(`${side}:forms`, async () => {
    const page = await browser.newPage({ viewport: viewports.desktop });
    const writes = [];
    page.on("request", (request) => {
      if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method()))
        writes.push({ method: request.method(), url: request.url() });
    });
    await page.goto(`${base}/contact`, {
      waitUntil: "networkidle",
      timeout: 90_000,
    });
    const form = page.locator("form:visible").first();
    const submit = form.locator('[type="submit"], button').last();
    await submit.click();
    await page.waitForTimeout(250);
    const validAfterEmptySubmit = await form.evaluate((node) =>
      node.checkValidity(),
    );
    const invalidCount = await form.locator(":invalid").count();
    const focused = await page.evaluate(() => ({
      tag: document.activeElement?.tagName,
      name: document.activeElement?.getAttribute("name"),
    }));
    const transitions = await page
      .locator("button:visible, a:visible")
      .evaluateAll((nodes) =>
        nodes.slice(0, 20).map((node) => ({
          text: node.textContent?.trim(),
          transition: getComputedStyle(node).transition,
        })),
      );
    await page.close();
    return {
      validAfterEmptySubmit,
      invalidCount,
      focused,
      writes,
      transitions,
      validSourceSubmissionAttempted: false,
    };
  });
}

report.unverified.push(
  {
    behavior: "Real contact, quotation, newsletter, and checkout submission",
    reason:
      "The source forms and checkout can create external writes. Only native validation was exercised on the source; valid submissions were intentionally not sent.",
  },
  {
    behavior: "Real payment, inventory, and e-mail delivery",
    reason:
      "No client credentials or live adapters are configured, and the goal prohibits real payments/messages without explicit configuration.",
  },
  {
    behavior: "Touchscreen kinetic scrolling on physical iOS/Android hardware",
    reason:
      "Chromium emulated the required viewport widths, wheel cadences, keyboard, pointer, and DOM behavior; no physical touch device is connected.",
  },
);

await browser.close();
await writeFile(
  path.join(output, "detailed-interactions.json"),
  JSON.stringify(report, null, 2),
);
console.log(
  `Saved detailed interaction matrix (${report.scrollMatrix.length} scroll profiles) to ${output}`,
);
const requiredErrors = Object.values(report.interactions)
  .flatMap((group) => Object.values(group))
  .filter(
    (result) => result && typeof result === "object" && "error" in result,
  );
if (requiredErrors.length) {
  console.error(
    `Detailed audit failed ${requiredErrors.length} required probes.`,
  );
  process.exitCode = 1;
}
