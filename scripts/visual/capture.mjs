import { PNG } from "pngjs";

export const VIEWPORTS = {
  desktop: { width: 1440, height: 1000 },
  tablet: { width: 768, height: 1024 },
  mobile: { width: 390, height: 844 },
};

export const STABLE_CAPTURE = {
  deviceScaleFactor: 1,
  colorScheme: "light",
  locale: "en-US",
  timezoneId: "UTC",
  reducedMotion: "reduce",
  animations: "disabled",
  caret: "hide",
  scale: "css",
};

const DISABLE_MOTION =
  "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}";

export function contextOptions(viewport) {
  return { viewport, ...pickContextOptions() };
}

export async function captureVisualPage({ browser, base, visualCase, side }) {
  const viewport = VIEWPORTS[visualCase.viewport];
  if (!viewport)
    throw new Error(`Unknown visual viewport: ${visualCase.viewport}`);

  const context = await browser.newContext(contextOptions(viewport));
  const page = await context.newPage();
  try {
    const response = await page.goto(toPageUrl(base, visualCase.route), {
      waitUntil: "networkidle",
      timeout: 120_000,
    });
    if (!response || !response.ok()) {
      const reason = `${side} response was ${response?.status() ?? "unavailable"}`;
      if (side === "source") {
        return {
          skipped: true,
          reason,
          capture: { ...STABLE_CAPTURE, fontsReady: false, viewport },
        };
      }
      throw new Error(reason);
    }
    await waitForSettledRender(page);
    await page.addStyleTag({ content: DISABLE_MOTION });
    await waitForSettledRender(page);

    const state = await applyVisualState(page, visualCase, side);
    if (!state.applied) {
      return {
        skipped: true,
        reason: state.reason,
        capture: { ...STABLE_CAPTURE, fontsReady: true, viewport },
      };
    }
    await waitForSettledRender(page);

    const png = await page.screenshot({
      fullPage: true,
      animations: "disabled",
      caret: "hide",
      scale: "css",
    });
    return {
      skipped: false,
      png,
      capture: { ...STABLE_CAPTURE, fontsReady: true, viewport },
    };
  } finally {
    await context.close();
  }
}

export function normalisePngBuffers(sourceBuffer, localBuffer) {
  const source = PNG.sync.read(sourceBuffer);
  const local = PNG.sync.read(localBuffer);
  if (source.width === local.width && source.height === local.height) {
    return {
      source: sourceBuffer,
      local: localBuffer,
      dimensionsDiffer: false,
    };
  }

  const width = Math.max(source.width, local.width);
  const height = Math.max(source.height, local.height);
  return {
    source: padPng(source, width, height),
    local: padPng(local, width, height),
    dimensionsDiffer: true,
  };
}

export function createOverlayPng(sourceBuffer, localBuffer) {
  const normalised = normalisePngBuffers(sourceBuffer, localBuffer);
  const source = PNG.sync.read(normalised.source);
  const local = PNG.sync.read(normalised.local);
  const overlay = new PNG({ width: source.width, height: source.height });
  for (let offset = 0; offset < overlay.data.length; offset += 4) {
    overlay.data[offset] = Math.round(
      (source.data[offset] + local.data[offset]) / 2,
    );
    overlay.data[offset + 1] = Math.round(
      (source.data[offset + 1] + local.data[offset + 1]) / 2,
    );
    overlay.data[offset + 2] = Math.round(
      (source.data[offset + 2] + local.data[offset + 2]) / 2,
    );
    overlay.data[offset + 3] = 255;
  }
  return PNG.sync.write(overlay);
}

async function applyVisualState(page, visualCase, side) {
  if (visualCase.state === "rest") return { applied: true };

  try {
    switch (visualCase.state) {
      case "menu-open":
        await clickFirstVisible(
          page,
          side === "source"
            ? ['[aria-label="menu"]', ".navbar2_menu-button", ".menu-button"]
            : ['button[aria-label="menu"]'],
          "menu control",
        );
        await waitForSemanticState(page, "menu-open", side);
        return { applied: true };
      case "cart-empty":
        await clickFirstVisible(
          page,
          side === "source"
            ? [
                ".w-commerce-commercecartopenlink",
                ".w-commerce-commercecartwrapper a",
              ]
            : ['button[aria-label^="Open "][aria-label*="cart"]'],
          "empty-cart control",
        );
        await waitForSemanticState(page, "cart-empty", side);
        return { applied: true };
      case "cart-product":
        await selectThenAddProduct(page, side);
        await waitForSemanticState(page, "cart-product", side);
        return { applied: true };
      case "filter-open":
        if (side === "source") {
          await clickFirstVisible(
            page,
            [".filter_select:has-text('CARAT')"],
            "source CARAT filter control",
          );
        } else {
          await clickFirstVisible(
            page,
            [
              'button[aria-label="SORT & FILTER"]',
              "button:has-text('SORT & FILTER')",
            ],
            "local filter control",
          );
          await waitForFirstVisible(
            page,
            ["button:has-text('CARAT')"],
            "local carat filter",
          );
          await clickFirstVisible(
            page,
            ["button:has-text('CARAT')"],
            "local carat filter",
          );
        }
        await waitForSemanticState(page, "filter-open", side);
        return { applied: true };
      case "gallery-next":
        await clickFirstVisible(
          page,
          side === "source"
            ? [".w-slider-arrow-right", ".slick-next"]
            : ['button[aria-label*="next" i]', 'button:has-text("Next")'],
          "gallery next control",
        );
        await waitForSemanticState(page, "gallery-next", side);
        return { applied: true };
      case "accordion-open":
        await clickFirstVisible(
          page,
          side === "source"
            ? [".product-info-wrapper:has-text('Size & fit')"]
            : [
                'button:has-text("Size & fit")',
                'button:has-text("SIZE & FIT")',
              ],
          "size and fit accordion",
        );
        await waitForSemanticState(page, "accordion-open", side);
        return { applied: true };
      case "invalid-form":
        await revealInvalidForm(page);
        await waitForSemanticState(page, "invalid-form", side);
        return { applied: true };
      default:
        return {
          applied: false,
          reason: `Unknown visual state: ${visualCase.state}`,
        };
    }
  } catch (error) {
    return {
      applied: false,
      reason: `${side} could not expose ${visualCase.state}: ${messageFor(error)}`,
    };
  }
}

async function selectThenAddProduct(page, side) {
  const select = await firstVisible(page, ["select:visible"]);
  if (!select) throw new Error("size selector was not visible");
  const values = await select
    .locator("option")
    .evaluateAll((options) =>
      options.map(
        (option) => option.getAttribute("value") ?? option.textContent?.trim(),
      ),
    );
  const value =
    values.find((option) => option === "52") ?? values.find(Boolean);
  if (!value) throw new Error("size selector had no option");
  await select.selectOption(value);
  await page.waitForFunction(
    (selected) =>
      [...document.querySelectorAll("select")].some(
        (element) => element.value === selected,
      ),
    value,
  );
  await clickFirstVisible(
    page,
    side === "source"
      ? [".w-commerce-commerceaddtocartbutton", 'input[type="submit"]']
      : ['button:has-text("Add to Cart")'],
    "add-to-cart control",
  );
}

async function revealInvalidForm(page) {
  const form = await firstVisible(page, ["form:visible"]);
  if (!form) throw new Error("visible form was not available");
  const controls = form.locator("input, textarea, select");
  if ((await controls.count()) === 0) throw new Error("form had no controls");
  await form.evaluate((element) => element.reportValidity());
}

async function waitForSemanticState(page, state, side) {
  await page.waitForFunction(
    ({ expectedState, captureSide }) => {
      if (document.body.dataset.visualState === expectedState) return true;
      const isVisible = (selector) => {
        const element = document.querySelector(selector);
        if (!element) return false;
        const style = getComputedStyle(element);
        return style.display !== "none" && style.visibility !== "hidden";
      };

      switch (expectedState) {
        case "menu-open":
          return (
            Boolean(
              document.querySelector(
                '[aria-label="menu"][aria-expanded="true"]',
              ),
            ) ||
            isVisible(
              captureSide === "source"
                ? ".navbar2_menu.w--open"
                : ".main-nav.open",
            )
          );
        case "cart-empty":
        case "cart-product":
          return isVisible(
            captureSide === "source"
              ? ".w-commerce-commercecartcontainerwrapper"
              : '[role="dialog"]',
          );
        case "gallery-next":
          return Boolean(
            document.querySelector(
              '.w-slider-dot.w-active, [data-gallery-active="next"]',
            ),
          );
        case "filter-open":
          if (captureSide === "source") {
            return [...document.querySelectorAll(".filter_select")].some(
              (element) =>
                element.textContent?.trim().toUpperCase() === "CARAT" &&
                element.getAttribute("aria-expanded") === "true",
            );
          }
          return isVisible('[aria-label="Minimum carat"]');
        case "accordion-open":
          return Boolean(
            document.querySelector(
              '[aria-expanded="true"], [data-accordion-open="true"]',
            ),
          );
        case "invalid-form":
          return Boolean(document.querySelector("form :invalid"));
        default:
          return false;
      }
    },
    { expectedState: state, captureSide: side },
    { timeout: 5_000 },
  );
}

async function waitForSettledRender(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
}

async function clickFirstVisible(page, selectors, label) {
  const target = await firstVisible(page, selectors);
  if (!target) throw new Error(`${label} was not visible`);
  await target.click();
}

async function waitForFirstVisible(page, selectors, label) {
  const target = page.locator(selectors.join(", ")).first();
  await target.waitFor({ state: "visible", timeout: 5_000 });
  if (!(await target.isVisible())) throw new Error(`${label} was not visible`);
}

async function firstVisible(page, selectors) {
  for (const selector of selectors) {
    const candidates = page.locator(selector);
    const count = await candidates.count();
    for (let index = 0; index < count; index += 1) {
      const candidate = candidates.nth(index);
      if (await candidate.isVisible()) return candidate;
    }
  }
  return null;
}

function padPng(input, width, height) {
  const output = new PNG({ width, height });
  for (let y = 0; y < input.height; y += 1) {
    const start = y * input.width * 4;
    input.data.copy(output.data, y * width * 4, start, start + input.width * 4);
  }
  return PNG.sync.write(output);
}

function pickContextOptions() {
  return {
    deviceScaleFactor: STABLE_CAPTURE.deviceScaleFactor,
    colorScheme: STABLE_CAPTURE.colorScheme,
    locale: STABLE_CAPTURE.locale,
    timezoneId: STABLE_CAPTURE.timezoneId,
    reducedMotion: STABLE_CAPTURE.reducedMotion,
  };
}

function toPageUrl(base, route) {
  return new URL(route, `${base.replace(/\/$/, "")}/`).toString();
}

function messageFor(error) {
  return error instanceof Error ? error.message : String(error);
}
