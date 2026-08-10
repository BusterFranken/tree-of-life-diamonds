import { expect, test } from "@playwright/test";

const ringName = "Solitair glad / fijn";
const diamondName = "1.06 Carat Round Diamond";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("e2e-storage-initialized")) {
      localStorage.clear();
      sessionStorage.setItem("e2e-storage-initialized", "true");
    }
  });
});

async function addDiamond(page: import("@playwright/test").Page) {
  await page.goto("/product/K75400046");
  await page.getByRole("button", { name: "Add to Cart" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
}

async function seedLegacyDiamondCart(page: import("@playwright/test").Page) {
  await page.addInitScript(() => {
    localStorage.setItem(
      "tree-of-life-cart-v1",
      JSON.stringify([
        {
          id: "K75400046:default",
          product: { slug: "K75400046", priceCents: 1 },
          quantity: 1,
        },
      ]),
    );
  });
}

test("ring collection card opens a product whose selected size is carried into the cart", async ({
  page,
}) => {
  // Guards against breaking the collection-to-product path or dropping a required ring size on add-to-cart.
  await page.goto("/rings");
  await page.getByRole("link", { name: ringName }).click();
  await expect(page).toHaveURL(/\/product\/solitair-glad-fijn$/);

  await page.getByLabel("SIZE").selectOption("50");
  await page.getByRole("button", { name: "Add to Cart" }).click();
  const cart = page.getByRole("dialog", { name: "Your Cart" });
  await expect(cart).toContainText(ringName);
  await expect(cart).toContainText("Size: 50");
  await expect(cart).toContainText("€ 775,00");
});

test("ring requires a size before it can be added", async ({ page }) => {
  // Guards against accepting an incomplete ring order without its size selection.
  await page.goto("/product/solitair-glad-fijn");
  await page.getByRole("button", { name: "Add to Cart" }).click();
  await expect(
    page.getByText("Please select a size.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("diamond product adds to cart without a ring-size selection", async ({
  page,
}) => {
  // Guards against applying ring-only validation to a diamond purchase.
  await page.goto("/product/K75400046");
  await expect(
    page.getByRole("img", { name: `${diamondName}, view 1` }),
  ).toBeVisible();
  await expect(page.getByText(/BlobNotFound/)).toHaveCount(0);
  await addDiamond(page);
  const cart = page.getByRole("dialog", { name: "Your Cart" });
  await expect(cart).toContainText(diamondName);
  await expect(cart.getByText(/Size:/)).toHaveCount(0);
});

test("cart changes quantity, persists after reload, and returns to its empty state after removal", async ({
  page,
}) => {
  // Guards against incorrect subtotal math, loss of local cart state, and a stale non-empty drawer after removal.
  await addDiamond(page);
  const cart = page.getByRole("dialog", { name: "Your Cart" });
  const quantity = cart.getByRole("spinbutton", {
    name: `Quantity for ${diamondName}`,
  });
  await quantity.fill("2");
  await expect(cart).toContainText("€ 16.830,00");

  await page.reload();
  await page.getByRole("button", { name: /Open cart with 2 items/ }).click();
  await expect(
    cart.getByRole("spinbutton", { name: `Quantity for ${diamondName}` }),
  ).toHaveValue("2");
  await expect(cart).toContainText("€ 16.830,00");

  await cart.getByRole("button", { name: "Remove" }).click();
  await expect(cart).toContainText("No items found.");
  await expect(
    page.getByRole("button", { name: "Open empty cart" }),
  ).toBeVisible();
});

test("legacy cart entries restore canonical catalog data instead of forged product data", async ({
  page,
}) => {
  // Guards against legacy browser storage being discarded or trusting stale and forged product prices.
  await seedLegacyDiamondCart(page);
  await page.goto("/");
  const cartTrigger = page.getByRole("button", {
    name: "Open cart with 1 items",
  });
  await expect(cartTrigger).toBeVisible();
  await cartTrigger.click();
  const cart = page.getByRole("dialog", { name: "Your Cart" });
  await expect(cart).toContainText(diamondName);
  await expect(cart).toContainText("€ 8.415,00");

  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("tree-of-life-cart-v1") ?? "[]"),
  );
  expect(stored).toEqual([{ slug: "K75400046", quantity: 1 }]);
});

test("persisted cart canonicalizes duplicate products and rejects invalid ring sizes", async ({
  page,
}) => {
  // Guards against duplicate line identities and impossible variants being trusted from browser storage.
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem(
      "tree-of-life-cart-v1",
      JSON.stringify([
        { slug: "K75400046", quantity: 1 },
        { slug: "K75400046", quantity: 2 },
        { slug: "solitair-glad-fijn", quantity: 1, size: "999" },
      ]),
    );
  });
  await page.reload();

  await page.getByRole("button", { name: "Open cart with 3 items" }).click();
  const cart = page.getByRole("dialog", { name: "Your Cart" });
  await expect(cart.getByRole("link", { name: diamondName })).toHaveCount(1);
  await expect(cart.getByRole("link", { name: ringName })).toHaveCount(0);
  await expect(
    cart.getByRole("spinbutton", { name: `Quantity for ${diamondName}` }),
  ).toHaveValue("3");
  await expect(cart).toContainText("€ 25.245,00");
});

test("adding the same diamond cannot raise its cart quantity above twenty", async ({
  page,
}) => {
  // Guards against merging repeat adds into a quantity that exceeds the purchasable maximum.
  await page.goto("/product/K75400046");
  await page.getByLabel("Quantity").fill("20");
  await page.getByRole("button", { name: "Add to Cart" }).click();
  const cart = page.getByRole("dialog", { name: "Your Cart" });
  await expect(cart).toBeVisible();
  await cart.getByRole("button", { name: "Close cart" }).click();
  await page.getByRole("button", { name: "Add to Cart" }).click();
  await expect(
    cart.getByRole("spinbutton", { name: `Quantity for ${diamondName}` }),
  ).toHaveValue("20");
  await expect(
    page.getByRole("button", { name: "Open cart with 20 items" }),
  ).toBeVisible();
});

test("clearing a cart quantity keeps its line until blur restores a safe value", async ({
  page,
}) => {
  // Guards against a transient empty number field deleting an item before the customer finishes editing it.
  await addDiamond(page);
  const cart = page.getByRole("dialog", { name: "Your Cart" });
  const quantity = cart.getByRole("spinbutton", {
    name: `Quantity for ${diamondName}`,
  });
  await quantity.fill("");
  await expect(cart.getByRole("link", { name: diamondName })).toBeVisible();
  await quantity.blur();
  await expect(quantity).toHaveValue("1");
  await expect(cart).toContainText("€ 8.415,00");
});

test("cart drawer receives focus and closes with Escape", async ({ page }) => {
  // Guards against a keyboard-inaccessible drawer and Escape no longer dismissing its modal layer.
  await page.goto("/");
  await page.getByRole("button", { name: "Open empty cart" }).click();
  const cart = page.getByRole("dialog", { name: "Your Cart" });
  const close = cart.getByRole("button", { name: "Close cart" });
  await expect(close).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".cart-layer")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
});

test("mobile Jewellery submenu navigation closes the menu overlay", async ({
  page,
}) => {
  // Guards against a submenu route change leaving a full-screen mobile navigation layer over its destination.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const menu = page.getByRole("button", { name: "menu" });
  await menu.click();
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await expect(navigation).toHaveAttribute("aria-hidden", "false");
  await navigation.getByRole("button", { name: /JEWELLERY/ }).click();
  const rings = navigation.getByRole("link", { name: "Engagement rings" });
  await expect(rings).toBeInViewport();
  await rings.click();
  await expect(page).toHaveURL(/\/rings$/);
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await expect(
    page.locator('nav[aria-label="Main navigation"]'),
  ).toHaveAttribute("aria-hidden", "true");
});

test("code of origine keeps its editorial call to action visible", async ({
  page,
}) => {
  // Guards against the editorial CTA disappearing from the content section.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/code-of-origine");
  await expect(
    page
      .locator(".editorial-page")
      .getByRole("link", { name: "Diamonds do good", exact: true }),
  ).toBeVisible();
});

test("mobile dark editorial pages keep the cart icon contrasted", async ({
  page,
}) => {
  // Guards against the mobile cart icon inheriting an invisible color treatment on a dark editorial header.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/4cs");
  const cartIconFilter = await page
    .getByRole("button", { name: "Open empty cart" })
    .locator("img")
    .evaluate((image) => getComputedStyle(image).filter);
  expect(cartIconFilter).toContain("invert");
});

test("diamond filters show an empty state and reset restores the collection", async ({
  page,
}) => {
  // Guards against impossible filters retaining stale products or reset leaving hidden filter state behind.
  await page.goto("/diamonds");
  await page.getByText("CARAT", { exact: true }).click();
  await page.getByLabel("Minimum carat").fill("99");
  await expect(
    page.getByRole("heading", { name: "No diamonds found" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Reset filters" }).click();
  await expect(
    page.getByRole("heading", { name: "No diamonds found" }),
  ).toBeHidden();
  await expect(page.locator(".collection-count")).not.toHaveText("0 PRODUCTS");
});

test("product accordions expose and hide their details", async ({ page }) => {
  // Guards against disclosure controls that render headings but no longer reveal the supporting purchase information.
  await page.goto("/product/solitair-glad-fijn");
  const sizing = page.locator("details", {
    has: page.getByText("SIZE & FIT", { exact: true }),
  });
  await sizing.locator("summary").click();
  await expect(sizing).toHaveAttribute("open", "");
  await expect(sizing).toContainText("free plastic ring sizer");
  await sizing.locator("summary").click();
  await expect(sizing).not.toHaveAttribute("open", "");
});

test("ring gallery keeps its active thumbnail aligned with next and previous images", async ({
  page,
}) => {
  // Guards against gallery controls changing an image without synchronizing its accessible label and active thumbnail.
  await page.goto("/product/solitair-glad-fijn");
  const gallery = page.getByLabel("Product image gallery");
  const firstThumbnail = gallery.getByRole("button", {
    name: "View product image 1",
  });
  const secondThumbnail = gallery.getByRole("button", {
    name: "View product image 2",
  });

  await expect(
    gallery.getByRole("img", { name: `${ringName}, view 1` }),
  ).toBeVisible();
  await expect(firstThumbnail).toHaveAttribute("aria-pressed", "true");
  await expect(firstThumbnail).toHaveClass(/active/);

  await gallery.getByRole("button", { name: "Next product image" }).click();
  await expect(
    gallery.getByRole("img", { name: `${ringName}, view 2` }),
  ).toBeVisible();
  await expect(secondThumbnail).toHaveAttribute("aria-pressed", "true");
  await expect(secondThumbnail).toHaveClass(/active/);

  await gallery.getByRole("button", { name: "Previous product image" }).click();
  await expect(
    gallery.getByRole("img", { name: `${ringName}, view 1` }),
  ).toBeVisible();
  await expect(firstThumbnail).toHaveAttribute("aria-pressed", "true");
  await expect(firstThumbnail).toHaveClass(/active/);
});

test("checkout distinguishes an empty cart from an incomplete and a safe populated checkout", async ({
  page,
}) => {
  // Guards against checkout accepting empty orders, losing cart totals, or implying that a real payment was processed.
  await page.goto("/checkout");
  await expect(
    page.locator(".order-summary").getByText("Total", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".order-summary strong")).toHaveText(["", ""]);
  await expect(
    page.getByRole("button", { name: "Place Order" }),
  ).toBeDisabled();

  await addDiamond(page);
  await page.keyboard.press("Escape");
  await page.goto("/checkout");
  await page.getByRole("button", { name: "Place Order" }).click();
  const checkout = page.locator(".checkout-page");
  await expect(checkout.getByRole("status")).toContainText(
    "Complete every required checkout field.",
  );

  await page.getByLabel("Email *").fill("buyer@example.com");
  await page.getByLabel("Full Name *").fill("Test Buyer");
  await page.getByLabel("Street Address *").fill("1 Diamond Lane");
  await page.getByLabel("City *").fill("Antwerp");
  await page.getByLabel("Zip/Postal Code *").fill("2000");
  await page.getByLabel("Country *").selectOption({ label: "Belgium" });
  await page.getByLabel("Card Number *").fill("4242424242424242");
  await page.getByLabel("Expiration Date *").fill("12/30");
  await page.getByLabel("Security Code *").fill("123");
  await page.getByRole("button", { name: "Place Order" }).click();
  await expect(checkout.getByRole("status")).toContainText(
    "Checkout is a safe demonstration",
  );
  await expect(page.locator(".order-summary")).toContainText("€ 8.415,00");
  await expect(page.getByLabel("Card Number *")).toHaveValue("");
  await expect(page.getByLabel("Expiration Date *")).toHaveValue("");
  await expect(page.getByLabel("Security Code *")).toHaveValue("");
});

test("quotation lists no selection when empty and includes a selected cart product", async ({
  page,
}) => {
  // Guards against quotation requests omitting the cart context the customer is asking about.
  await page.goto("/request-for-quotation");
  await expect(page.getByText("No cart items found")).toBeVisible();

  await addDiamond(page);
  await page.getByRole("link", { name: "Request for quotation" }).click();
  await expect(
    page.getByRole("heading", { name: "Selected products" }),
  ).toBeVisible();
  await expect(page.locator(".quote-items")).toContainText(diamondName);
  await expect(page.locator(".quote-items")).toContainText("Quantity: 1");
});
