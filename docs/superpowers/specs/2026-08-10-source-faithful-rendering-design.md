# Source-Faithful Rendering Design

## Goal

Make the local Tree of Life Diamonds application render identically to the authorized Webflow reference at `https://tree-of-life-diamonds-5b313b7b0a66bcc8a.webflow.io/` in a single pinned browser environment, while retaining the local data, cart persistence, and safe non-transactional boundaries.

## Scope and definition of identity

Identity is evaluated only in a deterministic Chromium/Playwright environment. Each source and local capture uses the same browser binary and version, desktop/tablet/mobile viewport, device scale factor, color scheme, locale, timezone, reduced-motion setting, fixed time, font readiness condition, and disabled capture animations. The page must be visually stable in two consecutive captures before it is compared.

The comparison suite covers every currently routable source page, including all catalog product routes, at the defined desktop, tablet, and mobile viewports. It also covers source-observable navigation, header-scroll, menu/dropdown, cart, gallery, filter, accordion, and form-validation states. Pages are compared only after their fonts and lazy-loaded visual assets have settled.

Outside the exception registry, each expected state must produce a strict pixel diff result: `threshold: 0`, `maxDiffPixels: 0`, and no allowed pixel-diff ratio. A result is meaningful only within the pinned renderer; it does not claim cross-browser or cross-platform pixel identity.

## Explicit defect exception registry

The local application will not reproduce clear source defects. Each exception is narrow, documented, and masked only at the affected visual region so it cannot hide unrelated drift.

Initial exceptions:

1. The source diamond-product template visibly returns `BlobNotFound` for product media. The local page keeps a valid local product image.
2. Source certificate links that return 404 are replaced by the local safe report-check destination.
3. No live payment, customer-message, inventory, CRM, tax, or shipping side effect is performed locally without configured credentials and explicit acceptance testing.

Any new exception requires a reproducible source capture, a written explanation of why it is a clear defect rather than intended design, a selector/region-specific mask, and a regression assertion proving that the mask does not cover adjacent source-faithful UI.

## Architecture

### Deterministic source/local visual harness

Replace the current side-by-side-only capture script with a source/local visual harness that:

- derives the route manifest from the current source map and local static routes;
- creates matching browser contexts for source and local captures;
- records the full browser context, asset-load state, dimensions, and semantic state used for each capture;
- creates baseline, actual, alpha-overlay, and pixel-diff artifacts for every state;
- applies only the registered defect masks;
- fails on missing states, non-equal dimensions, changed source capture data, or any unmasked pixel difference;
- emits a concise machine-readable report ranking mismatches by page/state/viewport/region.

The suite owns capture stability and evaluation. Existing route/commerce/form tests remain behavioral tests; they become prerequisites rather than substitutes for visual identity.

### Source-faithful presentation translation

Keep the existing normalized catalog, cart provider, local asset strategy, and safe form/payment boundaries. Replace presentation markup and CSS by translating the source's page-family structure, style rules, breakpoints, spacing, typography, image treatment, and transition model into local components.

The replacement is organized by source-visible page families:

1. Shared chrome: header, desktop hover dropdown, mobile menu, cart, footer, and scroll state.
2. Home and editorial pages: hero, story blocks, sliders, separators, feature grids, testimonials, and editorial media.
3. Collection pages: catalogue headers, filters, cards, sliders, responsive grids, and empty states.
4. Product pages: gallery layout, purchase controls, product metadata, related content, and accordions.
5. Checkout, quotation, and form pages: source-faithful appearance and validation states, with explicitly safe local submission boundaries.

Screenshot-specific hard-coded document heights are removed as each family becomes source-derived. Structural CSS—rather than forced page length—determines all layout.

## Data flow and boundaries

The local source of truth remains `src/data/catalog.json` and `src/data/products.ts` for products, `src/data/pages.ts` for editorial content, and `cart-context.tsx` for canonical persistent cart state. Presentation components may change their DOM structure and class system, but consumers retain typed product data and cart actions.

The source HTML/CSS serves only as the visual reference. Local public assets remain the default production asset source. A source-provided asset is imported locally only when necessary for a faithful non-defective rendering and when it is authorized and available; source runtime scripts are not executed in the local product.

## Failure handling and investigation loop

Every mismatch is treated as a defect, not a styling hunch:

1. Reproduce it in the deterministic state and save the baseline/actual/diff artifacts.
2. Classify it as content, DOM/layout, typography/font, color, crop/asset, responsive breakpoint, transition/state, or a potential source defect.
3. Compare computed geometry and styles at the first divergent ancestor, then trace to the local data/component/style rule that causes it.
4. Add a focused visual regression test that fails against the unmasked mismatch.
5. Make one minimal presentation/data fix, rerun the focused test, then rerun the affected page family.
6. If three isolated fixes reveal unrelated structural failures, stop local patching and replace that page-family presentation structure before proceeding.

No passing document height, HTTP status, or manual side-by-side review can substitute for the visual gate.

## Verification and completion

Completion requires all of the following on the current local commit:

- the full deterministic visual suite passes with zero unmasked differences for every route/state/viewport;
- the exception registry is reviewed and contains only clear source defects;
- unit, type, lint, format, build, and end-to-end tests pass;
- a browser-accessible report exposes source, local, overlay, diff, mismatch count, and exception masks for every evaluated state;
- a fresh source map/capture is recorded with timestamp and content hash so reference drift is visible.

## Non-goals

- Replicating clear source breakages or enabling live commerce/message delivery.
- Claiming pixel identity across arbitrary browsers, operating systems, graphics stacks, or source versions.
- Importing Webflow's runtime as the local application implementation.
