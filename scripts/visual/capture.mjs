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
        await waitForCartProduct(
          page,
          await selectThenAddProduct(page, side),
          side,
        );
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
        {
          const initialMarker = await activeGalleryMarker(page);
          await clickFirstVisible(
            page,
            side === "source"
              ? [".w-slider-arrow-right", ".slick-next"]
              : ['button[aria-label*="next" i]', 'button:has-text("Next")'],
            "gallery next control",
          );
          await waitForGalleryAdvance(page, initialMarker);
        }
        return { applied: true };
      case "accordion-open":
        await waitForScopedAccordion(
          page,
          await clickScopedAccordion(
            page,
            side === "source"
              ? [".product-info-wrapper:has-text('Size & fit')"]
              : [
                  'button:has-text("Size & fit")',
                  'button:has-text("SIZE & FIT")',
                ],
            "size and fit accordion",
          ),
        );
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
  const expectedProduct = await productIdentity(page);
  if (!expectedProduct) throw new Error("product identity was not visible");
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
  return expectedProduct;
}

async function productIdentity(page) {
  const identity = await firstVisible(page, ["[data-product-identity]", "h1"]);
  if (!identity) return null;
  const text = await identity.textContent();
  return text?.trim() || null;
}

async function waitForCartProduct(page, expectedProduct, side) {
  await page.waitForFunction(
    ({ expected, captureSide }) => {
      const productPresent =
        [...document.querySelectorAll("[data-cart-product]")].some(
          (element) => element.getAttribute("data-cart-product") === expected,
        ) ||
        [
          ...document.querySelectorAll(
            captureSide === "source"
              ? ".w-commerce-commercecartlist *"
              : ".cart-line *",
          ),
        ].some((element) => element.textContent?.trim() === expected);
      const hasPositiveCount = [
        ...document.querySelectorAll(
          "[data-cart-count], .w-commerce-commercecartopenlinkcount, .cart-line",
        ),
      ].some((element) => {
        const count = Number(
          element.getAttribute("data-cart-count") ??
            element.textContent?.trim(),
        );
        return Number.isFinite(count)
          ? count > 0
          : element.classList.contains("cart-line");
      });
      return productPresent && hasPositiveCount;
    },
    { expected: expectedProduct, captureSide: side },
    { timeout: 5_000 },
  );
}

async function activeGalleryMarker(page) {
  const marker = await page
    .locator(
      '.w-slider-dot.w-active, .slick-active, [data-gallery-active], [data-gallery-index][aria-current="true"]',
    )
    .evaluateAll((elements) =>
      elements
        .map(
          (element, index) =>
            element.getAttribute("data-gallery-index") ??
            element.getAttribute("data-gallery-active") ??
            element.getAttribute("data-slide-index") ??
            String(
              element.parentElement
                ? [...element.parentElement.children].indexOf(element)
                : index,
            ),
        )
        .at(0),
    );
  if (!marker) throw new Error("active gallery marker was not visible");
  return marker;
}

async function waitForGalleryAdvance(page, initialMarker) {
  await page.waitForFunction(
    ({ before }) => {
      const active = document.querySelector(
        '.w-slider-dot.w-active, .slick-active, [data-gallery-active], [data-gallery-index][aria-current="true"]',
      );
      if (!active) return false;
      const marker =
        active.getAttribute("data-gallery-index") ??
        active.getAttribute("data-gallery-active") ??
        active.getAttribute("data-slide-index") ??
        String(
          active.parentElement
            ? [...active.parentElement.children].indexOf(active)
            : 0,
        );
      return marker !== before;
    },
    { before: initialMarker },
    { timeout: 5_000 },
  );
}

async function waitForScopedAccordion(page, target) {
  await page.waitForFunction(
    ({ targetId, controlledId, contentId }) => {
      const element = document.querySelector(
        `[data-visual-harness-accordion="${targetId}"]`,
      );
      if (
        element &&
        element.getAttribute("aria-controls") === controlledId &&
        (element.getAttribute("aria-expanded") === "true" ||
          element.getAttribute("data-accordion-open") === "true")
      ) {
        return true;
      }
      const content = controlledId
        ? document.getElementById(controlledId)
        : document.querySelector(
            `[data-visual-harness-accordion-content="${contentId}"]`,
          );
      if (!content) return false;
      const style = getComputedStyle(content);
      return style.display !== "none" && style.visibility !== "hidden";
    },
    target,
    { timeout: 5_000 },
  );
}

async function clickScopedAccordion(page, selectors, label) {
  const target = await firstVisible(page, selectors);
  if (!target) throw new Error(`${label} was not visible`);

  const bindingId = `visual-accordion-${Date.now()}-${Math.random()}`;
  const binding = await target.evaluate((element, id) => {
    element.setAttribute("data-visual-harness-accordion", id);
    const controlledId = element.getAttribute("aria-controls");
    const scopedContent = controlledId
      ? document.getElementById(controlledId)
      : element.parentElement?.querySelector("[data-accordion-content]");
    const contentId = controlledId ? null : `${id}-content`;
    if (scopedContent && contentId) {
      scopedContent.setAttribute(
        "data-visual-harness-accordion-content",
        contentId,
      );
    }
    return { targetId: id, controlledId, contentId };
  }, bindingId);
  const handle = await target.elementHandle();
  if (!handle) throw new Error(`${label} was detached before click`);
  await handle.click();
  return binding;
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
          return isVisible(
            captureSide === "source"
              ? ".w-commerce-commercecartcontainerwrapper"
              : '[role="dialog"]',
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
  return target;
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
