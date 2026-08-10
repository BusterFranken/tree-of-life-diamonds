import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const base = "https://tree-of-life-diamonds-5b313b7b0a66bcc8a.webflow.io";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const catalog = {};

for (const collection of ["diamonds", "rings"]) {
  await page.goto(`${base}/${collection}`, {
    waitUntil: "networkidle",
    timeout: 60_000,
  });
  await page.waitForTimeout(800);
  catalog[collection] = await page
    .locator('a[href*="/product/"]')
    .evaluateAll((links) => {
      const seen = new Set();
      return links.flatMap((link) => {
        const pathname = new URL(link.href).pathname;
        if (seen.has(pathname)) return [];
        seen.add(pathname);
        const text = link.innerText
          .split("\n")
          .map((value) => value.trim())
          .filter(Boolean);
        const image = link.querySelector("img");
        return [
          {
            slug: decodeURIComponent(pathname.split("/").pop()),
            text,
            imageUrl: image?.currentSrc || image?.src || null,
          },
        ];
      });
    });
}
await browser.close();
await mkdir(path.resolve("src/data"), { recursive: true });
await writeFile(
  path.resolve("src/data/catalog.json"),
  JSON.stringify(catalog, null, 2),
);
console.log(
  `Saved ${catalog.diamonds.length} diamonds and ${catalog.rings.length} rings.`,
);
