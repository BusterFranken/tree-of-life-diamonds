# Source-Faithful Rendering Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the local Tree of Life Diamonds application pixel-identical to the authorized Webflow source in one pinned Chromium environment, except for narrowly documented clear source defects.

**Architecture:** A deterministic visual harness captures equivalent source and local route/state/viewport cases, masks only registered clear defects, and fails on every remaining pixel difference. The React presentation layer is then replaced page-family by page-family with source-faithful DOM and CSS while product, cart, and safe local form boundaries remain intact.

**Tech Stack:** Next.js 16, React 19, TypeScript, Playwright 1.62, Vitest 4, Node ESM scripts, Pixelmatch, PNGJS.

## Global Constraints

- Compare only in one pinned Playwright Chromium environment using `deviceScaleFactor: 1`, `colorScheme: "light"`, `locale: "en-US"`, `timezoneId: "UTC"`, fixed desktop/tablet/mobile viewports, `reducedMotion: "reduce"`, `scale: "css"`, disabled animations, hidden carets, and `document.fonts.ready`.
- A visual case passes only with `threshold: 0`, `maxDiffPixels: 0`, and no allowed difference ratio after registered masks are applied.
- Keep `src/data/catalog.json`, `src/data/products.ts`, `src/data/pages.ts`, and the cart provider as the local data and state boundaries.
- Do not execute the source Webflow runtime inside the local application or enable live payment, message, CRM, inventory, tax, or shipping side effects.
- Do not reproduce clear source defects. Mask only the exact defect rectangle listed in the exception registry and assert that the mask excludes neighboring UI.
- Do not use fixed page-height rules to make document dimensions match. Source-derived layout, typography, images, and breakpoints must determine layout.
- Do not claim cross-browser or cross-platform pixel identity. The completion claim applies only to the pinned capture protocol.

---

### Task 1: Establish deterministic visual-case contracts and image-diff primitives

**Files:**
- Create: `src/visual/types.ts`
- Create: `src/visual/manifest.ts`
- Create: `src/visual/exceptions.ts`
- Create: `src/visual/diff.ts`
- Create: `src/visual/diff.test.ts`
- Modify: `package.json`
- Modify: `package-lock.json`

**Interfaces:**
- Consumes: source base URL, local base URL, existing catalog routes from `src/data/products.ts`.
- Produces: `VisualCase`, `VisualMask`, `VisualDiffResult`, `buildVisualManifest()`, `maskForCase()`, and `comparePngBuffers()` for capture scripts and tests.

- [ ] **Step 1: Write the failing manifest and diff tests**

```ts
import { describe, expect, it } from "vitest";
import { comparePngBuffers } from "./diff";
import { buildVisualManifest } from "./manifest";

it("enumerates each source route at every pinned viewport", () => {
  const cases = buildVisualManifest();
  expect(cases).toContainEqual(
    expect.objectContaining({ route: "/", viewport: "desktop", state: "rest" }),
  );
  expect(new Set(cases.map((item) => `${item.route}:${item.viewport}:${item.state}`)).size)
    .toBe(cases.length);
});

it("reports a one-pixel unmasked mismatch with a zero threshold", () => {
  const result = comparePngBuffers(whitePng(), pixelAt(whitePng(), 0, 0, [0, 0, 0, 255]), []);
  expect(result.mismatchPixels).toBe(1);
  expect(result.passed).toBe(false);
});

it("masks only the registered defect rectangle", () => {
  const result = comparePngBuffers(whitePng(4, 1), pixelAt(whitePng(4, 1), 1, 0, [0, 0, 0, 255]), [{ x: 1, y: 0, width: 1, height: 1 }]);
  expect(result).toMatchObject({ mismatchPixels: 0, passed: true, maskedPixels: 1 });
});
```

- [ ] **Step 2: Run the focused tests and verify they fail because the visual modules do not exist**

Run: `npm test -- src/visual/diff.test.ts`

Expected: FAIL with module-resolution errors for `./diff` and `./manifest`.

- [ ] **Step 3: Add the deterministic contracts and strict Pixelmatch implementation**

```ts
export type ViewportName = "desktop" | "tablet" | "mobile";
export type VisualState = "rest" | "menu-open" | "cart-empty" | "cart-product" | "filter-open" | "gallery-next" | "accordion-open" | "invalid-form";

export interface VisualCase {
  id: string;
  route: string;
  viewport: ViewportName;
  state: VisualState;
}

export interface VisualMask {
  x: number;
  y: number;
  width: number;
  height: number;
  reason: "broken-source-product-media" | "broken-source-certificate";
}

export interface VisualDiffResult {
  passed: boolean;
  mismatchPixels: number;
  maskedPixels: number;
  width: number;
  height: number;
  diff: Buffer;
}
```

Install `pixelmatch`, `pngjs`, and the required TypeScript declarations. Implement `comparePngBuffers()` so it rejects unequal image dimensions before comparison, paints each exact registered mask into both decoded PNGs, and calls Pixelmatch with `{ threshold: 0, includeAA: true }`. Define the source route list as every editorial path plus every product slug from the local normalized catalog, and expose one case for each route/viewport/rest state plus explicit interaction cases on the routes that contain them.

- [ ] **Step 4: Run the focused tests and type check**

Run: `npm test -- src/visual/diff.test.ts && npm run typecheck`

Expected: all visual-contract tests pass and TypeScript exits 0.

- [ ] **Step 5: Commit the contract layer**

```bash
git add package.json package-lock.json src/visual
git commit -m "test: define strict visual diff contracts"
```

### Task 2: Build a reproducible source/local capture and report pipeline

**Files:**
- Create: `scripts/visual/capture.mjs`
- Create: `scripts/visual/report.mjs`
- Create: `scripts/visual/run.mjs`
- Create: `tests/visual-harness.spec.ts`
- Modify: `package.json`
- Modify: `.gitignore`
- Modify: `README.md`

**Interfaces:**
- Consumes: `buildVisualManifest()`, `maskForCase()`, `comparePngBuffers()`, `SOURCE_URL`, `LOCAL_URL`.
- Produces: `comparison-artifacts/visual/<run-id>/report.json`, source/local/overlay/diff PNGs, `comparison-artifacts/visual/latest/index.html`, and a nonzero exit code for any unmasked mismatch.

- [ ] **Step 1: Write failing harness tests for stable capture settings and report failure semantics**

```ts
test("visual harness waits for fonts and captures source and local with identical context settings", async () => {
  const result = await runVisualHarness({ cases: [homeRestCase], sourceBase: source.url, localBase: local.url });
  expect(result.cases[0].capture).toMatchObject({
    deviceScaleFactor: 1,
    colorScheme: "light",
    locale: "en-US",
    timezoneId: "UTC",
    animations: "disabled",
    fontsReady: true,
  });
});

test("visual harness exits nonzero and writes an inspectable diff for an unmasked mismatch", async () => {
  const result = await runVisualHarness({ cases: [intentionallyDifferentFixtureCase], sourceBase: source.url, localBase: local.url });
  expect(result.exitCode).toBe(1);
  expect(result.cases[0].artifacts.diff).toMatch(/\.png$/);
});
```

- [ ] **Step 2: Run the harness tests and verify they fail because the runner and artifact contracts do not exist**

Run: `npm run test:e2e -- tests/visual-harness.spec.ts`

Expected: FAIL with missing `runVisualHarness`/artifact implementation rather than a visual assertion pass.

- [ ] **Step 3: Implement matching browser contexts, stable states, and report generation**

```js
const contextOptions = {
  viewport,
  deviceScaleFactor: 1,
  colorScheme: "light",
  locale: "en-US",
  timezoneId: "UTC",
  reducedMotion: "reduce",
};

await page.goto(url, { waitUntil: "networkidle", timeout: 120_000 });
await page.evaluate(async () => document.fonts.ready);
await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}" });
await expect(page).toHaveScreenshot({ animations: "disabled", caret: "hide", scale: "css", maxDiffPixels: 0, threshold: 0 });
```

Implement state drivers using semantic source/local locator adapters. A state driver must return `skipped` with a recorded source reason when the source cannot expose the control; it must never silently omit the case. Store untracked run output below `comparison-artifacts/visual/runs/`, keep `comparison-artifacts/visual/latest/` as the browser-readable report, and add only generated run directories to `.gitignore` so checked-in legacy artifacts remain untouched. Add `npm run visual:check` and `npm run visual:report` scripts.

- [ ] **Step 4: Run the deterministic harness against one known divergent local page and verify it fails with artifacts**

Run: `SOURCE_URL=https://tree-of-life-diamonds-5b313b7b0a66bcc8a.webflow.io LOCAL_URL=http://127.0.0.1:3000 npm run visual:check -- --case home-desktop-rest`

Expected: nonzero exit, `mismatchPixels > 0`, and source/local/overlay/diff PNGs plus `report.json` for the case.

- [ ] **Step 5: Run existing quality checks and commit the harness**

Run: `npm run lint && npm run typecheck && npm test`

```bash
git add .gitignore README.md package.json scripts/visual tests/visual-harness.spec.ts
git commit -m "feat: add deterministic visual comparison harness"
```

### Task 3: Replace shared chrome with source-faithful markup and state styling

**Files:**
- Modify: `src/components/site-header.tsx`
- Modify: `src/components/site-footer.tsx`
- Modify: `src/components/cart-drawer.tsx`
- Modify: `src/components/smooth-scroll.tsx`
- Modify: `src/app/globals.css`
- Create: `tests/shared-chrome.visual.spec.ts`

**Interfaces:**
- Consumes: existing `useCart()` API, `Link`, existing local logo/icon assets, visual state drivers from Task 2.
- Produces: source-faithful header/menu/dropdown/cart/footer DOM hooks: `data-visual="header"`, `data-visual="mobile-menu"`, `data-visual="cart-drawer"`, and `data-visual="footer"`.

- [ ] **Step 1: Write failing shared-chrome visual cases**

```ts
for (const viewport of ["desktop", "tablet", "mobile"] as const) {
  test(`${viewport} resting header matches the source`, async ({ page }) => {
    await expectVisualCase(page, { route: "/", viewport, state: "rest" });
  });
}

test("desktop jewellery hover state matches the source", async ({ page }) => {
  await expectVisualCase(page, { route: "/", viewport: "desktop", state: "menu-open" });
});

test("mobile navigation and empty cart match their corresponding source states", async ({ page }) => {
  await expectVisualCase(page, { route: "/", viewport: "mobile", state: "cart-empty" });
});
```

- [ ] **Step 2: Run the focused chrome cases and record the expected strict-diff failures**

Run: `npm run test:e2e -- tests/shared-chrome.visual.spec.ts`

Expected: FAIL with generated reports identifying the header/menu/cart/footer mismatch regions.

- [ ] **Step 3: Translate source chrome structure and remove screenshot-height compensation that touches shared components**

Use the fresh source capture’s generated class/style catalogue to translate the navbar, dropdown, cart container, footer grid, white/black logo switching, and scroll-opacity curve into local semantic markup. Keep Escape focus recovery as a local accessibility improvement only if it does not alter captured visible state. Match source font, letter-spacing, casing, grid tracks, padding, z-index, hover delay, and viewport breakpoints; remove only the fixed-height rules that were compensating for these components.

- [ ] **Step 4: Run focused visual cases and behavioral regressions**

Run: `npm run test:e2e -- tests/shared-chrome.visual.spec.ts tests/fidelity.spec.ts tests/commerce.spec.ts`

Expected: strict visual cases pass outside registered masks; header/cart behavior tests remain green.

- [ ] **Step 5: Commit the shared chrome translation**

```bash
git add src/components/site-header.tsx src/components/site-footer.tsx src/components/cart-drawer.tsx src/components/smooth-scroll.tsx src/app/globals.css tests/shared-chrome.visual.spec.ts
git commit -m "feat: match source shared chrome presentation"
```

### Task 4: Translate the home and editorial presentation families from source structure

**Files:**
- Modify: `src/app/page.tsx`
- Modify: `src/app/[page]/page.tsx`
- Modify: `src/components/about-page.tsx`
- Modify: `src/components/diamonds-good-page.tsx`
- Modify: `src/components/terms-page.tsx`
- Modify: `src/app/globals.css`
- Create: `tests/editorial.visual.spec.ts`

**Interfaces:**
- Consumes: `src/data/pages.ts`, source/layout tokens produced by Task 2, local public assets.
- Produces: source-equivalent page-family section hooks: `data-visual="hero"`, `data-visual="story"`, `data-visual="editorial-media"`, `data-visual="feature-grid"`, and `data-visual="testimonial"`.

- [ ] **Step 1: Write failing visual tests for home and each editorial route family**

```ts
const routes = ["/", "/4cs", "/about", "/bespoke", "/diamonds-do-good", "/unearthed-marvels", "/code-of-origine", "/real-rare-and-responsable", "/terms-and-conditions"];

for (const route of routes) {
  for (const viewport of ["desktop", "tablet", "mobile"] as const) {
    test(`${route} ${viewport} matches source presentation`, async ({ page }) => {
      await expectVisualCase(page, { route, viewport, state: "rest" });
    });
  }
}
```

- [ ] **Step 2: Run the editorial cases and classify each mismatch before editing code**

Run: `npm run test:e2e -- tests/editorial.visual.spec.ts`

Expected: FAIL with a report that assigns every mismatch to source content, layout geometry, typography, image crop, or breakpoint behavior. Do not edit presentation code before saving this report.

- [ ] **Step 3: Translate sections from the source DOM/CSS and eliminate all editorial page-height overrides**

Rebuild the home hero, story sequence, sliders/tracks, quote separator, special grid, testimonials, About sections, and generic editorial templates so natural content flow creates the source geometry. Reuse exact source text and locally stored assets. For every source media block, match intrinsic dimensions, `object-fit`, `object-position`, and responsive crop. Remove `.home-*`, `.about-*`, and editorial `min-height`/fixed-height screenshot compensation only after the replacement layout reproduces its captured source region.

- [ ] **Step 4: Run the full editorial visual and route smoke suites**

Run: `npm run test:e2e -- tests/editorial.visual.spec.ts tests/site-smoke.spec.ts`

Expected: all editorial rest-state cases pass strict comparison outside masks and no route has horizontal overflow.

- [ ] **Step 5: Commit the editorial translation**

```bash
git add src/app/page.tsx src/app/[page]/page.tsx src/components/about-page.tsx src/components/diamonds-good-page.tsx src/components/terms-page.tsx src/app/globals.css tests/editorial.visual.spec.ts
git commit -m "feat: match source editorial page presentation"
```

### Task 5: Translate catalogue and product presentation while retaining catalog/cart data boundaries

**Files:**
- Modify: `src/components/product-card.tsx`
- Modify: `src/components/diamond-collection.tsx`
- Modify: `src/components/product-gallery.tsx`
- Modify: `src/components/product-purchase.tsx`
- Modify: `src/app/rings/page.tsx`
- Modify: `src/app/diamonds/page.tsx`
- Modify: `src/app/product/[slug]/page.tsx`
- Modify: `src/data/products.ts`
- Modify: `src/app/globals.css`
- Create: `tests/catalogue.visual.spec.ts`
- Create: `src/data/products.visual.test.ts`

**Interfaces:**
- Consumes: typed `Product` normalization, `useCart()` methods, Task 1 product route manifest, Task 2 product-media exception masks.
- Produces: source-faithful collection/product DOM hooks: `data-visual="collection-grid"`, `data-visual="product-card"`, `data-visual="product-gallery"`, `data-visual="purchase-form"`, and `data-visual="filter-panel"`.

- [ ] **Step 1: Write failing catalogue data and visual tests**

```ts
it("maps every non-defective source product image to an exact local asset", () => {
  for (const product of products.filter((item) => !item.isKnownBrokenSourceMedia)) {
    expect(product.image).toMatch(/^\/assets\//);
  }
});

test("diamond collection filter state matches the source result density", async ({ page }) => {
  await expectVisualCase(page, { route: "/diamonds", viewport: "mobile", state: "filter-open" });
});

test("ring product gallery next state matches the source-observable state", async ({ page }) => {
  await expectVisualCase(page, { route: "/product/solitair-glad-fijn", viewport: "desktop", state: "gallery-next" });
});
```

- [ ] **Step 2: Run the targeted tests and verify the current card/grid/gallery states fail**

Run: `npm test -- src/data/products.visual.test.ts && npm run test:e2e -- tests/catalogue.visual.spec.ts`

Expected: source/local visual mismatches are recorded for collections and products; known broken source media is represented only by the narrow exception registry.

- [ ] **Step 3: Rebuild grids, cards, filters, galleries, and product detail layout from source geometry**

Use source-derived product card DOM, Swiper-equivalent track dimensions, card spacing, filter panel structure, gallery placement, typography, and purchase layout. Preserve the local cart API and selected ring-size identity. Correct product mapping only when the source asset is valid; represent broken source media with `isKnownBrokenSourceMedia` and its registered mask rather than replacing an unrelated valid local asset. Match source filter output from the source state driver rather than hard-coding a result count.

- [ ] **Step 4: Run all catalogue/product visual and commerce regression tests**

Run: `npm test -- src/data/products.test.ts src/data/products.visual.test.ts && npm run test:e2e -- tests/catalogue.visual.spec.ts tests/commerce.spec.ts`

Expected: rest, filter, gallery, accordion, and cart-product cases pass strict visual comparison outside masks; cart persistence and quantity boundary tests stay green.

- [ ] **Step 5: Commit the catalogue/product translation**

```bash
git add src/components/product-card.tsx src/components/diamond-collection.tsx src/components/product-gallery.tsx src/components/product-purchase.tsx src/app/rings/page.tsx src/app/diamonds/page.tsx src/app/product/[slug]/page.tsx src/data/products.ts src/app/globals.css tests/catalogue.visual.spec.ts src/data/products.visual.test.ts
git commit -m "feat: match source catalogue and product presentation"
```

### Task 6: Translate checkout, quotation, contact, and newsletter presentation without enabling source side effects

**Files:**
- Modify: `src/components/checkout-form.tsx`
- Modify: `src/components/quotation-page.tsx`
- Modify: `src/components/contact-form.tsx`
- Modify: `src/app/checkout/page.tsx`
- Modify: `src/app/request-for-quotation/page.tsx`
- Modify: `src/app/[page]/page.tsx`
- Modify: `src/components/site-footer.tsx`
- Modify: `src/app/globals.css`
- Create: `tests/forms.visual.spec.ts`

**Interfaces:**
- Consumes: existing local validation handlers and cart state.
- Produces: source-faithful form field, error, success-copy, summary, and footer-newsletter visual states while retaining the existing no-network-write contract.

- [ ] **Step 1: Write failing visual cases for resting and invalid form states**

```ts
for (const route of ["/contact", "/checkout", "/request-for-quotation"]) {
  test(`${route} invalid form state matches source-visible UI`, async ({ page }) => {
    await expectVisualCase(page, { route, viewport: "desktop", state: "invalid-form" });
  });
}

test("newsletter invalid state matches source form presentation without making a network request", async ({ page }) => {
  await expectVisualCase(page, { route: "/", viewport: "desktop", state: "invalid-form" });
  await expectNoNetworkWrite(page);
});
```

- [ ] **Step 2: Run the focused form visual tests and capture baseline failures**

Run: `npm run test:e2e -- tests/forms.visual.spec.ts tests/forms.spec.ts`

Expected: visual assertions fail before markup/CSS translation; existing no-write tests continue to pass.

- [ ] **Step 3: Translate source form structure and styling while preserving safe submit boundaries**

Match source form layout, labels, fields, controls, validation presentation, cart summary spacing, footer newsletter, and responsive grid behavior. Keep semantic local email validation and explicit safe-demo success feedback; mask no form region because no source form defect is approved. Ensure handlers neither call `fetch` nor submit a live provider request.

- [ ] **Step 4: Run form visual and behavior tests**

Run: `npm run test:e2e -- tests/forms.visual.spec.ts tests/forms.spec.ts tests/commerce.spec.ts`

Expected: form capture cases pass strict comparison and all local safe-submission assertions pass.

- [ ] **Step 5: Commit the form presentation translation**

```bash
git add src/components/checkout-form.tsx src/components/quotation-page.tsx src/components/contact-form.tsx src/app/checkout/page.tsx src/app/request-for-quotation/page.tsx src/app/[page]/page.tsx src/components/site-footer.tsx src/app/globals.css tests/forms.visual.spec.ts
git commit -m "feat: match source form presentation safely"
```

### Task 7: Enforce the full strict fidelity gate and publish review artifacts

**Files:**
- Modify: `scripts/visual/run.mjs`
- Modify: `scripts/visual/report.mjs`
- Modify: `README.md`
- Modify: `package.json`
- Modify: `tests/site-smoke.spec.ts`
- Create: `tests/full-fidelity.visual.spec.ts`

**Interfaces:**
- Consumes: full manifest, capture harness, exception registry, translated page families.
- Produces: a single `npm run visual:check` command, a browser-readable latest report, and a failure summary ranked by unmasked mismatch pixels.

- [ ] **Step 1: Write the failing complete-coverage gate**

```ts
test("every manifest case is captured, compared, and has zero unmasked mismatch pixels", async () => {
  const report = await runVisualHarness({ sourceBase: SOURCE_URL, localBase: LOCAL_URL });
  expect(report.skipped).toEqual([]);
  expect(report.cases.filter((item) => item.diff.mismatchPixels !== 0)).toEqual([]);
  expect(report.cases.every((item) => item.artifacts.source && item.artifacts.local && item.artifacts.overlay && item.artifacts.diff)).toBe(true);
});
```

- [ ] **Step 2: Run the complete gate and verify it fails until every page family is translated**

Run: `SOURCE_URL=https://tree-of-life-diamonds-5b313b7b0a66bcc8a.webflow.io LOCAL_URL=http://127.0.0.1:3000 npm run test:e2e -- tests/full-fidelity.visual.spec.ts`

Expected: FAIL with a nonempty ranked mismatch report before the final remaining differences are fixed.

- [ ] **Step 3: Add the final command and report metadata**

Make `visual:check` refresh the source capture, calculate a content hash for each source case, fail if a reference changed during a run, and save run timestamp, Playwright version, Chromium revision, context options, masks, mismatch counts, and artifact paths. Make `visual:report` open/build `comparison-artifacts/visual/latest/index.html` with source/local/overlay/diff views and direct links to the exception reason for each mask.

- [ ] **Step 4: Run all final validation commands on a production build**

Run:

```bash
npm run format
npm run lint
npm run typecheck
npm test
npm run build
npm run test:e2e
SOURCE_URL=https://tree-of-life-diamonds-5b313b7b0a66bcc8a.webflow.io LOCAL_URL=http://127.0.0.1:3000 npm run visual:check
```

Expected: every command exits 0; the visual report contains all manifest cases and zero unmasked mismatch pixels.

- [ ] **Step 5: Commit the fidelity gate and documentation**

```bash
git add package.json scripts/visual README.md tests/full-fidelity.visual.spec.ts tests/site-smoke.spec.ts
git commit -m "test: enforce source-faithful visual gate"
```

## Plan self-review

- Design coverage: Tasks 1–2 implement deterministic captures, defect masks, strict diffs, reports, and source-drift detection. Tasks 3–6 translate all presentation families while retaining local data/cart/safe form boundaries. Task 7 enforces the complete gate and verifies every required quality command.
- Scope: the work is split into independently verifiable harness, chrome, editorial, catalogue/product, form, and final-gate deliverables; none requires unrelated application changes.
- Interface consistency: Task 1 exports the types/functions consumed by Task 2; Task 2 produces `expectVisualCase`/report artifacts consumed by Tasks 3–7; every page-family task produces hooks and visual cases required by Task 7.
- Placeholder scan: this plan contains no unassigned implementation steps or ambiguous completion criteria.
