import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { Server } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";

const STORAGE_KEY = "tree-of-life-cart-v1";
const DIAMOND_SKU = "68ed7c41368aff93ec8f6178";
const RING_SKU = "68d294b96bc37441b79d9fee";
const DIAMOND_NAME = "1.06 Carat Round Diamond";
const RING_NAME = "Solitair glad / fijn";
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

test.beforeAll(async () => {
  const moduleUrl = pathToFileURL(
    path.resolve("scripts/mirror/serve.mjs"),
  ).href;
  const { createMirrorServer } = (await import(moduleUrl)) as {
    createMirrorServer: (options: { root: string }) => Promise<Server>;
  };
  server = await createMirrorServer({ root: path.resolve("mirror/site") });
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

declare global {
  interface Window {
    TreeOfLifeLocalCommerce: {
      ready: Promise<unknown>;
      readCart: () => Array<{ slug: string; quantity: number; size?: string }>;
      clearCart: () => void;
    };
  }
}
