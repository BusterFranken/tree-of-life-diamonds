import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { Server } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";

const STORAGE_KEY = "tree-of-life-cart-v1";
const DIAMOND_SKU = "68ed7c41368aff93ec8f6178";
const RING_SKU = "68d294b96bc37441b79d9fee";
const DIAMOND_NAME = "1.06 Carat Round Diamond";
const RING_NAME = "Solitair glad / fijn";
const SUCCESS_CONFIRMATION =
  "Thank you for your request. One of our diamond experts will contact you personally shortly to discuss your selection and prepare your quotation.";
const SEEDED_CART = [
  { slug: "K75400046", quantity: 2 },
  { slug: "solitair-glad-fijn", quantity: 3, size: "50" },
];
const SELECTORS = {
  addForm: 'form[data-node-type="commerce-add-to-cart-form"]',
  addButton: '[data-node-type="commerce-add-to-cart-button"]',
  option: 'select[data-node-type="commerce-add-to-cart-option-select"]',
  opener: '#open-cart[data-node-type="commerce-cart-open-link"]',
  count: ".w-commerce-commercecartopenlinkcount.cart-quantity",
  layer: '[data-node-type="commerce-cart-container-wrapper"]',
  dialog: '[data-node-type="commerce-cart-container"]',
  close: '[data-node-type="commerce-cart-close-link"]',
  form: 'form[data-node-type="commerce-cart-form"]',
  list: ".cart-list.w-commerce-commercecartlist",
  empty: ".w-commerce-commercecartemptystate",
  checkout: '[data-node-type="cart-checkout-button"]',
};

let server: Server;
let origin: string;
let delegateServer: Server;
let delegateOrigin: string;
let deliveryMode: "success" | "failure" | "delayed-success" = "success";
let deliveries: unknown[] = [];

test.beforeAll(async () => {
  const moduleUrl = pathToFileURL(
    path.resolve("scripts/mirror/serve.mjs"),
  ).href;
  const { createMirrorServer } = (await import(moduleUrl)) as {
    createMirrorServer: (options: {
      root: string;
      quotationHandler: (request: unknown, response: unknown) => Promise<void>;
    }) => Promise<Server>;
  };
  const [{ createQuotationHandler }, catalog] = await Promise.all([
    import(
      pathToFileURL(path.resolve("scripts/mirror/quotation.mjs")).href
    ) as Promise<{
      createQuotationHandler: (options: {
        catalog: unknown;
        sendEmail: (delivery: unknown) => Promise<{ id: string }>;
        rateLimiter: () => boolean;
        now: () => number;
        createRequestId: () => string;
      }) => (request: unknown, response: unknown) => Promise<void>;
    }>,
    import("node:fs/promises").then(async ({ readFile }) =>
      JSON.parse(
        await readFile("mirror/site/local-commerce/catalog.json", "utf8"),
      ),
    ),
  ]);
  const quotationHandler = createQuotationHandler({
    catalog,
    sendEmail: async (delivery) => {
      deliveries.push(delivery);
      if (deliveryMode === "delayed-success") {
        await new Promise((resolve) => setTimeout(resolve, 75));
      }
      if (deliveryMode === "failure") {
        throw new Error("Deterministic delivery failure");
      }
      return { id: "deterministic-delivery-id" };
    },
    rateLimiter: () => true,
    now: () => Date.UTC(2026, 7, 12, 10, 0, 0),
    createRequestId: () => "deterministic-request-id",
  });
  server = await createMirrorServer({
    root: path.resolve("mirror/site"),
    quotationHandler,
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Mirror fixture server did not expose a TCP port");
  }
  origin = `http://127.0.0.1:${address.port}`;

  delegateServer = (await import("node:http")).createServer(
    async (request, response) => {
      const body = await new Promise<string>((resolve) => {
        const chunks: Buffer[] = [];
        request.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        request.on("end", () =>
          resolve(Buffer.concat(chunks).toString("utf8")),
        );
      });
      response.setHeader("access-control-allow-origin", "*");
      response.setHeader("access-control-allow-headers", "x-test-request");
      response.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
      if (request.method === "OPTIONS") {
        response.statusCode = 204;
        response.end();
        return;
      }
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          body,
          method: request.method,
          testHeader: request.headers["x-test-request"] ?? null,
          url: request.url,
        }),
      );
    },
  );
  await new Promise<void>((resolve, reject) => {
    delegateServer.once("error", reject);
    delegateServer.listen(0, "127.0.0.1", () => {
      delegateServer.off("error", reject);
      resolve();
    });
  });
  const delegateAddress = delegateServer.address();
  if (!delegateAddress || typeof delegateAddress === "string") {
    throw new Error("Delegate fixture server did not expose a TCP port");
  }
  delegateOrigin = `http://127.0.0.1:${delegateAddress.port}`;
});

test.afterAll(async () => {
  await Promise.all(
    [server, delegateServer].map(
      (fixtureServer) =>
        new Promise<void>((resolve, reject) => {
          fixtureServer.close((error) => (error ? reject(error) : resolve()));
        }),
    ),
  );
});

test.beforeEach(async ({ context, page }) => {
  deliveryMode = "success";
  deliveries = [];
  await abortExternalRequests(context);
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page.evaluate((storageKey) => {
    localStorage.removeItem(storageKey);
  }, STORAGE_KEY);
});

async function abortExternalRequests(context: BrowserContext) {
  await context.route("**/*", async (route) => {
    if (
      [origin, delegateOrigin].includes(new URL(route.request().url()).origin)
    ) {
      await route.continue();
    } else {
      await route.abort();
    }
  });
}

async function goto(page: Page, pathname: string) {
  await page.goto(`${origin}${pathname}`, { waitUntil: "domcontentloaded" });
  await page.evaluate(async () => {
    await window.TreeOfLifeLocalCommerce.ready;
  });
}

function trustedForm(page: Page, sku: string) {
  return page.locator(
    `${SELECTORS.addForm}[data-commerce-sku-id="${sku}"]:visible`,
  );
}

async function addDiamond(page: Page) {
  await goto(page, "/product/K75400046");
  await trustedForm(page, DIAMOND_SKU).locator(SELECTORS.addButton).click();
}

async function addRing(page: Page, size: string) {
  await goto(page, "/product/solitair-glad-fijn");
  const form = trustedForm(page, RING_SKU);
  await form.locator(SELECTORS.option).selectOption({ label: size });
  await form.locator(SELECTORS.addButton).click();
}

async function seedCart(page: Page) {
  await page.evaluate(
    ({ storageKey, lines }) => {
      localStorage.setItem(storageKey, JSON.stringify(lines));
    },
    { storageKey: STORAGE_KEY, lines: SEEDED_CART },
  );
}

async function gotoPopulatedQuotation(page: Page) {
  await seedCart(page);
  await goto(page, "/request-for-quotation");
}

async function fillQuotationForm(page: Page) {
  await page.locator("#First-Name").fill("Ada");
  await page.locator("#Email").fill("ada@example.com");
  await page.locator("#Phone-number").fill("+31 6 12345678");
  await page.locator("#Place-of-Residence").fill("Amsterdam");
  await page.locator("#Message").fill("Please call in the afternoon.");
}

function quotationState(page: Page, selector: ".w-form-done" | ".w-form-fail") {
  return page
    .locator(".w-form", { has: page.locator("#quotation-form") })
    .locator(`:scope > ${selector}`);
}

function cartLine(page: Page, name: string) {
  return page.locator(SELECTORS.list).locator(".cart-item", { hasText: name });
}

test("trusted diamond adds without an alert and opens the captured cart dialog", async ({
  page,
}) => {
  // Missing early interception lets Webflow alert or submit its commerce form instead of opening the source drawer locally.
  const alerts: string[] = [];
  page.on("dialog", async (dialog) => {
    alerts.push(dialog.message());
    await dialog.dismiss();
  });

  await addDiamond(page);

  await expect(page.locator(SELECTORS.dialog)).toBeVisible();
  await expect(cartLine(page, DIAMOND_NAME)).toContainText("€ 8.415,00");
  expect(alerts).toEqual([]);
});

test("ring shows its captured add error until a canonical visible size is selected", async ({
  page,
}) => {
  // Trusting an empty or option value hash would admit an incomplete ring line instead of validating its visible canonical size.
  await goto(page, "/product/solitair-glad-fijn");
  const form = trustedForm(page, RING_SKU);
  const error = form
    .locator("xpath=following-sibling::*")
    .locator('[data-node-type="commerce-add-to-cart-error"]')
    .first();
  await form.locator(SELECTORS.addButton).click();
  await expect(error).toBeVisible();
  await expect(page.locator(SELECTORS.dialog)).toBeHidden();

  await form.locator(SELECTORS.option).selectOption({ label: "50" });
  await form.locator(SELECTORS.addButton).click();
  await expect(cartLine(page, RING_NAME)).toContainText("Size: 50");
  await expect(cartLine(page, RING_NAME)).toContainText("€ 775,00");
});

test("diamond ring chooser keeps ordinary vertical scrolling and navigates every desktop card", async ({
  page,
}) => {
  // Hijacking vertical wheel input strands below-fold size controls, while overflow-only navigation strands seven fixed-width cards.
  await page.setViewportSize({ width: 1280, height: 720 });
  await goto(page, "/product/K74400046");
  await page.locator("#add-storage").click();

  const chooser = page.locator(".popup-wrapper");
  const scroller = chooser.locator(".slider-wrapper");
  const previous = chooser.locator("button.slider-button-left");
  const next = chooser.locator("button.slider-button-right");
  await expect(chooser).toBeVisible();
  await expect(chooser.locator(".swiper-slide.is-slider-main")).toHaveCount(10);

  await expect(previous).toBeVisible();
  await expect(next).toBeVisible();
  await expect(previous).toBeDisabled();
  await expect(next).toBeEnabled();

  await scroller.hover();
  await page.mouse.wheel(0, 600);
  await expect
    .poll(() => chooser.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
  expect(await scroller.evaluate((element) => element.scrollLeft)).toBe(0);

  for (
    let index = 0;
    index < 10 && !(await previous.isDisabled());
    index += 1
  ) {
    await previous.click();
  }
  await expect(previous).toBeDisabled();

  for (let index = 0; index < 10 && !(await next.isDisabled()); index += 1) {
    await next.click();
  }
  await expect(next).toBeDisabled();
  await expect(previous).toBeEnabled();
  const lastRing = chooser.locator(".swiper-slide.is-slider-main").last();
  await expect(lastRing).toBeInViewport();
  await expect(lastRing.locator(SELECTORS.option)).toBeVisible();
  await expect(lastRing.locator(SELECTORS.addButton)).toBeVisible();
});

test("diamond ring chooser normalizes mobile cards and reaches the last ring in nine steps", async ({
  page,
}) => {
  // Captured slider transforms can make each mobile card thousands of pixels wide, turning next into hundreds of clicks.
  await page.setViewportSize({ width: 390, height: 844 });
  await goto(page, "/product/K74400046");
  await page.locator("#add-storage").click();

  const chooser = page.locator(".popup-wrapper");
  const cards = chooser.locator(".swiper-slide.is-slider-main");
  const next = chooser.locator("button.slider-button-right");
  await expect(cards).toHaveCount(10);
  await expect(cards.first()).toBeInViewport();

  const firstWidth = await cards
    .first()
    .evaluate((element) => Math.round(element.getBoundingClientRect().width));
  expect(firstWidth).toBeGreaterThan(250);
  expect(firstWidth).toBeLessThanOrEqual(390);

  for (let index = 0; index < 9; index += 1) await next.click();
  await expect(next).toBeDisabled();
  await expect(cards.last()).toBeInViewport();
});

test("diamond ring chooser is a keyboard-contained modal and restores its trigger", async ({
  page,
}) => {
  await goto(page, "/product/K80510047");
  const trigger = page.locator("#add-storage");
  await trigger.click();

  const chooser = page.locator(".popup-wrapper");
  const close = chooser.locator(".popup-close");
  await expect(chooser).toHaveAttribute("role", "dialog");
  await expect(chooser).toHaveAttribute("aria-modal", "true");
  await expect(close).toHaveAttribute("aria-label", "Close ring chooser");
  await expect(close).toBeFocused();

  await page.keyboard.press("Space");
  await expect(chooser).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(close).toBeFocused();

  await page.locator("body").evaluate((body) => {
    const outside = body.querySelector("header a, nav a");
    if (outside instanceof HTMLElement) outside.focus();
  });
  await page.keyboard.press("Tab");
  await expect
    .poll(() =>
      chooser.evaluate((element) => element.contains(document.activeElement)),
    )
    .toBe(true);

  await page.keyboard.press("Escape");
  await expect(chooser).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("ring chooser can reopen immediately without a stale captured close hiding it", async ({
  page,
}) => {
  await goto(page, "/product/K80510047");
  const trigger = page.locator("#add-storage");
  const chooser = page.locator(".popup-wrapper");
  await trigger.click();
  await chooser.locator(".popup-close").click();
  await trigger.click();

  await page.waitForTimeout(650);
  await expect(chooser).toBeVisible();
  await expect(chooser).toHaveAttribute("aria-hidden", "false");
  await expect(chooser.locator(".popup-close")).toBeFocused();
});

test("opening before catalogue readiness still activates the ring chooser after readiness", async ({
  page,
}) => {
  let releaseCatalog: (() => void) | undefined;
  const catalogRequested = new Promise<void>((resolve) => {
    releaseCatalog = resolve;
  });
  await page.route("**/local-commerce/catalog.json", async (route) => {
    await catalogRequested;
    await route.continue();
  });

  await page.goto(`${origin}/product/K80510047`, {
    waitUntil: "domcontentloaded",
  });
  const trigger = page.locator("#add-storage");
  const chooser = page.locator(".popup-wrapper");
  await trigger.click();
  releaseCatalog?.();
  await page.evaluate(() => window.TreeOfLifeLocalCommerce.ready);

  await expect(chooser).toBeVisible();
  await expect(chooser).toHaveAttribute("aria-hidden", "false");
  await expect(chooser.locator(".popup-close")).toBeFocused();
});

test("closing before catalogue readiness cancels the queued ring chooser activation", async ({
  page,
}) => {
  let releaseCatalog: (() => void) | undefined;
  const catalogRequested = new Promise<void>((resolve) => {
    releaseCatalog = resolve;
  });
  await page.route("**/local-commerce/catalog.json", async (route) => {
    await catalogRequested;
    await route.continue();
  });

  await page.goto(`${origin}/product/K80510047`, {
    waitUntil: "domcontentloaded",
  });
  const chooser = page.locator(".popup-wrapper");
  await page.locator("#add-storage").click();
  await chooser.locator(".popup-close").click();
  releaseCatalog?.();
  await page.evaluate(() => window.TreeOfLifeLocalCommerce.ready);
  await page.waitForTimeout(50);

  await expect(chooser).toBeHidden();
  await expect(chooser).toHaveAttribute("aria-hidden", "true");
});

test("adding before catalogue readiness cancels the queued chooser and reveals only the cart", async ({
  page,
}) => {
  let releaseCatalog: (() => void) | undefined;
  const catalogRequested = new Promise<void>((resolve) => {
    releaseCatalog = resolve;
  });
  await page.route("**/local-commerce/catalog.json", async (route) => {
    await catalogRequested;
    await route.continue();
  });

  await page.goto(`${origin}/product/K80510047`, {
    waitUntil: "domcontentloaded",
  });
  const chooser = page.locator(".popup-wrapper");
  await page.locator("#add-storage").click();
  const ringForm = chooser.locator(
    `${SELECTORS.addForm}[data-commerce-sku-id="${RING_SKU}"]`,
  );
  await ringForm.locator(SELECTORS.option).selectOption({ label: "50" });
  await ringForm.evaluate((form) => {
    (form as HTMLFormElement).requestSubmit();
  });
  releaseCatalog?.();
  await page.evaluate(() => window.TreeOfLifeLocalCommerce.ready);
  await page.waitForTimeout(50);

  await expect(chooser).toBeHidden();
  await expect(chooser).toHaveAttribute("aria-hidden", "true");
  await expect(page.locator(SELECTORS.dialog)).toBeVisible();
  await expect(cartLine(page, RING_NAME)).toContainText("Size: 50");
});

test("adding a first-visible sized ring keeps the chooser closed after the captured delay", async ({
  page,
}) => {
  // A delayed captured popup activation must not reopen above the cart after a customer adds a ring from one of the initially reachable cards.
  await page.setViewportSize({ width: 1920, height: 1200 });
  await goto(page, "/product/K74400046");
  await page.locator("#add-diamond").click();
  await expect(page.locator(SELECTORS.dialog)).toBeVisible();
  await page.locator(SELECTORS.close).click();

  await page.locator("#add-storage").click();
  const chooser = page.locator(".popup-wrapper");
  await expect(chooser).toBeVisible();
  const ringForm = chooser.locator(
    `${SELECTORS.addForm}[data-commerce-sku-id="68d29911681586d56fe76cf5"]`,
  );
  await expect(ringForm).toBeInViewport();
  await ringForm.locator(SELECTORS.option).selectOption({ label: "50" });
  await ringForm.locator(SELECTORS.addButton).click();

  await expect(chooser).toBeHidden();
  await expect(page.locator(SELECTORS.dialog)).toBeVisible();
  await expect(page.locator(SELECTORS.count)).toHaveText("2");
  await expect(cartLine(page, "1.03 Carat Round Diamond")).toBeVisible();
  await expect(
    cartLine(page, "Soltair met halo 2 x 8 pl. 16 st. 1,12 ct."),
  ).toContainText("Size: 50");

  await page.waitForTimeout(750);
  await expect(chooser).toBeHidden();
  await expect(page.locator(SELECTORS.dialog)).toBeVisible();
  await expect(page.locator(SELECTORS.count)).toHaveText("2");
  await expect(
    cartLine(page, "Soltair met halo 2 x 8 pl. 16 st. 1,12 ct."),
  ).toContainText("Size: 50");
});

test("same slug and size combines while different ring sizes remain separate", async ({
  page,
}) => {
  // Keying only by slug merges distinct ring variants, while never combining creates duplicate identical lines.
  await addRing(page, "50");
  await page.locator(SELECTORS.close).click();
  const form = trustedForm(page, RING_SKU);
  await form.locator(SELECTORS.addButton).click();
  await page.locator(SELECTORS.close).click();
  await form.locator(SELECTORS.option).selectOption({ label: "51" });
  await form.locator(SELECTORS.addButton).click();

  await expect(cartLine(page, RING_NAME)).toHaveCount(2);
  await expect(page.locator(SELECTORS.count)).toHaveText("3");
  await expect(
    cartLine(page, RING_NAME)
      .filter({ hasText: "Size: 50" })
      .locator('input[name="quantity"]'),
  ).toHaveValue("2");
  await expect(
    cartLine(page, RING_NAME)
      .filter({ hasText: "Size: 51" })
      .locator('input[name="quantity"]'),
  ).toHaveValue("1");
});

test("quantity edits clamp to 1–20 and an empty edit restores without deleting", async ({
  page,
}) => {
  // Raw input must not create zero/oversized quantities or delete a line during a transient empty edit.
  await addDiamond(page);
  const line = cartLine(page, DIAMOND_NAME);
  const quantity = line.locator('input[name="quantity"]');
  await quantity.fill("99");
  await quantity.blur();
  await expect(quantity).toHaveValue("20");
  await expect(page.locator(SELECTORS.count)).toHaveText("20");
  await expect(page.locator(".w-commerce-commercecartordervalue")).toHaveText(
    "€ 168.300,00",
  );
  await quantity.fill("0");
  await quantity.blur();
  await expect(quantity).toHaveValue("1");
  await quantity.fill("");
  await expect(line).toBeVisible();
  await quantity.blur();
  await expect(quantity).toHaveValue("1");
  await expect(line).toContainText("€ 8.415,00");
});

test("clearing a quantity of five restores the stored canonical quantity on blur", async ({
  page,
}) => {
  // Treating a transient empty field as one silently changes an existing customer quantity.
  await addDiamond(page);
  const line = cartLine(page, DIAMOND_NAME);
  const quantity = line.locator('input[name="quantity"]');
  await quantity.fill("5");
  await quantity.blur();
  await expect
    .poll(() => page.evaluate(() => window.TreeOfLifeLocalCommerce.readCart()))
    .toEqual([{ slug: "K75400046", quantity: 5 }]);

  await quantity.fill("");
  await expect
    .poll(() => page.evaluate(() => window.TreeOfLifeLocalCommerce.readCart()))
    .toEqual([{ slug: "K75400046", quantity: 5 }]);
  await quantity.blur();

  await expect(quantity).toHaveValue("5");
  await expect(page.locator(SELECTORS.count)).toHaveText("5");
  await expect(page.locator(".w-commerce-commercecartordervalue")).toHaveText(
    "€ 42.075,00",
  );
  await expect
    .poll(() => page.evaluate(() => window.TreeOfLifeLocalCommerce.readCart()))
    .toEqual([{ slug: "K75400046", quantity: 5 }]);
});

test("remove updates subtotal and count then reveals the captured empty state", async ({
  page,
}) => {
  // Removing the final line must not leave stale totals, badge quantity, or populated-state visibility behind.
  await addDiamond(page);
  await expect(page.locator(".w-commerce-commercecartordervalue")).toHaveText(
    "€ 8.415,00",
  );
  const remove = cartLine(page, DIAMOND_NAME).locator(
    '[data-wf-cart-action="remove-item"]',
  );
  await expect(remove).toHaveAttribute("data-local-cart-key", "K75400046::");
  await remove.click();
  await expect
    .poll(() =>
      page.evaluate(
        (storageKey) => localStorage.getItem(storageKey),
        STORAGE_KEY,
      ),
    )
    .toBe("[]");
  await expect(page.locator(SELECTORS.count)).toHaveText("0");
  await expect(page.locator(SELECTORS.form)).toBeHidden();
  await expect(page.locator(SELECTORS.empty)).toBeVisible();
  await expect(page.locator(SELECTORS.empty)).toContainText("No items found.");
});

test("cart persists through reload and a new page in the same browser context", async ({
  context,
  page,
}) => {
  // A document-only cart disappears on reload or fails to initialize consistently in another tab.
  await addDiamond(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.evaluate(async () => window.TreeOfLifeLocalCommerce.ready);
  await expect(page.locator(SELECTORS.count)).toHaveText("1");

  const otherPage = await context.newPage();
  await goto(otherPage, "/rings");
  await expect(otherPage.locator(SELECTORS.count)).toHaveText("1");
  await otherPage.locator(SELECTORS.opener).click();
  await expect(cartLine(otherPage, DIAMOND_NAME)).toBeVisible();
});

test("corrupt and forged storage is normalized to canonical catalogue fields", async ({
  page,
}) => {
  // Browser storage must never supply display names, prices, impossible sizes, or malformed cart state.
  await goto(page, "/");
  await page.evaluate((storageKey) => {
    localStorage.setItem(
      storageKey,
      JSON.stringify([
        {
          slug: "K75400046",
          quantity: 2,
          name: "Forged",
          priceCents: 1,
          imagePath: "https://attacker.invalid/image.png",
        },
        { slug: "solitair-glad-fijn", quantity: 1, size: "999" },
        { slug: "missing-product", quantity: 20 },
      ]),
    );
  }, STORAGE_KEY);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.evaluate(async () => window.TreeOfLifeLocalCommerce.ready);
  await page.locator(SELECTORS.opener).click();

  await expect(cartLine(page, DIAMOND_NAME)).toContainText("€ 8.415,00");
  await expect(page.locator(SELECTORS.list)).not.toContainText("Forged");
  await expect(page.locator(SELECTORS.list)).not.toContainText(RING_NAME);
  await expect(page.locator(".w-commerce-commercecartordervalue")).toHaveText(
    "€ 16.830,00",
  );
  await expect
    .poll(() =>
      page.evaluate(
        (storageKey) => localStorage.getItem(storageKey),
        STORAGE_KEY,
      ),
    )
    .toBe(JSON.stringify([{ slug: "K75400046", quantity: 2 }]));

  await page.evaluate((storageKey) => {
    localStorage.setItem(storageKey, "not-json");
  }, STORAGE_KEY);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.evaluate(async () => window.TreeOfLifeLocalCommerce.ready);
  await expect(page.locator(SELECTORS.count)).toHaveText("0");
});

test("malformed persisted quantities are discarded instead of becoming cart intent", async ({
  page,
}) => {
  // Reusing interactive parse-and-clamp behavior here turns corrupt storage into real line quantities.
  await goto(page, "/");
  await page.evaluate((storageKey) => {
    localStorage.setItem(
      storageKey,
      JSON.stringify([
        { slug: "K75400046", quantity: "not-an-integer" },
        { slug: "K74600043", quantity: 1.5 },
        { slug: "K74400046", quantity: "2" },
        { slug: "K74400010", quantity: null },
        { slug: "K75100010", quantity: {} },
        { slug: "K80510047", quantity: 0 },
        { slug: "K80310600", quantity: 21 },
        { slug: "K80300609", quantity: -1 },
      ]),
    );
  }, STORAGE_KEY);

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.evaluate(async () => window.TreeOfLifeLocalCommerce.ready);

  await expect
    .poll(() => page.evaluate(() => window.TreeOfLifeLocalCommerce.readCart()))
    .toEqual([]);
  await expect(page.locator(SELECTORS.count)).toHaveText("0");
  await expect
    .poll(() =>
      page.evaluate(
        (storageKey) => localStorage.getItem(storageKey),
        STORAGE_KEY,
      ),
    )
    .toBe("[]");
});

test("valid persisted integer quantities remain and duplicate lines combine at the cap", async ({
  page,
}) => {
  // Strict stored-entry validation must preserve valid numeric boundaries and existing duplicate-line semantics.
  await goto(page, "/");
  await page.evaluate((storageKey) => {
    localStorage.setItem(
      storageKey,
      JSON.stringify([
        { slug: "K75400046", quantity: 8 },
        { slug: "K75400046", quantity: 15 },
        { slug: "K74600043", quantity: 1 },
        { slug: "K74400046", quantity: 20 },
      ]),
    );
  }, STORAGE_KEY);

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.evaluate(async () => window.TreeOfLifeLocalCommerce.ready);

  const expectedCart = [
    { slug: "K75400046", quantity: 20 },
    { slug: "K74600043", quantity: 1 },
    { slug: "K74400046", quantity: 20 },
  ];
  await expect
    .poll(() => page.evaluate(() => window.TreeOfLifeLocalCommerce.readCart()))
    .toEqual(expectedCart);
  await expect(page.locator(SELECTORS.count)).toHaveText("41");
  await expect
    .poll(() =>
      page.evaluate(
        (storageKey) => localStorage.getItem(storageKey),
        STORAGE_KEY,
      ),
    )
    .toBe(JSON.stringify(expectedCart));
});

test("drawer closes by every captured control, traps focus, and restores the opener", async ({
  page,
}) => {
  // An unmanaged source drawer loses modal semantics, keyboard focus, backdrop closing, or opener restoration.
  await goto(page, "/");
  const opener = page.locator(SELECTORS.opener);
  const layer = page.locator(SELECTORS.layer);
  const dialog = page.locator(SELECTORS.dialog);

  for (const closeMethod of ["close", "backdrop", "escape"] as const) {
    await opener.focus();
    await opener.click();
    await expect(layer).toHaveAttribute("aria-hidden", "false");
    await expect(dialog).toHaveAttribute("aria-modal", "true");
    await expect(dialog).toContainText("Your Cart");
    await expect(dialog.locator(SELECTORS.close)).toBeFocused();
    if (closeMethod === "close") await dialog.locator(SELECTORS.close).click();
    if (closeMethod === "backdrop") {
      await layer.click({ position: { x: 5, y: 5 } });
    }
    if (closeMethod === "escape") await page.keyboard.press("Escape");
    await expect(layer).toHaveAttribute("aria-hidden", "true");
    await expect(opener).toBeFocused();
  }
});

test("drawer opens as the captured right sidebar", async ({ page }) => {
  // Setting the overlay to block discards the captured flex container's flex-end alignment.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await goto(page, "/");
  const layer = page.locator(SELECTORS.layer);
  const dialog = page.locator(SELECTORS.dialog);

  await page.locator(SELECTORS.opener).click();
  await expect(layer).toHaveCSS("display", "flex");
  await expect
    .poll(() => dialog.boundingBox())
    .toMatchObject({
      x: 960,
      width: 480,
    });

  await page.locator(SELECTORS.close).click();
  await addDiamond(page);
  await expect
    .poll(() => dialog.boundingBox())
    .toMatchObject({
      x: 960,
      width: 480,
    });
});

test("normal empty and populated local cart states hide captured commerce errors", async ({
  page,
}) => {
  // The captured error node is an exceptional state and must not become visible after Webflow initializes around normal local cart rendering.
  await goto(page, "/");
  const error = page
    .locator(SELECTORS.layer)
    .locator('[data-node-type="commerce-cart-error"]');

  await page.locator(SELECTORS.opener).click();
  await expect(error).toBeHidden();
  await page.locator(SELECTORS.close).click();
  await addDiamond(page);
  await expect(error).toBeHidden();
});

test("open drawer recaptures focus after it escapes outside in either tab direction", async ({
  page,
}) => {
  // A boundary-only Tab trap fails when scripts or assistive tooling move focus outside the open modal.
  await goto(page, "/");
  await page.evaluate(() => {
    const dialog = document.querySelector(
      '[data-node-type="commerce-cart-container"]',
    );
    const outside = Array.from(document.querySelectorAll("a[href]")).find(
      (candidate) =>
        !dialog?.contains(candidate) && candidate.getClientRects().length > 0,
    );
    if (!outside)
      throw new Error("No visible outside header link fixture found");
    outside.setAttribute("data-outside-focus-fixture", "true");
  });
  const outside = page.locator('[data-outside-focus-fixture="true"]');
  await page.locator(SELECTORS.opener).click();

  for (const key of ["Tab", "Shift+Tab"]) {
    await outside.focus();
    await page.keyboard.press(key);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const cartDialog = document.querySelector(
            '[data-node-type="commerce-cart-container"]',
          );
          return Boolean(cartDialog?.contains(document.activeElement));
        }),
      )
      .toBe(true);
  }

  await page.locator(SELECTORS.close).click();
  await outside.focus();
  await expect(outside).toBeFocused();
});

test("mobile source-shaped drawer remains usable without horizontal overflow", async ({
  page,
}) => {
  // Adapter rendering must preserve the captured 390px drawer layout instead of introducing a wider replacement UI.
  await page.setViewportSize({ width: 390, height: 844 });
  await addDiamond(page);
  await expect(page.locator(SELECTORS.dialog)).toBeVisible();
  await expect(cartLine(page, DIAMOND_NAME)).toBeInViewport();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});

test("local add update and remove emit no Webflow commerce request and expose quotation CTA", async ({
  page,
}) => {
  // Any request to CSRF, checkout, payment, or Webflow commerce APIs means the local adapter leaked into the captured backend flow.
  const forbidden: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      url.origin === origin &&
      (/^\/\.wf_graphql(?:\/|$)/.test(url.pathname) ||
        /^\/checkout(?:\/|$)/.test(url.pathname) ||
        /\/(?:payments?|stripe|paypal|commerce)(?:\/|$)/i.test(url.pathname))
    ) {
      forbidden.push(`${request.method()} ${url.pathname}`);
    }
  });
  await addDiamond(page);
  const line = cartLine(page, DIAMOND_NAME);
  const quantity = line.locator('input[name="quantity"]');
  await quantity.fill("2");
  await quantity.blur();
  await expect(line).toContainText("€ 8.415,00");
  await expect(page.locator(".w-commerce-commercecartordervalue")).toHaveText(
    "€ 16.830,00",
  );
  const cta = page.locator(SELECTORS.checkout);
  await expect(cta).toHaveText("Request quotation");
  await expect(cta).toHaveAttribute("href", "/request-for-quotation");
  await line.locator('[data-wf-cart-action="remove-item"]').click();
  expect(forbidden).toEqual([]);
});

test("quotation CTA owns its captured click and navigates to the local request route", async ({
  page,
}) => {
  // Merely changing the captured href leaves Webflow's commerce handler free to cancel the native navigation.
  await addDiamond(page);
  const quotation = page
    .locator('a[href="/request-for-quotation"]:visible')
    .first();
  await expect(quotation).toBeVisible();
  await page.evaluate(() => {
    document.addEventListener("click", (event) => event.preventDefault());
  });
  await quotation.click();
  await expect(page).toHaveURL(`${origin}/request-for-quotation`);
  await expect(page.locator(SELECTORS.layer)).toBeHidden();
});

test("CSRF adapter suppresses only the exact same-origin POST and delegates Request variants unchanged", async ({
  page,
}) => {
  // Ignoring search/hash/method/origin suppresses requests beyond the one captured Webflow bootstrap endpoint.
  await goto(page, "/");
  const observed: Array<{
    body: string | null;
    method: string;
    testHeader: string | null;
    url: string;
  }> = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/.wf_graphql/csrf") {
      observed.push({
        body: request.postData(),
        method: request.method(),
        testHeader: request.headers()["x-test-request"] ?? null,
        url: request.url(),
      });
    }
  });

  const results = await page.evaluate(
    async ({ delegateOrigin: remote, origin: local }) => {
      const exact = await fetch(
        new Request(`${local}/.wf_graphql/csrf`, {
          body: "exact-body",
          headers: { "x-test-request": "exact" },
          method: "POST",
        }),
      );
      const query = await fetch(
        new Request(`${local}/.wf_graphql/csrf?purpose=other`, {
          body: "query-body",
          headers: { "x-test-request": "query" },
          method: "POST",
        }),
      );
      const hash = await fetch(
        new Request(`${local}/.wf_graphql/csrf#purpose-other`, {
          body: "hash-body",
          headers: { "x-test-request": "hash" },
          method: "POST",
        }),
      );
      const otherMethod = await fetch(
        new Request(`${local}/.wf_graphql/csrf`, {
          headers: { "x-test-request": "get" },
          method: "GET",
        }),
      );
      const otherOrigin = await fetch(
        new Request(`${remote}/.wf_graphql/csrf`, {
          body: "remote-body",
          headers: { "x-test-request": "remote" },
          method: "POST",
        }),
      );
      return {
        exact: { body: await exact.json(), status: exact.status },
        hashStatus: hash.status,
        methodStatus: otherMethod.status,
        queryStatus: query.status,
        remote: await otherOrigin.json(),
      };
    },
    { delegateOrigin, origin },
  );

  expect(results).toEqual({
    exact: { body: { token: "local-mirror" }, status: 200 },
    hashStatus: 405,
    methodStatus: 404,
    queryStatus: 405,
    remote: {
      body: "remote-body",
      method: "POST",
      testHeader: "remote",
      url: "/.wf_graphql/csrf",
    },
  });
  expect(observed).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        body: "query-body",
        method: "POST",
        testHeader: "query",
        url: `${origin}/.wf_graphql/csrf?purpose=other`,
      }),
      expect.objectContaining({
        body: "hash-body",
        method: "POST",
        testHeader: "hash",
      }),
      expect.objectContaining({
        body: null,
        method: "GET",
        testHeader: "get",
        url: `${origin}/.wf_graphql/csrf`,
      }),
      expect.objectContaining({
        body: "remote-body",
        method: "POST",
        testHeader: "remote",
        url: `${delegateOrigin}/.wf_graphql/csrf`,
      }),
    ]),
  );
  expect(observed).not.toContainEqual(
    expect.objectContaining({ body: "exact-body", testHeader: "exact" }),
  );
});

test("quotation summary resolves canonical lines and estimates from the trusted catalogue", async ({
  page,
}) => {
  // Reading the captured cart DOM or stored presentation fields would admit forged names and prices and omit reliable line estimates.
  await page.evaluate((storageKey) => {
    localStorage.setItem(
      storageKey,
      JSON.stringify([
        {
          slug: "K75400046",
          quantity: 2,
          name: "Forged diamond",
          priceLabel: "€ 0,01",
        },
        {
          slug: "solitair-glad-fijn",
          quantity: 3,
          size: "50",
          name: "Forged ring",
          priceLabel: "€ 0,01",
        },
      ]),
    );
  }, STORAGE_KEY);
  await goto(page, "/request-for-quotation");

  const summary = page.locator("#cart-summary");
  const diamond = summary.locator(".cart-summary-item", {
    hasText: DIAMOND_NAME,
  });
  const ring = summary.locator(".cart-summary-item", { hasText: RING_NAME });
  await expect(summary.locator(".cart-summary-item")).toHaveCount(2);
  await expect(diamond).toContainText("Quantity: 2");
  await expect(diamond).toContainText("Listed unit price: € 8.415,00");
  await expect(diamond).toContainText("Line estimate: € 16.830,00");
  await expect(ring).toContainText("Ring size: 50");
  await expect(ring).toContainText("Quantity: 3");
  await expect(ring).toContainText("Listed unit price: € 775,00");
  await expect(ring).toContainText("Line estimate: € 2.325,00");
  await expect(summary).toContainText("Estimated total: € 19.155,00");
  await expect(summary).not.toContainText("Forged");
  await expect(page.locator("main")).toContainText(
    "This is a quotation request, not an order or payment. Final pricing will be confirmed by one of our diamond experts.",
  );
});

test("quotation form exposes only the approved contact fields and a non-authoritative cart summary", async ({
  page,
}) => {
  // Retaining checkout fields or letting the legacy products textarea authorize line data would violate the quotation-only trust boundary.
  await gotoPopulatedQuotation(page);
  const form = page.locator("#quotation-form");
  for (const selector of [
    "#First-Name",
    "#Email",
    "#Phone-number",
    "#Place-of-Residence",
  ]) {
    await expect(form.locator(selector)).toHaveAttribute("required", "");
  }
  await expect(form.locator("#Message")).not.toHaveAttribute("required", "");
  await expect(form.locator('[name="website"]')).toBeHidden();
  await expect(form.locator('[name="website"]')).toHaveValue("");
  const products = form.locator("#products");
  await expect(products).toHaveJSProperty("readOnly", true);
  await expect(products).toHaveAttribute("tabindex", "-1");
  await expect(products).toHaveAttribute("name", "");
  await expect(products).toHaveValue(/1\.06 Carat Round Diamond/);
  const focusableNames = await form
    .locator(
      'input:not([type="hidden"]), textarea, select, button, [tabindex]:not([tabindex="-1"])',
    )
    .evaluateAll((elements) =>
      elements
        .filter((element) => (element as HTMLElement).tabIndex >= 0)
        .map((element) => element.getAttribute("name") ?? ""),
    );
  expect(focusableNames).not.toEqual(
    expect.arrayContaining([
      expect.stringMatching(/card|payment|shipping|address/i),
    ]),
  );
  await expect(
    form.locator(
      '[name*="card" i], [name*="payment" i], [name*="shipping" i], [name*="address" i]',
    ),
  ).toHaveCount(0);
  await expect(form.locator('[type="submit"]')).toHaveValue(
    "Request quotation",
  );
});

test("successful quotation posts canonical cart once and clears it only after accepted delivery", async ({
  page,
}) => {
  // Trusting the legacy textarea, allowing duplicate busy submits, or clearing before a confirmed 202 loses or forges customer intent.
  deliveryMode = "delayed-success";
  const requests: Array<{ method: string; origin: string; payload: unknown }> =
    [];
  page.on("request", (request) => {
    if (request.url() === `${origin}/api/quotation`) {
      requests.push({
        method: request.method(),
        origin: new URL(request.url()).origin,
        payload: request.postDataJSON(),
      });
    }
  });
  await gotoPopulatedQuotation(page);
  await fillQuotationForm(page);
  await page.locator("#products").evaluate((element) => {
    (element as HTMLTextAreaElement).value =
      "FORGED PRODUCT | Qty: 20 | Price: € 0,01";
  });

  await page.locator('#quotation-form [type="submit"]').evaluate((element) => {
    (element as HTMLInputElement).click();
    (element as HTMLInputElement).click();
  });

  await expect(page.locator("#quotation-form")).toBeHidden();
  await expect(quotationState(page, ".w-form-done")).toBeVisible();
  await expect(quotationState(page, ".w-form-done")).toHaveText(
    SUCCESS_CONFIRMATION,
  );
  expect(requests).toEqual([
    {
      method: "POST",
      origin,
      payload: {
        customer: {
          firstName: "Ada",
          email: "ada@example.com",
          phone: "+31 6 12345678",
          residence: "Amsterdam",
          message: "Please call in the afternoon.",
        },
        lines: SEEDED_CART,
        website: "",
      },
    },
  ]);
  expect(deliveries).toHaveLength(1);
  await expect
    .poll(() =>
      page.evaluate(
        (storageKey) => localStorage.getItem(storageKey),
        STORAGE_KEY,
      ),
    )
    .toBeNull();
  await expect(page.locator(SELECTORS.count)).toHaveText("0");
});

test("delivery failure preserves the cart and every entered field for retry", async ({
  page,
}) => {
  // Treating non-202 delivery as success would discard the only local copy of both the selection and the customer's work.
  deliveryMode = "failure";
  await gotoPopulatedQuotation(page);
  await fillQuotationForm(page);
  await page.locator('#quotation-form [type="submit"]').click();

  await expect(page.locator("#quotation-form")).toBeVisible();
  await expect(quotationState(page, ".w-form-done")).toBeHidden();
  await expect(quotationState(page, ".w-form-fail")).toBeVisible();
  await expect(quotationState(page, ".w-form-fail")).toContainText(
    "We could not send your quotation request. Please try again.",
  );
  await expect(page.locator('#quotation-form [type="submit"]')).toBeEnabled();
  await expect(page.locator("#First-Name")).toHaveValue("Ada");
  await expect(page.locator("#Email")).toHaveValue("ada@example.com");
  await expect(page.locator("#Phone-number")).toHaveValue("+31 6 12345678");
  await expect(page.locator("#Place-of-Residence")).toHaveValue("Amsterdam");
  await expect(page.locator("#Message")).toHaveValue(
    "Please call in the afternoon.",
  );
  await expect
    .poll(() =>
      page.evaluate(
        (storageKey) => localStorage.getItem(storageKey),
        STORAGE_KEY,
      ),
    )
    .toBe(JSON.stringify(SEEDED_CART));
});

test("empty quotation state links to the collection and cannot submit", async ({
  page,
}) => {
  // Leaving an active form with no trusted lines creates a doomed API request and a misleading order-like dead end.
  let quotationRequests = 0;
  page.on("request", (request) => {
    if (request.url() === `${origin}/api/quotation`) quotationRequests += 1;
  });
  await goto(page, "/request-for-quotation");

  const summary = page.locator("#cart-summary");
  await expect(summary).toContainText(
    "Your cart is empty. Choose a diamond or ring before requesting a quotation.",
  );
  const collectionLink = summary.getByRole("link", {
    name: "View collection",
  });
  await expect(collectionLink).toHaveAttribute("href", "/diamonds");
  await expect(collectionLink).toHaveClass("secundary-button w-button");
  const collectionLinkAppearance = await collectionLink.evaluate((element) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return {
      backgroundColor: style.backgroundColor,
      border: style.border,
      color: style.color,
      fontFamily: style.fontFamily,
      fontWeight: style.fontWeight,
      height: box.height,
    };
  });
  expect(collectionLinkAppearance).toMatchObject({
    backgroundColor: "rgb(255, 255, 255)",
    border: "1px solid rgb(18, 23, 25)",
    color: "rgb(18, 23, 25)",
    fontFamily: "Lato, sans-serif",
    fontWeight: "300",
  });
  expect(collectionLinkAppearance.height).toBeGreaterThan(50);
  expect(collectionLinkAppearance.height).toBeLessThan(53);
  await expect(page.locator("#quotation-form")).toBeHidden();
  expect(quotationRequests).toBe(0);
  expect(deliveries).toEqual([]);
});

test("quotation aliases canonicalize before exposing trusted summary authority", async ({
  page,
}) => {
  // Serving either captured alias directly bypasses adapter initialization and leaves #products writable and named.
  await seedCart(page);
  for (const route of [
    "/request-for-quotation/",
    "/request-for-quotation/index.html?campaign=mirror-review",
  ]) {
    await goto(page, route);
    await expect(page).toHaveURL(`${origin}/request-for-quotation`);
    await expect(page.locator("#cart-summary .cart-summary-item")).toHaveCount(
      2,
    );
    await expect(page.locator("#products")).toHaveAttribute("readonly", "");
    await expect(page.locator("#products")).not.toHaveAttribute("name", /.+/);
  }
});

test("reload keeps only cart state and does not deliberately persist personal fields", async ({
  page,
}) => {
  // Persisting contact details alongside the cart would retain personal data beyond the customer's deliberate form session.
  await gotoPopulatedQuotation(page);
  await fillQuotationForm(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.evaluate(async () => window.TreeOfLifeLocalCommerce.ready);

  await expect(page.locator("#cart-summary .cart-summary-item")).toHaveCount(2);
  for (const selector of [
    "#First-Name",
    "#Email",
    "#Phone-number",
    "#Place-of-Residence",
    "#Message",
  ]) {
    await expect(page.locator(selector)).toHaveValue("");
  }
  await expect
    .poll(() => page.evaluate(() => window.TreeOfLifeLocalCommerce.readCart()))
    .toEqual(SEEDED_CART);
});

test("quotation summary remains source-shaped without horizontal overflow at target viewports", async ({
  page,
}) => {
  // Injected summary markup must not break the captured two-column and stacked responsive layouts.
  await seedCart(page);
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 768, height: 1024 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await goto(page, "/request-for-quotation");
    await expect(page.locator("#cart-summary")).toHaveClass(/cart-summary/);
    await expect(page.locator("#quotation-form")).toHaveClass(/\bform\b/);
    await expect(page.locator('#quotation-form [type="submit"]')).toHaveClass(
      /submit-button.*w-button/,
    );
    await expect(
      page.locator("#cart-summary .cart-summary-item").first(),
    ).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(viewport.width);
  }
});

declare global {
  interface Window {
    TreeOfLifeLocalCommerce: {
      ready: Promise<unknown>;
      readCart: () => Array<{ slug: string; quantity: number; size?: string }>;
      clearCart: () => void;
    };
  }
}
