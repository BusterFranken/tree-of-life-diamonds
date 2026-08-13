# Tree of Life Diamonds

A standalone, production-oriented reconstruction of the client-owned Tree of Life Diamonds website. The application uses Next.js App Router, React, TypeScript, component-based CSS, local assets, a typed product model, and a persistent client-side cart. It has no production dependency on Webflow.

## Setup

Requirements: Node.js 24+ and npm 11+.

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. For a production run:

```bash
npm run build
npm start
```

## Commands

- `npm run dev` — local development server
- `npm run build` / `npm start` — production build and server
- `npm run format` / `npm run format:write` — formatting check or write
- `npm run lint` — ESLint with Next.js and accessibility rules
- `npm run typecheck` — strict TypeScript check
- `npm test` — focused catalog unit tests
- `npm run test:e2e` — Playwright route, responsive, interaction, commerce, and form tests
- `npm run test:mirror-commerce` — deterministic mirror cart and quotation tests; these never send live email
- `npm run mirror:acquire` — capture the authorized published Webflow routes and first-party assets into `mirror/`
- `npm run mirror:install-commerce` — refresh the reviewed local-commerce adapter in the captured mirror
- `npm run mirror:serve` — serve the captured Webflow mirror at `http://127.0.0.1:4173`
- `npm run mirror:verify` — audit every captured route in Chromium and write `mirror/verification.json`
- `npm run audit:source` — re-capture the authorized public source audit
- `npm run audit:interactions` — run the 72-profile source/local scroll matrix plus menu, drawer, hover, focus, gallery, accordion, filter, cart, and form probes
- `npm run audit:home-geometry` — compare computed element, text-range, image, and section geometry on the source/local home page at all three target widths
- `npm run compare` — capture the running local app and regenerate the visual comparison report
- `npm run visual:check` — capture matching source/local browser contexts, write strict pixel diffs, and exit nonzero for every unmasked mismatch
- `npm run visual:report` — regenerate `comparison-artifacts/visual/latest/index.html` from the most recent visual run

The audit commands access the public source website and are not required by the production application.

The mirror acquisition command reads the published sitemap, fetches raw route HTML,
downloads same-site and Webflow-owned CSS, JavaScript, fonts, and images, and rewrites
their references to SHA-256-addressed files under `mirror/site/assets/`. Third-party
resources are left unchanged and listed per route in `mirror/manifest.json`; in
particular, external iframe output is never presented as a local capture. Acquisition
does not submit forms or commerce requests. To inspect route discovery without writing
the mirror, run `npm run mirror:acquire -- --dry-run`. Use `--source`, repeatable
`--route`, and `--output` to exercise an explicitly authorized fixture or alternate
output directory.

Run `npm run mirror:serve` to expose `mirror/site/` directly without the Next.js
runtime or a source-site fallback. Captured routes such as `/4cs` and
`/product/K75400046` resolve to their route-local `index.html`; query strings and
browser fragments retain that route. Override the loopback host, port, or mirror root
with `--host`, `--port`, and `--root` (or `MIRROR_HOST`, `MIRROR_PORT`, and
`MIRROR_ROOT`). Missing and traversal paths return 404 and are never proxied.

Run `npm run mirror:verify` after acquisition to start an isolated local mirror server
and load every manifest route in a pinned 1440×1000 Chromium context. The verifier
passively observes requests, aborts rather than follows external traffic, and never
submits forms or commerce actions. It exits nonzero for a bad route or local asset,
any request to the source or a Webflow-owned host, or a third-party request not declared
for that route in `mirror/manifest.json`. Actual third-party requests—including
deliberately external iframes—remain separate from first-party leaks in the committed
`mirror/verification.json`. Every unsupported local request, including an escaped
Webflow commerce request to `POST /.wf_graphql/csrf`, fails the audit. A fully
installed mirror makes no commerce request to that endpoint. Full-page PNGs are
regenerated beneath the ignored
`.firecrawl/mirror-verification/screenshots/` directory; the report records each path,
SHA-256 digest, byte length, and dimensions. Use `--origin` to audit an already-running
mirror, or `--manifest`, `--root`, `--output`, and `--screenshots` for a fixture mirror.

The visual harness defaults to the authorized Webflow source and `http://127.0.0.1:3000` locally; override either with `SOURCE_URL` or `LOCAL_URL`. Every capture pins device scale factor 1, light color scheme, `en-US`, UTC, reduced motion, disabled animations, font readiness, and CSS-scale screenshots. Generated run artifacts live below `comparison-artifacts/visual/runs/`, while the browser-readable latest report is `comparison-artifacts/visual/latest/index.html`. A source interaction control that cannot be exposed is recorded as an explicit skipped case with its reason; it is never silently omitted.

## Architecture

- `src/app` contains route entries, global tokens/styles, metadata, and static route generation.
- `src/components` contains the shared header/footer, cart drawer/provider, product gallery/cards, filters, checkout/quotation, accordions, and validated forms.
- `src/data/catalog.json` is the captured 100-diamond and 10-ring collection data.
- `src/data/products.ts` normalizes catalog records into typed products and maps them to local assets.
- `src/data/pages.ts` contains the editorial-page content and presentation data.
- `public/assets` contains the authorized images, logos, icons, and typefaces served by the public site.
- `tests` contains Playwright behavior and route coverage. `src/data/products.test.ts` checks catalog integrity and cart-price normalization inputs.
- `scripts` contains repeatable public-source audit, catalog extraction, source interaction verification, and comparison capture tooling.

Presentation, content/product data, cart state, and integration placeholders are separated so payment, inventory, CRM, and email services can be added without rebuilding the interface.

## Routes

Primary routes:

- `/`, `/4cs`
- `/rings`, `/bespoke`, `/diamonds`
- `/about`, `/diamonds-do-good`, `/contact`
- `/unearthed-marvels`, `/code-of-origine`, `/real-rare-and-responsable`
- `/checkout`, `/request-for-quotation`, `/terms-and-conditions`
- `/product/[slug]` for every captured product (100 diamonds and 10 rings)

All catalog and product routes are statically generated. Collection cards and product pages use the same local product records.

## Commerce and integrations

The cart supports add, remove, quantity changes, totals, an empty state, Escape-to-close, focus handoff, and local persistence under `tree-of-life-cart-v1`. Ring variants store the selected size as part of the line-item identity.

The captured mirror has its own quotation-only flow. Run `npm run mirror:serve` and
open `http://127.0.0.1:4173`; cart contents persist locally and every checkout path
leads to `/request-for-quotation`. The request form collects first name, email, phone,
residence, and an optional message. It does not collect payment, card, or full
shipping-address data and never places an order. Trusted product details and estimated
totals come from the captured local catalogue; a diamond expert confirms final pricing
personally.

Real quotation email delivery requires these server-only environment variables, which
must remain uncommitted:

- `RESEND_API_KEY`
- `QUOTATION_FROM_EMAIL`
- `QUOTATION_TO_EMAIL` (optional; defaults to `vuurvogel33@gmail.com`)

A sender at `resend.dev` can deliver only to the Resend account owner's address.
Sending to another address requires a sender on a verified domain. Deterministic
automated tests inject local senders and never contact Resend. Perform a live smoke
submission only after explicitly configuring credentials, and label it as an external
side effect because it sends a real message.

Customer diamond accounts are implemented against a server-owned provider boundary.
The local deterministic provider contains only simulated, schema-shaped records and
labels every response as `demo`; it is not a live Tracr connection and does not prove
diamond ownership. The live XPS provider requires server-only `TRACR_CLIENT_ID`,
`TRACR_CLIENT_SECRET`, and an onboarding-confirmed HTTPS API base URL. It caches OAuth
tokens only in memory, bounds and times out upstream responses, and never exposes raw
provider errors or credentials. Do not enable branded live Tracr rendering until Tracr
has granted API access and written commercial-display permission.

Run the local account flow with `ACCOUNT_MODE=demo npm run mirror:serve`. Demo
magic links are deterministic and do not send email. Live accounts require
`ACCOUNT_MODE=live`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, the Tracr values
above, and `TRACR_FILE_URL_HOSTS` as a comma-separated list approved during
onboarding. Live mode also requires `ACCOUNT_PUBLIC_ORIGIN` set to the canonical
HTTPS site origin; it is used for Origin checks, callback URLs, and Secure cookies
rather than trusting reverse-proxy headers. Apply
`supabase/migrations/202608130001_saved_diamonds.sql`, set the
Supabase site URL and exact `/api/account/callback` redirect, and update the Magic
Link email template to send `token_hash={{ .TokenHash }}&type=email` to that callback.
The database table has per-user row-level policies; browser requests never choose a
`user_id`. Production email delivery also requires Supabase custom SMTP after the
real domain exists.
If HTTPS terminates at a reverse proxy, set `ACCOUNT_TRUST_PROXY_ADDRESS` to that
proxy's exact socket address. Only requests arriving from that address may use the
nearest validated `X-Forwarded-For` address for throttling; forwarded headers from all
other peers are ignored.

The separate Next.js reconstruction keeps its original safe demonstration checkout.
The captured mirror does not: its checkout redirects to the quotation-only route and
contains no payment, card, or shipping-address collection. Contact and newsletter
forms remain local demonstrations; mirror quotation delivery uses the explicitly
configured server-side integration described above.

No environment variables are required for the Next.js reconstruction or deterministic
tests. Future adapters should be placed behind server-only modules and configured with
variables such as:

- `PAYMENT_PROVIDER_SECRET` / `NEXT_PUBLIC_PAYMENT_PROVIDER_KEY`
- `EMAIL_PROVIDER_TOKEN` and destination configuration
- inventory or CRM API credentials

Do not enable live payments or messages without client credentials, server-side verification, idempotency, monitoring, and explicit acceptance testing.

## Verification artifacts

`comparison-artifacts/index.html` is the reviewable side-by-side source/local report. It contains 48 local and 48 source full-page captures at approximately 1440, 768, and 390 pixels, plus interaction screenshots. Structured reports live in:

- `comparison-artifacts/source/audit.json`
- `comparison-artifacts/source/verified-interactions.json`
- `comparison-artifacts/local/audit.json`
- `comparison-artifacts/detailed/detailed-interactions.json`
- `comparison-artifacts/detailed/home-geometry.json`

The local audit covers 48 route/viewport combinations and records status, overflow, document geometry, headings, and browser console errors. The Playwright suite covers the complete principal-route matrix plus navigation, the fixed header under slow/fast/reversed wheel input, cart persistence and arithmetic, hostile/legacy-cart canonicalization, quantity boundaries, filters/reset/empty states, product gallery and accordions, no-write form demonstrations, and keyboard use. The detailed interaction artifact records 12 wheel cadences on both sites at all three viewports (72 profiles) and frame-by-frame menu/cart states. Required audit probes fail with a nonzero exit code when a probe errors rather than silently producing a partial pass.

To regenerate after starting the production server:

```bash
npm run compare
npm run audit:home-geometry
npm run audit:interactions
npm run test:e2e
```

## Deliberate deviations and source issues

- The public diamond product template displays a visible `BlobNotFound` response where its primary media should appear, and its representative certificate PDF returns HTTP 404. The reconstruction uses the source collection's locally stored diamond image and links to GIA's report-check page so production pages do not ship with broken assets. The source errors are not reproduced as defects.
- The original contains apparent wording mistakes including “Unhearted marvels,” “Code of Origine,” “responsable,” “authenticand,” “diamondorigine,” “bullit proof,” “anatural,” “Briliance,” and several spacing/grammar mistakes. Visible wording was kept rather than silently corrected.
- The source contact form requires four text fields but labels the second as Email while using `type="text"`. The reconstruction uses semantic `type="email"` and requires first name, email, and message for accessible, useful validation.
- The source probe did not close the mobile navigation or cart drawer with Escape. The reconstruction restores focus to the opener after Escape as a deliberate keyboard-accessibility improvement.
- Webflow's checkout/payment UI cannot complete without live commerce credentials. The reconstruction intentionally provides a non-transactional adapter boundary and never submits a real payment.
- The “Code of origine” film is a public 153 MB Dropbox asset used by the source. It remains a nonessential streamed media dependency with `preload="none"`; all essential page imagery, fonts, icons, catalog data, and runtime behavior are local and independent of Webflow.
- The source uses Lenis/GSAP/Webflow motion. Smooth scroll, menu/cart transitions, hover color, responsive states, and reduced-motion handling were directly exercised and measured; the standalone implementation uses equivalent React/CSS behavior instead of importing those runtimes.

## Source behaviors not directly verified

- A real source contact/newsletter/quotation submission was not performed because that could send a real client message. Constraints, focus behavior, invalid form state, and local safe-demo submissions were tested without network writes.
- No payment, tax, shipping-rate, inventory, or order completion was attempted because no client credentials or safe test provider were configured.
- The source representative ring page exposed no visible next-arrow in the automated desktop probe, so a source image-change transition could not be confirmed. The local gallery was directly tested with its publicly served images.
- Physical iOS/Android inertial touch scrolling could not be exercised because no hardware device is connected. Chromium directly exercised the required viewport widths, wheel cadences, keyboard, pointer, focus, and DOM behavior.
- Source mobile Jewellery submenu content did not become visible after the observable click in the automated probe. The closed top-level menu state and its animation were directly recorded; no hidden behavior is claimed for the submenu.

These limits do not affect the verified local interaction suite; they identify only source-side behaviors that could not be safely or conclusively observed.
