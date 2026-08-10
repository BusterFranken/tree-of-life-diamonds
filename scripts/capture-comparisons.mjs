import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const localBase = process.env.LOCAL_URL ?? "http://127.0.0.1:3000";
const outputRoot = path.resolve("comparison-artifacts");
const localOutput = path.join(outputRoot, "local");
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
await mkdir(localOutput, { recursive: true });
const browser = await chromium.launch({ headless: true });
const report = {
  generatedAt: new Date().toISOString(),
  localBase,
  pages: [],
  interactions: {},
};

for (const [viewportName, viewport] of Object.entries(viewports)) {
  const context = await browser.newContext({
    viewport,
    reducedMotion: "reduce",
  });
  for (const route of routes) {
    const page = await context.newPage();
    const errors = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    const response = await page.goto(`${localBase}${route}`, {
      waitUntil: "networkidle",
    });
    await page.evaluate(async () => {
      for (let y = 0; y < document.documentElement.scrollHeight; y += 700) {
        scrollTo(0, y);
        await new Promise((resolve) => setTimeout(resolve, 35));
      }
      scrollTo(0, 0);
    });
    await page.waitForTimeout(150);
    await page.screenshot({
      path: path.join(localOutput, `${viewportName}--${slug(route)}.png`),
      fullPage: true,
      animations: "disabled",
    });
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      scrollHeight: document.documentElement.scrollHeight,
      h1: [...document.querySelectorAll("h1")].map((node) =>
        node.textContent?.trim(),
      ),
    }));
    report.pages.push({
      viewportName,
      route,
      status: response?.status(),
      errors,
      ...metrics,
    });
    await page.close();
  }
  await context.close();
}

const mobile = await browser.newPage({ viewport: viewports.mobile });
await mobile.goto(localBase, { waitUntil: "networkidle" });
await mobile.getByRole("button", { name: "menu" }).click();
await mobile.screenshot({
  path: path.join(localOutput, "interaction--mobile-menu.png"),
});
report.interactions.mobileMenu = {
  expanded: await mobile
    .getByRole("button", { name: "menu" })
    .getAttribute("aria-expanded"),
};
await mobile.getByRole("button", { name: "menu" }).click();
await mobile.getByRole("button", { name: /Open empty cart/ }).click();
await mobile.screenshot({
  path: path.join(localOutput, "interaction--empty-cart.png"),
});
await mobile.keyboard.press("Escape");
await mobile.goto(`${localBase}/product/solitair-glad-fijn`, {
  waitUntil: "networkidle",
});
await mobile.getByLabel("SIZE").selectOption("52");
await mobile.getByRole("button", { name: "Add to Cart" }).click();
await mobile.screenshot({
  path: path.join(localOutput, "interaction--cart-product.png"),
});
report.interactions.productCart = {
  drawerVisible: await mobile.getByRole("dialog").isVisible(),
};
await mobile.close();
await browser.close();
await writeFile(
  path.join(localOutput, "audit.json"),
  JSON.stringify(report, null, 2),
);

const rows = Object.keys(viewports)
  .flatMap((viewport) =>
    routes.map((route) => {
      const file = `${viewport}--${slug(route)}.png`;
      return `<section><h2>${viewport} · ${route}</h2><div class="pair"><figure><figcaption>Source</figcaption><img src="source/${file}" loading="lazy"></figure><figure><figcaption>Local reconstruction</figcaption><img src="local/${file}" loading="lazy"></figure></div></section>`;
    }),
  )
  .join("\n");
const html = `<!doctype html><html><head><meta charset="utf-8"><title>Tree of Life visual comparison</title><style>body{font:14px system-ui;margin:0;background:#16191a;color:#fff}header{position:sticky;top:0;background:#16191aee;padding:18px 24px;z-index:2;border-bottom:1px solid #555}section{padding:24px;border-bottom:1px solid #444}h1,h2{font-weight:500}.pair{display:grid;grid-template-columns:1fr 1fr;gap:18px;align-items:start}figure{margin:0;background:white;color:#111}figcaption{padding:9px 12px;background:#eee}img{display:block;width:100%;height:auto}@media(max-width:800px){.pair{grid-template-columns:1fr}}</style></head><body><header><h1>Tree of Life Diamonds — source/local comparisons</h1><p>Captured ${new Date().toISOString()} at 1440px, 768px and 390px.</p></header>${rows}</body></html>`;
await writeFile(path.join(outputRoot, "index.html"), html);
console.log(
  `Saved ${report.pages.length} local captures and comparison-artifacts/index.html`,
);
