import { chromium } from "@playwright/test";
import { writeFile } from "node:fs/promises";

const bases = {
  source: "https://tree-of-life-diamonds-5b313b7b0a66bcc8a.webflow.io",
  local: "http://127.0.0.1:3000",
};

const viewports = [
  { name: "desktop", width: 1440, height: 1000 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "mobile", width: 390, height: 844 },
];

const browser = await chromium.launch({ headless: true });
const results = [];

for (const [site, base] of Object.entries(bases)) {
  for (const viewport of viewports) {
    const page = await browser.newPage({ viewport });
    await page.goto(base, { waitUntil: "networkidle", timeout: 120_000 });
    await page.evaluate(async () => document.fonts.ready);
    const snapshot = await page.evaluate(() => {
      const element = (selector, text) => {
        const candidates = [...document.querySelectorAll(selector)];
        return candidates.find(
          (candidate) => candidate.textContent?.trim() === text,
        );
      };
      const read = (node) => {
        if (!node) return null;
        const rect = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return {
          tag: node.tagName,
          className: node.className,
          x: rect.x,
          y: rect.y + scrollY,
          width: rect.width,
          height: rect.height,
          display: style.display,
          position: style.position,
          padding: style.padding,
          margin: style.margin,
          gap: style.gap,
          fontFamily: style.fontFamily,
          fontSize: style.fontSize,
          lineHeight: style.lineHeight,
          objectFit: style.objectFit,
          objectPosition: style.objectPosition,
          backgroundPosition: style.backgroundPosition,
          backgroundSize: style.backgroundSize,
        };
      };
      const readText = (node) => {
        if (!node) return null;
        const textNode = [...node.childNodes].find(
          (child) =>
            child.nodeType === Node.TEXT_NODE && child.textContent?.trim(),
        );
        if (!textNode) return null;
        const range = document.createRange();
        range.selectNodeContents(textNode);
        const rect = range.getBoundingClientRect();
        const style = getComputedStyle(node);
        return {
          x: rect.x,
          y: rect.y + scrollY,
          width: rect.width,
          height: rect.height,
          fontSize: style.fontSize,
          lineHeight: style.lineHeight,
        };
      };
      const ancestry = (node, depth = 5) => {
        const output = [];
        let current = node;
        for (let index = 0; current && index < depth; index += 1) {
          output.push(read(current));
          current = current.parentElement;
        }
        return output;
      };

      const diamondHeading = element("h1,h2,h3", "Diamonds");
      const ringHeading = element("h1,h2,h3", "Rings");
      const specialHeading = [...document.querySelectorAll("h2")].find((node) =>
        node.textContent?.includes("makes us special"),
      );
      const testimonialHeading = [...document.querySelectorAll("h2")].find(
        (node) => node.textContent?.includes("customers"),
      );
      const firstDiamondImage = document.querySelector(
        'a[href*="K75400046"] img',
      );
      const firstRingImage = document.querySelector(
        'a[href*="solitair-glad-fijn"] img',
      );
      const hero = document.querySelector("h1");
      const heroImage = [...document.images].find((image) =>
        image.currentSrc.includes("header-brilliance"),
      );
      const storyIntro = [...document.querySelectorAll("h2")].find((node) =>
        node.textContent?.includes("Each tree of life"),
      );
      const firstStory = [...document.querySelectorAll("h1,h2,h3")].find(
        (node) => node.textContent?.trim() === "Unhearted marvels",
      );
      const firstStoryImage = firstStory
        ?.closest("article,.about-wrapper")
        ?.querySelector("img");
      const deepestContaining = (text) =>
        [...document.querySelectorAll("*")]
          .filter((node) => {
            const rect = node.getBoundingClientRect();
            return (
              node.textContent?.includes(text) &&
              rect.width > 0 &&
              rect.height > 0 &&
              getComputedStyle(node).display !== "none"
            );
          })
          .sort(
            (left, right) =>
              left.querySelectorAll("*").length -
              right.querySelectorAll("*").length,
          )[0];
      const quote = deepestContaining("De eer is de");
      const firstFeature = [...document.querySelectorAll("h3")].find(
        (node) => node.textContent?.trim() === "Tree of life diamonds",
      );
      const firstTestimonial = deepestContaining("Lorem Ipsum is simply");
      const firstDiamondTitle = deepestContaining("K75400046");
      const firstRingTitle = deepestContaining("Solitair glad / fijn");
      const firstDiamondMeta = deepestContaining("Carat: 1.06");
      const firstDiamondPrice = deepestContaining("8.415,00");
      const collectionLinks = [...document.querySelectorAll("a")].filter(
        (node) =>
          node.textContent?.trim().toUpperCase().startsWith("VIEW COLLECTION"),
      );
      return {
        scrollHeight: document.documentElement.scrollHeight,
        hero: ancestry(hero, 4),
        heroImage: ancestry(heroImage, 4),
        storyIntro: ancestry(storyIntro, 4),
        firstStory: ancestry(firstStory, 6),
        firstStoryImage: ancestry(firstStoryImage, 4),
        diamondHeading: ancestry(diamondHeading, 5),
        firstDiamondImage: ancestry(firstDiamondImage, 6),
        firstDiamondTitle: ancestry(firstDiamondTitle, 5),
        firstDiamondMeta: ancestry(firstDiamondMeta, 4),
        firstDiamondPrice: ancestry(firstDiamondPrice, 4),
        diamondCollectionLink: ancestry(collectionLinks[0], 4),
        ringHeading: ancestry(ringHeading, 5),
        firstRingImage: ancestry(firstRingImage, 6),
        firstRingTitle: ancestry(firstRingTitle, 5),
        ringCollectionLink: ancestry(collectionLinks[1], 4),
        quote: ancestry(quote, 4),
        quoteText: readText(quote),
        specialHeading: ancestry(specialHeading, 5),
        firstFeature: ancestry(firstFeature, 5),
        testimonialHeading: ancestry(testimonialHeading, 5),
        firstTestimonial: ancestry(firstTestimonial, 5),
        firstTestimonialText: readText(firstTestimonial),
      };
    });
    results.push({ site, viewport: viewport.name, ...snapshot });
    await page.close();
  }
}

await browser.close();
const output = new URL(
  "../comparison-artifacts/detailed/home-geometry.json",
  import.meta.url,
);
await writeFile(output, `${JSON.stringify(results, null, 2)}\n`);
console.log(`Saved home geometry comparison to ${output.pathname}`);
