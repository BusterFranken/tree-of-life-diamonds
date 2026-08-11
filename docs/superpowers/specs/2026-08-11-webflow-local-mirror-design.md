# Webflow Local Mirror Design

## Approved pivot

The user explicitly approved replacing the React presentation-translation approach with a local mirror of the authorized published Webflow site. The existing React/catalog/cart implementation remains in the repository as a fallback, but the localhost fidelity target becomes the mirrored source output.

## Goal

Serve the published site locally with the same HTML structure, Webflow CSS, JavaScript runtime, fonts, images, responsive image metadata, and stable embedded assets, rewriting all first-party source URLs to local files.

## Architecture

1. Discover every in-scope source route from the source sitemap/manifest.
2. Fetch raw HTML for each route, then collect `link[href]`, `script[src]`, `img[src]`, `img[srcset]`, `source[srcset]`, CSS `url(...)`, font declarations, media posters, and iframe URLs.
3. Download each first-party dependency once into a content-addressed `mirror/site/` tree and rewrite page/CSS references to relative local paths.
4. Serve the resulting static mirror with a local static server so route URLs, browser loading order, Webflow classes, and source runtime remain unchanged.
5. For third-party embeds, snapshot and localize the embed only when it can be fetched reproducibly; otherwise the mirror report records it as an external runtime dependency rather than misrepresenting it as local parity.

## Acceptance

- Every first-party route responds locally with its captured HTML and no first-party Webflow/CDN request.
- All first-party CSS, JS, fonts, images, and responsive variants referenced by those pages resolve locally.
- Full-page source/local screenshots use the same pinned Chromium protocol and compare at zero unmasked differences for captured first-party regions.
- The report lists every unresolved third-party iframe/request separately, including URL, route, and reproducibility status.

## Safety

The mirror keeps source HTML/JS only because the user authorized replication of the published site. It does not submit forms, place orders, or perform live commerce actions during capture or verification.
