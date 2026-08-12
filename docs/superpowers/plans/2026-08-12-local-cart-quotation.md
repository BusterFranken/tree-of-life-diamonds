# Local Cart and Quotation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the mirrored Webflow Commerce dependency with a source-shaped persistent local cart and a quotation-only flow that emails `vuurvogel33@gmail.com` through Resend and explicitly promises personal contact from a diamond expert.

**Architecture:** Keep captured HTML and CSS as the presentation layer. Generate a trusted local catalogue from the captured product pages, install an early plain-JavaScript commerce adapter into every captured route, and extend the dependency-free mirror server with one validated `POST /api/quotation` boundary plus a canonical checkout redirect. Browser state contains only product slugs, quantities, and ring sizes; the server resolves all display facts and prices independently before email delivery.

**Tech Stack:** Node.js ESM and native HTTP/fetch APIs, captured Webflow HTML/CSS, plain browser JavaScript, JSON, Playwright, Vitest, Resend REST API, Prettier, ESLint, TypeScript.

## Global Constraints

- Preserve the captured Webflow HTML/CSS presentation, responsive behavior, class names, fonts, images, spacing, breakpoints, transitions, and existing success/error states.
- Do not process payments, collect card details or full shipping addresses, place binding orders, or emulate Webflow Commerce APIs.
- Persist cart lines under the versioned key `tree-of-life-cart-v1`; stored lines contain only `slug`, integer `quantity`, and optional displayed ring `size`.
- Quantities are integers from 1 through 20; ring sizes must be one of the captured labels 47 through 58 for that product.
- Clear the cart only after `POST /api/quotation` returns confirmed success; retain cart and entered fields on every failure.
- `/request-for-quotation` is canonical; `GET` and `HEAD /checkout` redirect there, and no payment/card UI is reachable from the mirror flow.
- The quotation form contains required first name, email, phone number, and residence plus an optional message; it shows listed prices and an estimated total pending expert confirmation.
- Successful copy must clearly mean: `Thank you for your request. One of our diamond experts will contact you personally shortly to discuss your selection and prepare your quotation.`
- Send quotation email to `vuurvogel33@gmail.com` through server-side Resend configuration, with the customer's email as `Reply-To`; never expose credentials to browser code or committed files.
- Direct Resend REST requests use `POST https://api.resend.com/emails`, `Authorization: Bearer <key>`, `Content-Type: application/json`, a nonempty `User-Agent`, request field `replyTo`, and an `Idempotency-Key` no longer than 256 characters.
- The Resend test domain can send only to the Resend account owner's email; arbitrary recipients require a verified sender domain.
- Do not rely on an undocumented Resend error JSON shape; handle non-2xx responses by status and bounded diagnostic text.
- Validate and recalculate every product, size, quantity, line estimate, and total from the server-side local catalogue.
- Accept only same-origin `application/json` requests no larger than 32 KiB; apply strict field limits, HTML escaping, an empty honeypot, and an in-memory limit of 5 accepted attempts per remote address per 10 minutes.
- Do not persist quotation personal data or log full customer-controlled content.
- Do not reintroduce Webflow badges or visible Webflow branding; do not use screenshot masks or accept unexplained visual differences.
- Preserve unrelated user changes, especially the existing unstaged `tsconfig.tsbuildinfo`; stage explicit task-owned paths only.
- Follow strict RED → verify RED → GREEN → verify GREEN → refactor for every behavior change. Each task ends in its own commit and detached review.
- Live mirror acquisition is currently expected to capture all 125 routes but exit nonzero with the same 9 honest unresolved shared-runtime sink diagnostics; new failures or changed categories are blockers.

---

## File Structure

### New production files

- `scripts/mirror/local-commerce-catalog.mjs` — derive, validate, load, and resolve the trusted mirror commerce catalogue.
- `scripts/mirror/install-local-commerce.mjs` — write generated local commerce assets and inject the early adapter reference repeatably into captured HTML.
- `scripts/mirror/client/local-commerce.js` — early browser adapter for Webflow-request suppression, cart storage/rendering, drawer controls, and quotation UI/submission.
- `scripts/mirror/quotation.mjs` — validate quotation requests, enforce abuse controls, build escaped email, and call Resend.
- `mirror/site/local-commerce/catalog.json` — generated trusted product catalogue served to browser and loaded by the server.
- `mirror/site/local-commerce/local-commerce.js` — generated copy of the committed browser adapter.

### New test/config files

- `tests/local-commerce-catalog.spec.ts` — catalogue extraction, uniqueness, price, option, and hostile-line resolution tests.
- `tests/mirror-commerce.spec.ts` — real captured-page cart and quotation browser flows against an ephemeral mirror server.
- `tests/quotation-api.spec.ts` — real HTTP quotation boundary with an injected deterministic mail transport.
- `playwright.mirror-commerce.config.ts` — mirror-only Playwright configuration without the unrelated Next web server.

### Modified files

- `scripts/mirror/acquire.mjs` — generate and install local commerce artifacts after source rewriting while retaining acquisition diagnostics.
- `scripts/mirror/serve.mjs` — add the quotation endpoint, configured Resend boundary, and checkout redirect without weakening static-file containment.
- `tests/mirror-acquire.spec.ts` — prove generated catalogue/adapter installation is repeatable and raw-text-safe.
- `tests/mirror-serve.spec.ts` — prove redirect/API routing coexists with byte-identical static serving and traversal rejection.
- `scripts/mirror/verify.mjs` and `tests/mirror-verify.spec.ts` — require the installed adapter to prevent the former passive Webflow CSRF network request instead of accepting it during final mirror verification.
- `package.json` — add deterministic mirror-commerce and visual-review commands.
- `README.md` — document the local cart, quotation-only behavior, Resend environment, sender-domain restriction, and test/live-send distinction.
- `mirror/manifest.json`, `mirror/verification.json`, and captured `mirror/site/**/*.html` — regenerated artifacts committed only after the bounded live audits described below.

---

### Task 1: Trusted Local Commerce Catalogue

**Files:**

- Create: `scripts/mirror/local-commerce-catalog.mjs`
- Create: `tests/local-commerce-catalog.spec.ts`
- Modify: `scripts/mirror/acquire.mjs`
- Modify: `tests/mirror-acquire.spec.ts`
- Generate: `mirror/site/local-commerce/catalog.json`

**Interfaces:**

- Consumes: `src/data/catalog.json`; rewritten `mirror/site/product/<slug>/index.html`; the asset records already present in `mirror/manifest.json`/the acquisition pipeline.
- Produces:

```js
export const CART_STORAGE_KEY = "tree-of-life-cart-v1";
export const MAX_CART_QUANTITY = 20;

export function buildLocalCommerceCatalog({
  sourceCatalog,
  productHtmlBySlug,
  assetsBySourceUrl,
})

export async function loadLocalCommerceCatalog({ filePath })

export function normalizeCartLine(value, productsBySlug)

export function resolveCartLines(catalog, values)

export function formatEuro(cents)
```

`buildLocalCommerceCatalog` returns this JSON-compatible shape:

```js
{
  version: 1,
  products: [
    {
      slug: "K75400046",
      productId: "68ed7c41368aff93ec8f611f",
      skuId: "68ed7c41368aff93ec8f6178",
      kind: "diamond",
      name: "1.06 Carat Round Diamond",
      priceLabel: "€ 8.415,00",
      priceCents: 841500,
      imagePath: "/assets/15f87bee61fbe51aea8521dba5a451b3a4543e4733bf46d454c3d489547ba4b4.png",
      sizes: [],
    },
  ],
}
```

Ring records contain the same fields and `sizes: ["47", ..., "58"]`. The builder identifies the one current-product form by locating `#add-diamond` and its ancestor `form[data-node-type="commerce-add-to-cart-form"]`; it must not confuse the 100+ hidden product/popup forms for the current route. It resolves the local image by exact source asset URL, not by basename guessing.

- [ ] **Step 1: Write focused failing catalogue tests**

Create fixtures with one diamond page, one ring page, exact source asset records, a forged browser line, duplicate lines, invalid sizes, and malformed quantities. The observable tests must assert:

```ts
expect(catalog.products).toEqual([
  expect.objectContaining({
    slug: "K75400046",
    productId: "product-diamond",
    skuId: "sku-diamond",
    priceCents: 841_500,
    sizes: [],
  }),
  expect.objectContaining({
    slug: "solitair-glad-fijn",
    productId: "product-ring",
    skuId: "sku-ring",
    priceCents: 77_500,
    sizes: [
      "47",
      "48",
      "49",
      "50",
      "51",
      "52",
      "53",
      "54",
      "55",
      "56",
      "57",
      "58",
    ],
  }),
]);

expect(
  resolveCartLines(catalog, [
    { slug: "K75400046", quantity: 1, name: "FORGED", priceCents: 1 },
    { slug: "K75400046", quantity: 2 },
  ]),
).toMatchObject({
  lines: [{ slug: "K75400046", quantity: 3, unitPriceCents: 841_500 }],
  totalCents: 2_524_500,
});
```

Separate cases assert unknown slugs are rejected, invalid ring sizes are rejected, different valid ring sizes remain separate, duplicate equal variants combine, quantity totals clamp at 20, and corrupt catalogue structure throws instead of silently loading.

- [ ] **Step 2: Run the focused tests and capture RED**

Run:

```bash
npx playwright test -c playwright.config.ts tests/local-commerce-catalog.spec.ts
```

Expected: FAIL because `scripts/mirror/local-commerce-catalog.mjs` does not exist. Record the exact failing count and reason in the task report before production edits.

- [ ] **Step 3: Implement the minimal catalogue module**

Implement strict parsing helpers. European prices are parsed by removing non-digits from the captured label; empty or unsafe-integer results throw. `normalizeCartLine` accepts only plain objects with a known slug, an integer quantity 1–20, and—only for rings—a size listed on that record. `resolveCartLines` merges by `${slug}:${size ?? "default"}`, resolves canonical product fields, caps the merged quantity at 20, and returns `{ lines, count, totalCents }`.

Use bounded markup extraction that scopes to the current form and exact quoted attributes. A missing/duplicate current form, product/SKU ID, source asset mapping, name, price, or expected ring option list is an explicit build failure.

- [ ] **Step 4: Run the focused tests and verify GREEN**

Run the same command. Expected: all catalogue tests pass with no warnings.

- [ ] **Step 5: Test acquisition integration before changing acquisition**

Extend the existing local-HTTP fixture in `tests/mirror-acquire.spec.ts` so the captured routes include the diamond/ring product forms. Assert acquisition writes `site/local-commerce/catalog.json`, that all catalogue image paths exist beneath the fixture site root, and that a malformed product page makes `manifest.complete` false with a typed local-commerce diagnostic rather than leaving a stale catalogue.

- [ ] **Step 6: Run acquisition tests and capture RED**

Run:

```bash
npm run test:e2e -- tests/mirror-acquire.spec.ts
```

Expected: existing acquisition cases pass and the new generated-catalogue cases fail because `acquireMirror` does not build the catalogue.

- [ ] **Step 7: Integrate catalogue generation into acquisition**

After rewritten routes and their asset graphs are complete, call `buildLocalCommerceCatalog`, write `site/local-commerce/catalog.json` atomically through the existing contained-path guard, and append a failure shaped as `{ type: "local-commerce", route, url, message }` on derivation failure. A clean acquisition must not report complete when catalogue generation fails.

- [ ] **Step 8: Verify Task 1 and commit**

Run:

```bash
npm run test:e2e -- tests/local-commerce-catalog.spec.ts tests/mirror-acquire.spec.ts
npm run lint
npm run typecheck
npx prettier --check scripts/mirror/local-commerce-catalog.mjs tests/local-commerce-catalog.spec.ts scripts/mirror/acquire.mjs tests/mirror-acquire.spec.ts
git diff --check
```

Generate the current catalogue from the committed mirror without performing a live email action. Confirm 110 unique records, 100 diamonds, 10 rings, all image files present, and all 10 rings exposing sizes 47–58. Stage only Task 1 paths and commit:

```bash
git commit -m "feat: generate trusted mirror commerce catalog"
```

---

### Task 2: Source-Shaped Persistent Local Cart

**Files:**

- Create: `scripts/mirror/install-local-commerce.mjs`
- Create: `scripts/mirror/client/local-commerce.js`
- Create: `tests/mirror-commerce.spec.ts`
- Create: `playwright.mirror-commerce.config.ts`
- Modify: `scripts/mirror/acquire.mjs`
- Modify: `tests/mirror-acquire.spec.ts`
- Generate: `mirror/site/local-commerce/local-commerce.js`
- Generate: captured `mirror/site/**/*.html`

**Interfaces:**

- Consumes: `/local-commerce/catalog.json` from Task 1 and the captured selectors listed below.
- Produces:

```js
export async function installLocalCommerce({ siteRoot, routes, clientSourcePath })
```

The classic browser script exposes only a small test/operations surface:

```js
window.TreeOfLifeLocalCommerce = {
  ready, // Promise resolved after catalogue load and DOM initialization
  readCart, // () => Array<{slug, quantity, size?}>
  clearCart, // () => void
};
```

Binding selectors:

```js
const SELECTORS = {
  addForm: 'form[data-node-type="commerce-add-to-cart-form"]',
  addButton: '[data-node-type="commerce-add-to-cart-button"]',
  option: 'select[data-node-type="commerce-add-to-cart-option-select"]',
  addQuantity: '[name="commerce-add-to-cart-quantity-input"]',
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
```

- [ ] **Step 1: Write installer RED tests**

Add acquisition fixture assertions that every HTML route receives exactly one root-relative script immediately after its opening `<head>`:

```html
<script
  src="/local-commerce/local-commerce.js"
  data-local-commerce="true"
></script>
```

Assert script/style/textarea/title bodies containing lookalike strings remain byte-for-byte intact, installation is idempotent, and the generated browser file equals the committed client source. The script must precede the captured Webflow runtime.

- [ ] **Step 2: Run installer tests and verify RED**

Run `npm run test:e2e -- tests/mirror-acquire.spec.ts`. Expected: only the new installer cases fail because no installer exists.

- [ ] **Step 3: Implement the installer and empty bootstrap contract**

Implement tag-aware injection that never applies a whole-document regex across raw-text bodies. Copy `scripts/mirror/client/local-commerce.js` to the contained target and inject the exact tag once per route. Initially the client file may contain the early bootstrap/event wiring required by the first browser test in Step 4; it must not claim cart behavior until those tests drive it.

- [ ] **Step 4: Write real browser cart tests before cart behavior**

Create a mirror-only Playwright config with `testDir: "./tests"`, `testMatch: ["mirror-commerce.spec.ts", "quotation-api.spec.ts"]`, `fullyParallel: false`, Chromium Desktop Chrome, and no global `webServer`. The test file starts `createMirrorServer` on an ephemeral loopback port, opens real committed captured pages, and resets `tree-of-life-cart-v1` per test.

Write separate tests that name and catch these regressions:

- Diamond `K75400046` adds without an alert and opens the existing dialog.
- Ring `solitair-glad-fijn` refuses an empty size using the captured add-error container, then adds size `50`.
- Same slug/size combines; different ring sizes remain separate.
- Quantity edits clamp to 1–20; clearing an input does not delete a line and blur restores the canonical value.
- Remove updates subtotal/count and reveals the captured `No items found.` state.
- Cart persists after reload and a new page in the same persistent browser context.
- Corrupt storage and forged display/price fields resolve only to canonical catalogue data.
- Drawer opens/closes via opener, close control, backdrop, and Escape; focus enters the dialog and returns to the opener.
- At 390×844, the same source-shaped drawer state remains usable and does not introduce horizontal overflow.
- Browser request audit observes no network request whose path is `/.wf_graphql/csrf`, `/checkout`, or another Webflow Commerce/payment endpoint during add/update/remove.
- Cart CTA text is `Request quotation` and its href is `/request-for-quotation`.

Use hand-derived expected totals: one `K75400046` is `€ 8.415,00`; quantity two is `€ 16.830,00`; `solitair-glad-fijn` is `€ 775,00`.

- [ ] **Step 5: Run browser tests and capture RED**

Run:

```bash
npx playwright test -c playwright.mirror-commerce.config.ts tests/mirror-commerce.spec.ts
```

Expected: installer/bootstrap tests may pass, while cart tests fail because the client does not yet own Webflow commerce/cart rendering. Record the exact split.

- [ ] **Step 6: Implement the early adapter and storage reducer**

At script evaluation time, install capture-phase `click` and `submit` listeners before Webflow initializes. For add controls, call `preventDefault()` and `stopImmediatePropagation()`, then await the catalogue. Wrap `window.fetch` narrowly so an exact same-origin `POST /.wf_graphql/csrf` returns a synthetic local `Response` without emitting a network request; delegate every other request unchanged.

Implement pure cart normalization around `tree-of-life-cart-v1`. Persist only canonical `{ slug, quantity, size? }` objects. Resolve the form's product by `data-commerce-sku-id`; read size from the selected option's visible label and quantity from the scoped form input.

- [ ] **Step 7: Render into the captured cart DOM**

Decode the existing `text/x-wf-template` inside the captured cart form with `decodeURIComponent`, parse it into an element, then populate it using DOM properties rather than concatenating product/user HTML. Retain the template's Webflow classes and data attributes. Set canonical image, product route, title, price, size option, quantity input, and remove action; set subtotal with the shared euro formatter semantics.

Show the existing cart form only when populated and the existing empty state only when empty. Update the existing count node. Normalize checkout/quotation links to `/request-for-quotation` and visible copy `Request quotation`. Implement modal `aria-hidden`/`aria-modal`, body scroll state, focus trap, Escape, backdrop, and focus restoration without changing source dimensions.

- [ ] **Step 8: Verify Task 2, install into the committed mirror, and commit**

Run:

```bash
npm run test:e2e -- tests/mirror-acquire.spec.ts
npx playwright test -c playwright.mirror-commerce.config.ts tests/mirror-commerce.spec.ts
npm run lint
npm run typecheck
npx prettier --check scripts/mirror/install-local-commerce.mjs scripts/mirror/client/local-commerce.js tests/mirror-commerce.spec.ts playwright.mirror-commerce.config.ts scripts/mirror/acquire.mjs tests/mirror-acquire.spec.ts
git diff --check
```

Run the installer over the committed 125-route mirror and audit: one early adapter tag per HTML file, no missing local adapter/catalogue asset, no newly introduced Webflow/CDN URL, and no mutation inside captured raw-text application data except the separately targeted quotation script handled in Task 4. Stage explicit Task 2 paths and commit:

```bash
git commit -m "feat: add source-shaped local mirror cart"
```

---

### Task 3: Validated Quotation API and Resend Delivery

**Files:**

- Create: `scripts/mirror/quotation.mjs`
- Create: `tests/quotation-api.spec.ts`
- Modify: `scripts/mirror/serve.mjs`
- Modify: `tests/mirror-serve.spec.ts`

**Interfaces:**

- Consumes: `loadLocalCommerceCatalog` and `resolveCartLines` from Task 1.
- Produces:

```js
export function createRateLimiter({ limit = 5, windowMs = 600_000, now = Date.now } = {})

export function buildQuotationEmail({ requestId, submittedAt, customer, resolvedCart })

export function createResendSender({ apiKey, from, to, fetchImpl = fetch })

export function createQuotationHandler({
  catalog,
  sendEmail,
  rateLimiter,
  now = Date.now,
  createRequestId,
})
```

`createMirrorServer` remains backward compatible and gains:

```js
export async function createMirrorServer({
  root = DEFAULT_ROOT,
  quotationHandler,
} = {})
```

Quotation request JSON:

```json
{
  "customer": {
    "firstName": "Ada",
    "email": "ada@example.com",
    "phone": "+31 20 123 4567",
    "residence": "Amsterdam",
    "message": "Please contact me in the afternoon."
  },
  "lines": [{ "slug": "K75400046", "quantity": 1 }],
  "website": ""
}
```

Success is HTTP `202` with `{ "ok": true, "requestId": "..." }`. Failures are bounded JSON `{ "ok": false, "code": "<stable-code>" }` with status 400/403/413/415/429/502/503 as appropriate and no secret/provider body.

- [ ] **Step 1: Write API boundary tests first**

Start the real mirror server with a real catalogue fixture and an injected `sendEmail` fake that records only its resolved input and returns `{ id: "email-123" }`. Assert:

- `GET /checkout` and `HEAD /checkout` return 302 with `Location: /request-for-quotation`; no checkout HTML bytes are served.
- Valid same-origin JSON returns 202, resolves canonical name/prices, computes the literal total, and passes `replyTo: "ada@example.com"` to the email boundary.
- The email subject/body identify a quotation request, label the total estimated, contain all five customer fields, and include the expert follow-up meaning.
- Unknown products, invalid ring sizes, zero/21/fractional quantities, missing required fields, invalid email, and nonempty honeypot are rejected without calling the sender.
- Missing/wrong `Origin`, wrong content type, body over 32 KiB, malformed JSON, and unsupported methods return their exact status and bounded code.
- The sixth attempt from one address inside 10 minutes returns 429; a different address and the same address after the window work independently.
- Sender rejection returns 502 and contains no API key/provider response; missing configuration returns 503.
- Existing static byte/MIME/traversal tests remain unchanged for non-checkout routes.

- [ ] **Step 2: Run API tests and verify RED**

Run:

```bash
npx playwright test -c playwright.mirror-commerce.config.ts tests/quotation-api.spec.ts
```

Expected: FAIL because the quotation module and server route do not exist.

- [ ] **Step 3: Implement bounded request parsing and validation**

Read request chunks while counting bytes and destroy/reject once the 32 KiB ceiling is crossed. Require `Content-Type: application/json` and exact `Origin` equality to the request's `http://${host}` or `https://${host}` origin. Limits: first name 120, email 254, phone 50, residence 120, message 5000, at most 20 distinct cart lines. Trim fields; do not store or log their values.

Use a stable request ID produced before delivery. HTML-escape `& < > " '` in every customer-controlled field and render plain text separately. The subject contains the request ID but no full message or phone number.

- [ ] **Step 4: Implement Resend transport from verified contract**

Send this shape with native fetch:

```js
await fetchImpl("https://api.resend.com/emails", {
  method: "POST",
  headers: {
    authorization: `Bearer ${apiKey}`,
    "content-type": "application/json",
    "user-agent": "TreeOfLifeLocalQuotation/1.0",
    "idempotency-key": requestId,
  },
  body: JSON.stringify({
    from,
    to: [to],
    subject,
    html,
    text,
    replyTo,
  }),
});
```

Accept only a successful 2xx response with a JSON object containing a nonempty string `id`. On any other status or malformed success, throw a bounded delivery error. Never assume an undocumented Resend error field name.

The CLI server creates the configured handler from `RESEND_API_KEY`, `QUOTATION_FROM_EMAIL`, and `QUOTATION_TO_EMAIL`; the recipient defaults to `vuurvogel33@gmail.com`. If key or sender is missing, startup still succeeds and quotation POST returns 503 without pretending to send.

- [ ] **Step 5: Integrate redirect/API routing without weakening static serving**

Route exact decoded paths before file resolution: redirect checkout for GET/HEAD, dispatch exact POST `/api/quotation`, preserve 405 for every other write, and preserve existing traversal/realpath containment. Set `Cache-Control: no-store` on API responses and `X-Content-Type-Options: nosniff` everywhere.

- [ ] **Step 6: Verify Task 3 and commit**

Run:

```bash
npx playwright test -c playwright.mirror-commerce.config.ts tests/quotation-api.spec.ts
npm run test:e2e -- tests/mirror-serve.spec.ts
npm run lint
npm run typecheck
npx prettier --check scripts/mirror/quotation.mjs scripts/mirror/serve.mjs tests/quotation-api.spec.ts tests/mirror-serve.spec.ts
git diff --check
```

Stage only Task 3 paths and commit:

```bash
git commit -m "feat: send validated quotation requests"
```

---

### Task 4: Quotation UI, Visual Parity, Operations, and Final Integration

**Files:**

- Modify: `scripts/mirror/client/local-commerce.js`
- Modify: `scripts/mirror/install-local-commerce.mjs`
- Modify: `tests/mirror-commerce.spec.ts`
- Modify: `tests/mirror-acquire.spec.ts`
- Modify: `scripts/mirror/verify.mjs`
- Modify: `tests/mirror-verify.spec.ts`
- Modify: `package.json`
- Modify: `README.md`
- Regenerate: `mirror/site/request-for-quotation/index.html`
- Regenerate: `mirror/manifest.json`
- Regenerate: `mirror/verification.json`

**Interfaces:**

- Consumes: the cart API from Task 2 and HTTP quotation contract from Task 3.
- Produces: a complete source-shaped `/request-for-quotation` flow and documented commands:

```json
{
  "scripts": {
    "test:mirror-commerce": "playwright test -c playwright.mirror-commerce.config.ts",
    "mirror:install-commerce": "node scripts/mirror/install-local-commerce.mjs"
  }
}
```

- [ ] **Step 1: Write quotation browser RED tests**

Use the real captured quotation page and injected real quotation handlers with successful and failing deterministic senders. Seed cart storage with canonical lines before navigation. Tests assert:

- `#cart-summary` displays each product, quantity, ring size, listed unit price, line estimate, and `Estimated total`, resolved from `/local-commerce/catalog.json`.
- The page states that this is a quotation request, not an order/payment, and final pricing awaits expert confirmation.
- The form requires first name, email, phone, and residence; message is optional; no card or full shipping-address field is present or focusable.
- A hidden, empty `website` honeypot is sent; the legacy `#products` textarea is read-only/hidden from submission authority and cannot forge line data.
- The submit label is `Request quotation`; double-clicking causes one HTTP request while busy.
- Success sends exactly one same-origin `POST /api/quotation`, clears `tree-of-life-cart-v1`, hides the form, and reveals `.w-form-done` containing the exact approved diamond-expert confirmation.
- Delivery failure preserves the cart and every entered field, keeps the form visible, and reveals `.w-form-fail` with retry copy.
- Empty cart shows a source-styled explanation and collection link and does not submit.
- Reload does not persist personal form fields deliberately; only the cart persists.
- Desktop 1440×1000, tablet 768×1024, and mobile 390×844 states have no horizontal overflow and retain source typography/layout classes.

- [ ] **Step 2: Run quotation browser tests and capture RED**

Run:

```bash
npx playwright test -c playwright.mirror-commerce.config.ts tests/mirror-commerce.spec.ts
```

Expected: Task 2 cart cases pass and the new quotation cases fail because the adapter does not submit/render quotation state.

- [ ] **Step 3: Remove only the obsolete captured quotation script at install time**

In the installer, remove the one inline script on `/request-for-quotation` only when its body contains all three exact markers: `function renderCartItems()`, `#quotation-form .selected-products-summary`, and `new MutationObserver`. Preserve every other inline script and all script/style/textarea/title raw text byte-for-byte. Add a hostile fixture proving lookalike strings in arbitrary raw-text/application data are not removed.

- [ ] **Step 4: Implement quotation rendering and submission in the adapter**

On the canonical route, resolve stored lines, render summary nodes with existing `cart-summary-item` and captured typography/button classes, and add a literal `Estimated total` disclaimer. Keep `#products` as a non-authoritative, read-only accessibility summary; the submitted JSON comes directly from normalized cart state.

On form submit, use native constraint validation, prevent Webflow handling, disable the submit control, and send exact same-origin JSON. Show `.w-form-done` only after HTTP 202 with `{ ok: true }`; then clear storage and update all cart DOM. On any other response/exception, restore the control, preserve fields/storage, and show `.w-form-fail`. Add the exact approved expert-contact confirmation as text content.

- [ ] **Step 5: Change passive verification from accepted CSRF to zero commerce requests**

Update verifier expectations so the fully installed mirror reports zero `unsupportedLocalRuntimeRequests`. Keep a narrow fixture test proving any exact `POST /.wf_graphql/csrf` that escapes the adapter is now a failing `badLocalRequest`; other local write endpoints remain failures. Do not relax first-party or third-party network audits.

- [ ] **Step 6: Add commands and operational documentation**

Document:

- `npm run mirror:serve` at `http://127.0.0.1:4173`.
- Cart persistence and quotation-only route behavior.
- Uncommitted `RESEND_API_KEY`, `QUOTATION_FROM_EMAIL`, and optional `QUOTATION_TO_EMAIL`.
- `resend.dev` only reaches the Resend account owner's address; sending to another address requires a verified sender domain.
- Deterministic automated tests never send live email.
- A live smoke submission is performed only after explicit credential configuration and must be labeled as an external side effect.
- No payment/card/shipping-address collection remains in the mirror flow.

- [ ] **Step 7: Run focused and full deterministic verification**

Run:

```bash
npm run test:mirror-commerce
npm run test:e2e -- tests/mirror-acquire.spec.ts tests/mirror-serve.spec.ts tests/mirror-verify.spec.ts
npm test
npm run lint
npm run typecheck
npx prettier --check package.json README.md scripts/mirror/client/local-commerce.js scripts/mirror/install-local-commerce.mjs scripts/mirror/verify.mjs tests/mirror-commerce.spec.ts tests/mirror-acquire.spec.ts tests/mirror-verify.spec.ts playwright.mirror-commerce.config.ts
git diff --check
```

Expected: every deterministic suite passes, with no warning/error output attributable to the new feature.

- [ ] **Step 8: Perform the bounded live acquisition and audit generated output**

Run `npm run mirror:acquire`. The expected nonzero result is 125/125 captured routes and exactly the pre-existing 9 unresolved shared-runtime request-sink diagnostics described in Global Constraints. Stop on any new route, asset, catalogue, branding, or dynamic-runtime diagnostic.

Audit generated output:

- 110 catalogue products, unique slugs/product IDs/SKU IDs.
- 125/125 HTML routes contain exactly one early local adapter script.
- Zero Webflow badge/domain/status branding strings.
- Zero residual first-party request URLs at true request sinks.
- Zero missing local catalogue/adapter/product-image files and zero bad recorded hashes.
- Checkout redirects and static traversal protection still pass.

- [ ] **Step 9: Perform unmasked visual review and correct every explained difference**

Start `npm run mirror:serve`. At 1440×1000, 768×1024, and 390×844 capture:

1. Empty cart drawer.
2. Populated diamond cart.
3. Populated ring cart with size.
4. Quotation page with populated summary.
5. Quotation success state using a deterministic local handler.
6. Quotation failure state using a deterministic local handler.

Compare unchanged page/chrome regions to the authorized source captures and dynamic cart regions to the captured Webflow line-item template/CSS. Use no masks. For every mismatch, inspect computed boxes, fonts, inherited styles, source template structure, and raster-level causes; fix and rerun the relevant test/capture until no unexplained visual difference remains. Open the generated visual report automatically for the user-facing review artifact.

- [ ] **Step 10: Refresh passive mirror verification**

Run `npm run mirror:verify`. Because the acquisition manifest remains honestly incomplete for the 9 shared-runtime diagnostics, the expected CLI exit is 1, but the report must show 125/125 routes, zero bad route responses, zero bad local requests, zero first-party leaks, zero unreported third-party requests, zero route errors, and zero unsupported CSRF requests. Confirm all 125 screenshots exist and match their recorded hashes/byte lengths.

- [ ] **Step 11: Commit Task 4**

Stage explicit Task 4 source, test, documentation, and verified generated paths while excluding `tsconfig.tsbuildinfo` and credentials. Commit:

```bash
git commit -m "feat: complete quotation-only mirror flow"
```

---

## Final Whole-Branch Gate

After all four task reviews are clean:

1. Generate a whole-branch review package from the plan's merge base through `HEAD`.
2. Dispatch the most capable detached reviewer against the approved specification, plan, SDD ledger, task reports, and complete diff.
3. If findings exist, dispatch one fix agent with the complete finding set, rerun covering tests, and perform one scoped detached re-review.
4. Run final fresh verification: mirror-commerce suite, mirror acquisition/server/verifier suites, unit tests, lint, typecheck, scoped formatting, diff check, generated catalogue integrity, 125-route adapter audit, and localhost browser smoke.
5. Ensure the static mirror is live on `http://127.0.0.1:4173`.
6. Push all approved commits to the existing public GitHub repository only after the final evidence is clean. Never commit Resend credentials.
7. Use `superpowers:finishing-a-development-branch` to present the completed branch state.
