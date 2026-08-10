import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const base = "https://tree-of-life-diamonds-5b313b7b0a66bcc8a.webflow.io";
const outDir = path.resolve("comparison-artifacts/source");
const assetsDir = path.resolve("public/assets");
const coreRoutes = [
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
];

await mkdir(outDir, { recursive: true });
await mkdir(assetsDir, { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
await page.goto(base, { waitUntil: "networkidle", timeout: 60_000 });
const linkedProducts = await page
  .locator('a[href*="/product/"]')
  .evaluateAll((links) => [
    ...new Set(links.map((link) => new URL(link.href).pathname)),
  ]);
const routes = [...coreRoutes, ...linkedProducts];
const pages = [];
const assetUrls = new Set();

for (const route of routes) {
  await page.goto(`${base}${route}`, {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  await page.waitForTimeout(500);
  const data = await page.evaluate(() => {
    const visible = (el) => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return (
        rect.width > 2 &&
        rect.height > 2 &&
        style.display !== "none" &&
        style.visibility !== "hidden"
      );
    };
    const backgrounds = [...document.querySelectorAll("*")]
      .filter(visible)
      .map((el) => getComputedStyle(el).backgroundImage)
      .filter((value) => value && value !== "none")
      .flatMap((value) =>
        [...value.matchAll(/url\(["']?([^"')]+)["']?\)/g)].map(
          (match) => match[1],
        ),
      );
    return {
      title: document.title,
      text: document.body.innerText,
      headings: [...document.querySelectorAll("h1,h2,h3,h4")]
        .filter(visible)
        .map((el) => ({
          tag: el.tagName.toLowerCase(),
          text: el.textContent.trim(),
          className: el.className,
        })),
      links: [...document.querySelectorAll("a[href]")]
        .filter(visible)
        .map((el) => ({ text: el.textContent.trim(), href: el.href })),
      images: [...document.images].filter(visible).map((img) => ({
        src: img.currentSrc || img.src,
        alt: img.alt,
        width: img.getBoundingClientRect().width,
        height: img.getBoundingClientRect().height,
      })),
      backgrounds,
      resources: performance
        .getEntriesByType("resource")
        .map((entry) => entry.name),
    };
  });
  pages.push({ route, ...data });
  for (const item of data.images) assetUrls.add(item.src);
  for (const item of data.backgrounds) assetUrls.add(item);
}
await browser.close();

const assets = [];
const usedNames = new Set();
for (const url of [...assetUrls].filter((value) => /^https:\/\//.test(value))) {
  try {
    const parsed = new URL(url);
    let name = decodeURIComponent(
      parsed.pathname.split("/").pop() || "asset",
    ).replace(/[^a-zA-Z0-9._-]+/g, "-");
    if (usedNames.has(name)) name = `${assets.length}-${name}`;
    usedNames.add(name);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    await writeFile(path.join(assetsDir, name), bytes);
    assets.push({ url, local: `/assets/${name}`, bytes: bytes.byteLength });
  } catch (error) {
    assets.push({
      url,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
await writeFile(
  path.join(outDir, "content.json"),
  JSON.stringify({ routes, pages, assets }, null, 2),
);
console.log(
  `Extracted ${pages.length} routes and downloaded ${assets.filter((item) => item.local).length} assets.`,
);
