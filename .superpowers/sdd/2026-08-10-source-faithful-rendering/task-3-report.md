# Task 3 report: source-faithful shared chrome

## Status

**BLOCKED** on the binding zero-unmasked-diff acceptance gate. The source-faithful shared-chrome translation is committed, the build/static checks are clean, and the visual gate is intentionally strict, but no strict visual case is being reported as passing.

Commits:

- `f3afd84` (`feat: match source shared chrome presentation`)
- `6b0b139` (`fix: address shared chrome review findings`)

## Changes

- Rebuilt the header around the source grid: dual white/black logo and cart assets, desktop navigation, source-order jewellery dropdown, breakpoint menu trigger, mobile overlay, exact casing, and `data-visual` hooks.
- Matched the source scroll behavior at the 20% hero threshold and Lenis-compatible `0.1` interpolation. Escape focus recovery remains non-visual.
- Rebuilt the footer as natural content flow with source newsletter, link/address grid, divider, credit row, responsive grid tracks, typography, casing, and gaps.
- Removed every fixed `site-footer` height compensation, including page-specific footer overrides. No replacement document-height compensation was added.
- Rebuilt the cart overlay/drawer presentation while preserving the existing `useCart()` data/actions and item semantics. Added the source close polygon and retained focus trapping/recovery.
- Added twelve zero-threshold shared-chrome comparisons covering desktop/tablet/mobile resting headers and footers, desktop jewellery hover, tablet/mobile open navigation, and desktop/tablet/mobile empty cart. The tests write source/local/diff PNGs and never use registered masks.

## TDD red-to-current evidence

Initial red observations before implementation:

- Desktop resting header: `103,676` mismatched pixels.
- Desktop footer: `45,309` mismatched pixels.
- Mobile open navigation: `329,145` mismatched pixels.
- Local cart/menu captures also exposed a stale-build state where the controls had not opened; subsequent measurements used a separately rebuilt production server on port 3001.

Measured implementation progress from actual diff artifacts:

- Desktop header: `103,676` -> `5,178` -> `1,809` -> `499` -> final `364`.
- Desktop footer: first natural-layout mismatch was a `1440x679` local image versus `1440x623` source; removing an inherited 14px list gap produced exact `1440x622.578125` geometry. Final strict mismatch: `3,956` pixels.
- Desktop cart: `929,870` -> `27,996` -> final `164` after matching the exact source drawer box (`x=960`, `width=480`), source shadow (`rgba(0,0,0,.25) 0 5px 25px`), and system font stack.

Final bounded command:

```text
env LOCAL_URL=http://127.0.0.1:3001 npx playwright test tests/shared-chrome.visual.spec.ts --workers=1
```

Post-review outcome: **12 strict cases failed; 1 light-route behavior case passed**. Exact final observations:

| Case                    |                                                  Result |
| ----------------------- | ------------------------------------------------------: |
| desktop resting header  |                                     460 mismatch pixels |
| desktop footer          |                                  14,154 mismatch pixels |
| tablet resting header   |                                     717 mismatch pixels |
| tablet footer           | dimension mismatch: source `768x1155`, local `768x1156` |
| mobile resting header   |                                     728 mismatch pixels |
| mobile footer           |                                  17,744 mismatch pixels |
| desktop jewellery hover |                                 251,039 mismatch pixels |
| tablet navigation open  |                                  70,346 mismatch pixels |
| mobile navigation open  |                                  28,554 mismatch pixels |
| desktop empty cart      |                                     164 mismatch pixels |
| tablet empty cart       |                                     164 mismatch pixels |
| mobile empty cart       |                                     164 mismatch pixels |

The added light-route behavior case passed, proving `/rings` initializes the white/dark header presentation. No strict visual case is asserted or described as green.

## Root causes from inspected diffs and computed geometry

- Header layout geometry is exact at desktop: the source and local nav are both `x=367.203125`, `width=705.578125`, with identical child rectangles. The remaining desktop header diff is isolated to the shopping-bag SVG raster despite the same measured `28.796875px` box and source-local asset path pairing.
- Footer desktop outer and internal geometry is exact (`1440x622.578125`, top grid `456.578125`, menu grid `203.984375`). The residual pixels are concentrated in text/input rasterization and the lazy footer-logo state.
- A review pass identified that fixing the footer at the viewport origin changed source lazy-loading participation. That normalization was removed. The source/local tablet footer now differs by one rasterized height pixel (`1155` versus `1156`), while mobile dimensions match and retain `17,744` text/layout mismatch pixels.
- The hover clip still includes page pixels below the transparent header; the source and local home hero are owned by Task 4 and differ materially. The header itself is close, but this unmasked background dominates the hover count.
- The tablet/mobile menu overlay DOM and broad breakpoint geometry are translated, but link-block vertical placement and overlay-state raster remain nonzero.
- Empty-cart drawer geometry, backdrop plate, shadow, typography, and centering are visually near-identical. The remaining 164 pixels are limited to close/text glyph rasterization, repeated identically at all three viewports.

## Verification commands and outcomes

- `npm run typecheck` — passed after the final scoped formatting pass.
- `npm run lint` — passed with zero warnings after the final scoped formatting pass.
- `npm run build` — passed; Next.js generated all 126 static pages. This was run after the final production style correction and before the no-semantic-change formatting pass.
- `git diff --check` — passed before commit.
- `npx playwright test tests/shared-chrome.visual.spec.ts --workers=1` with `LOCAL_URL=http://127.0.0.1:3001` — 12 failed as itemized above.
- `npx playwright test tests/fidelity.spec.ts tests/commerce.spec.ts --workers=1` — not a valid regression signal in this run because `playwright.config.ts` is hard-coded to port 3000, which was occupied by a different/stale checkout server. Seven commerce cases failed to locate the expected current header/dialog and the run was stopped; 15 cases did not run. The rebuilt Task 3 application was verified on port 3001 instead. No claim is made that the behavioral suite passed.

## Concerns / handoff

- The strict requirement is not met. This task must not be marked done or merged as a zero-diff implementation.
- Detached review found and the implementation corrected an invisible white-on-white header on non-hero routes. The post-review local-only `/rings` test passes. The visual selectors now require the new `data-visual` hooks and no longer fall back to legacy DOM.
- The test isolation for transparent dropdown/footer lazy-loading needs an owner decision: either compare the shared component against an identical backing plate without changing lazy-load participation, or include Task 4's matched hero in the state capture. The current tests deliberately use no masks, but the hover result is not isolated from Task 4 pixels.
- The port-3000 Playwright web-server contract prevented a trustworthy fresh commerce/fidelity regression run while another checkout owned that port.
- `tsconfig.tsbuildinfo` was already dirty from the preceding task and was neither staged nor committed.
