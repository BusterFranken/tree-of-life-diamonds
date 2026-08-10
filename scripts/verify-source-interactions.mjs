import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const base = "https://tree-of-life-diamonds-5b313b7b0a66bcc8a.webflow.io";
const out = path.resolve("comparison-artifacts/source");
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const report = {};
const safe = async (name, task) => {
  try {
    report[name] = await task();
  } catch (error) {
    report[name] = {
      error: error instanceof Error ? error.message : String(error),
    };
  }
};

await page.goto(`${base}/product/solitair-glad-fijn`, {
  waitUntil: "networkidle",
});
await safe("ringProductCart", async () => {
  const select = page.locator("select:visible").first();
  const chosen = await select.selectOption({ label: "52" });
  await page
    .locator(".w-commerce-commerceaddtocartbutton:visible")
    .first()
    .click();
  const drawer = page
    .locator(".w-commerce-commercecartcontainerwrapper")
    .first();
  await drawer.waitFor({ state: "visible" });
  await page.screenshot({
    path: path.join(out, "interaction--source-product-cart-verified.png"),
  });
  const count = await page
    .locator(".w-commerce-commercecartopenlinkcount")
    .first()
    .innerText();
  const quantity = drawer.locator('input[type="number"]:visible').first();
  if (await quantity.count()) {
    await quantity.fill("2");
    await quantity.press("Enter");
    await page.waitForTimeout(500);
  }
  const remove = drawer.getByText(/remove/i).first();
  const removeAvailable = await remove.count();
  if (removeAvailable) {
    await remove.click();
    await page.waitForTimeout(500);
  }
  return {
    chosen,
    drawerVisible: await drawer.isVisible(),
    countAfterAdd: count,
    removeAvailable: Boolean(removeAvailable),
  };
});

await page.goto(`${base}/contact`, { waitUntil: "networkidle" });
await safe("contactForm", async () => {
  const form = page.locator("form:visible").first();
  const fields = form.locator("input:not([type=submit]), textarea");
  const constraints = await fields.evaluateAll((nodes) =>
    nodes.map((node) => ({
      name: node.getAttribute("name"),
      type: node.getAttribute("type"),
      required: node.required,
    })),
  );
  await fields.first().focus();
  await fields.first().fill("Browser verification");
  const focused = await fields
    .first()
    .evaluate((node) => document.activeElement === node);
  const emptyFormValid = await form.evaluate((node) => node.checkValidity());
  await form.evaluate((node) => node.reset());
  return {
    fieldCount: await fields.count(),
    constraints,
    focused,
    emptyFormValid,
    submitted: false,
    note: "Source submit was not clicked because it would send a real Webflow form.",
  };
});

await page.goto(`${base}/diamonds`, { waitUntil: "networkidle" });
await safe("diamondFilter", async () => {
  const countBefore = await page
    .locator('a[href*="/product/"]:visible')
    .count();
  await page
    .locator(".filter_select:visible")
    .filter({ hasText: "Color" })
    .first()
    .click();
  const customCheckbox = page.locator(".w-checkbox:visible").first();
  await customCheckbox.click();
  const checkbox = customCheckbox.locator('input[type="checkbox"]');
  await page.waitForTimeout(800);
  return {
    countBefore,
    countAfter: await page.locator('a[href*="/product/"]:visible').count(),
    checkboxChecked: await checkbox.isChecked(),
  };
});

await page.goto(`${base}/product/solitair-glad-fijn`, {
  waitUntil: "networkidle",
});
await safe("productAccordion", async () => {
  const toggle = page
    .locator(".product-info-wrapper:visible")
    .filter({ hasText: /Size & fit/i })
    .first();
  await toggle.click();
  await page.waitForTimeout(350);
  return {
    clicked: true,
    parentText: await toggle.locator("xpath=..").innerText(),
  };
});
await safe("productSlider", async () => {
  const main = page
    .locator(".product-img:visible, .product-image img:visible")
    .first();
  const arrows = page.locator(
    ".w-slider-arrow-right:visible, .slick-next:visible",
  );
  if (!(await arrows.count())) return { available: false };
  const before = await main.getAttribute("src");
  let after = before;
  for (
    let index = 0;
    index < (await arrows.count()) && after === before;
    index += 1
  ) {
    await arrows.nth(index).click();
    await page.waitForTimeout(500);
    after = await main.getAttribute("src");
  }
  return { available: true, before, after, changed: before !== after };
});

await browser.close();
await writeFile(
  path.join(out, "verified-interactions.json"),
  JSON.stringify(report, null, 2),
);
console.log(`Saved verified source interaction report to ${out}`);
