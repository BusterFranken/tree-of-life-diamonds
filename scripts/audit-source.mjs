import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const base = "https://tree-of-life-diamonds-5b313b7b0a66bcc8a.webflow.io";
const output = path.resolve("comparison-artifacts/source");
const viewports = {
  desktop: { width: 1440, height: 1000 },
  tablet: { width: 768, height: 1024 },
  mobile: { width: 390, height: 844 },
};
const routes = [
  "/",
  "/4cs",
  "/rings",
  "/bespoke",
  "/diamonds",
  "/about",
  "/diamonds-do-good",
  "/contact",
  "/unearthed-marvels",
  "/code-of-origine",
  "/real-rare-and-responsable",
  "/checkout",
  "/request-for-quotation",
  "/terms-and-conditions",
  "/product/K75400046",
  "/product/solitair-glad-fijn",
];

const slug = (route) =>
  route === "/" ? "home" : route.slice(1).replaceAll("/", "--");
const safe = async (fn) => {
  try {
    return await fn();
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
};

await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const report = {
  generatedAt: new Date().toISOString(),
  base,
  pages: [],
  interactions: {},
};

for (const [viewportName, viewport] of Object.entries(viewports)) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  for (const route of routes) {
    const page = await context.newPage();
    const consoleErrors = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    const response = await page.goto(`${base}${route}`, {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    await page.waitForTimeout(900);
    await page.screenshot({
      path: path.join(output, `${viewportName}--${slug(route)}.png`),
      fullPage: true,
      animations: "disabled",
    });
    const details = await page.evaluate(() => {
      const style = (selector) => {
        const el = document.querySelector(selector);
        if (!el) return null;
        const cs = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return {
          selector,
          tag: el.tagName,
          className: el.className,
          color: cs.color,
          backgroundColor: cs.backgroundColor,
          fontFamily: cs.fontFamily,
          fontSize: cs.fontSize,
          fontWeight: cs.fontWeight,
          lineHeight: cs.lineHeight,
          letterSpacing: cs.letterSpacing,
          textTransform: cs.textTransform,
          display: cs.display,
          position: cs.position,
          padding: cs.padding,
          margin: cs.margin,
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      };
      return {
        title: document.title,
        h1: [...document.querySelectorAll("h1")].map((el) =>
          el.textContent?.trim(),
        ),
        h2: [...document.querySelectorAll("h2")].map((el) =>
          el.textContent?.trim(),
        ),
        navLinks: [...document.querySelectorAll("nav a, .navbar a")].map(
          (el) => ({
            text: el.textContent?.trim(),
            href: el.getAttribute("href"),
          }),
        ),
        controls: [
          ...document.querySelectorAll(
            "button, input, select, textarea, [role=button]",
          ),
        ].map((el) => ({
          tag: el.tagName,
          type: el.getAttribute("type"),
          name: el.getAttribute("name"),
          text: el.textContent?.trim(),
          label: el.getAttribute("aria-label"),
          className: el.className,
        })),
        images: [...document.images].map((img) => ({
          src: img.currentSrc || img.src,
          alt: img.alt,
        })),
        page: {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          scrollHeight: document.documentElement.scrollHeight,
        },
        styles: ["body", "h1", "h2", "p", "nav", ".navbar", ".button", "footer"]
          .map(style)
          .filter(Boolean),
      };
    });
    report.pages.push({
      viewportName,
      viewport,
      route,
      status: response?.status(),
      consoleErrors,
      ...details,
    });
    await page.close();
  }
  await context.close();
}

const mobileContext = await browser.newContext({ viewport: viewports.mobile });
const mobilePage = await mobileContext.newPage();
await mobilePage.goto(base, { waitUntil: "networkidle" });
await mobilePage.waitForTimeout(700);
report.interactions.mobileMenu = await safe(async () => {
  const button = mobilePage.locator(".w-nav-button").first();
  const before = await button.getAttribute("aria-expanded");
  await button.click();
  await mobilePage.waitForTimeout(450);
  const after = await button.getAttribute("aria-expanded");
  const menu = mobilePage.locator(".w-nav-menu").first();
  await mobilePage.screenshot({
    path: path.join(output, "interaction--mobile-menu.png"),
    fullPage: false,
  });
  return {
    before,
    after,
    menuVisible: await menu.isVisible(),
    menuBox: await menu.boundingBox(),
  };
});
report.interactions.cartDrawer = await safe(async () => {
  const open = mobilePage.locator(".w-commerce-commercecartopenlink").first();
  await open.click();
  await mobilePage.waitForTimeout(450);
  const drawer = mobilePage
    .locator(".w-commerce-commercecartcontainerwrapper")
    .first();
  await mobilePage.screenshot({
    path: path.join(output, "interaction--empty-cart-drawer.png"),
    fullPage: false,
  });
  const result = {
    visible: await drawer.isVisible(),
    text: await drawer.innerText(),
  };
  const close = mobilePage.locator(".w-commerce-commercecartcloselink").first();
  if (await close.isVisible()) await close.click();
  return result;
});
await mobileContext.close();

const desktopContext = await browser.newContext({
  viewport: viewports.desktop,
});
const productPage = await desktopContext.newPage();
await productPage.goto(`${base}/product/solitair-glad-fijn`, {
  waitUntil: "networkidle",
});
await productPage.waitForTimeout(700);
report.interactions.productAddToCart = await safe(async () => {
  for (const select of await productPage.locator("select").all()) {
    const options = await select.locator("option").all();
    if (options.length > 1) await select.selectOption({ index: 1 });
  }
  const add = productPage
    .locator(
      ".w-commerce-commerceaddtocartbutton, input[type=submit][value*='cart' i]",
    )
    .first();
  await add.click();
  await productPage.waitForTimeout(1200);
  const cart = productPage
    .locator(".w-commerce-commercecartcontainerwrapper")
    .first();
  await productPage.screenshot({
    path: path.join(output, "interaction--product-added.png"),
    fullPage: false,
  });
  return {
    cartVisible: await cart.isVisible(),
    cartText: await cart.innerText(),
    count: await productPage
      .locator(".w-commerce-commercecartopenlinkcount")
      .first()
      .innerText(),
  };
});
report.interactions.hoverAndFocus = await safe(async () => {
  const link = productPage
    .locator("nav a, .navbar a")
    .filter({ hasText: "Home" })
    .first();
  const before = await link.evaluate((el) => {
    const s = getComputedStyle(el);
    return { color: s.color, transform: s.transform, transition: s.transition };
  });
  await link.hover();
  await productPage.waitForTimeout(300);
  const hovered = await link.evaluate((el) => ({
    color: getComputedStyle(el).color,
    transform: getComputedStyle(el).transform,
  }));
  await link.focus();
  const focused = await link.evaluate((el) => ({
    outline: getComputedStyle(el).outline,
    outlineOffset: getComputedStyle(el).outlineOffset,
  }));
  return { before, hovered, focused };
});
report.interactions.scrollBehavior = await safe(async () => {
  await productPage.goto(base, { waitUntil: "networkidle" });
  const before = await productPage.evaluate(() => ({
    y: scrollY,
    htmlClass: document.documentElement.className,
  }));
  await productPage.evaluate(() => scrollTo({ top: 1200, behavior: "smooth" }));
  await productPage.waitForTimeout(1200);
  const after = await productPage.evaluate(() => ({
    y: scrollY,
    htmlClass: document.documentElement.className,
  }));
  return { before, after };
});
const contact = await desktopContext.newPage();
await contact.goto(`${base}/contact`, { waitUntil: "networkidle" });
report.interactions.contactValidation = await safe(async () => {
  const form = contact.locator("form").first();
  const submit = form
    .locator("button[type=submit], input[type=submit]")
    .first();
  await submit.click();
  await contact.waitForTimeout(250);
  return form.evaluate((el) => ({
    valid: el.checkValidity(),
    activeName: document.activeElement?.getAttribute("name"),
    invalid: [...el.querySelectorAll(":invalid")].map(
      (node) => node.getAttribute("name") || node.getAttribute("type"),
    ),
  }));
});
await desktopContext.close();
await browser.close();
await writeFile(
  path.join(output, "audit.json"),
  JSON.stringify(report, null, 2),
);
console.log(
  `Saved source audit for ${report.pages.length} page/viewport combinations to ${output}`,
);
const requiredErrors = Object.values(report.interactions).filter(
  (result) => result && typeof result === "object" && "error" in result,
);
if (requiredErrors.length) {
  console.error(
    `Source audit failed ${requiredErrors.length} required probes.`,
  );
  process.exitCode = 1;
}
