# Webflow Local Mirror Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Serve a local mirror of the authorized published Webflow site with its first-party HTML, CSS, JS, fonts, images, and route URLs preserved.

**Architecture:** A raw acquisition script writes a content-addressed static mirror and manifest; a local static server exposes the captured route tree; a verifier proves first-party requests resolve locally and records third-party dependencies separately.

**Tech Stack:** Node ESM, Playwright, existing Firecrawl source cache, static HTTP server.

## Global Constraints

- Preserve source HTML/CSS/JS loading order and Webflow runtime for the mirror target.
- Download and rewrite first-party Webflow/CDN URLs only; do not submit forms or execute commerce actions.
- Store every downloaded first-party resource in the committed `mirror/site/` tree and every acquisition diagnostic in ignored `.firecrawl/`.
- Do not call third-party iframe output local unless its source and dependencies were successfully captured.

### Task 1: Raw source acquisition and dependency rewriting

**Files:**
- Create: `scripts/mirror/acquire.mjs`
- Create: `scripts/mirror/routes.mjs`
- Create: `tests/mirror-acquire.spec.ts`
- Modify: `package.json`, `README.md`, `.gitignore`

**Produces:** `mirror/site/`, `mirror/manifest.json`, `npm run mirror:acquire`.

- [ ] Write failing tests that a captured home page rewrites a first-party stylesheet/script/image to a local relative file and retains a third-party iframe as an explicitly reported external dependency.
- [ ] Run `npm run test:e2e -- tests/mirror-acquire.spec.ts`; expect missing acquisition modules.
- [ ] Implement raw HTML fetch, DOM/CSS dependency discovery, content-addressed downloads, URL rewriting, and manifest entries `{ route, html, assets, externalDependencies }`.
- [ ] Run the test plus `npm run lint && npm run typecheck`.
- [ ] Commit: `git add scripts/mirror tests/mirror-acquire.spec.ts mirror package.json README.md .gitignore && git commit -m "feat: acquire local Webflow mirror"`.

### Task 2: Local mirror serving and route parity

**Files:**
- Create: `scripts/mirror/serve.mjs`
- Create: `tests/mirror-serve.spec.ts`
- Modify: `package.json`, `README.md`

**Produces:** `npm run mirror:serve`, source-equivalent local route URLs.

- [ ] Write failing tests for `/`, `/4cs`, editorial routes, and product routes returning the captured HTML with no request to the first-party source domain.
- [ ] Run `npm run test:e2e -- tests/mirror-serve.spec.ts`; expect server-module failure.
- [ ] Implement the static route server with fallback to each route’s captured `index.html`, MIME-correct assets, and no Next runtime injection.
- [ ] Run route tests and a Playwright request audit.
- [ ] Commit: `git add scripts/mirror tests/mirror-serve.spec.ts package.json README.md && git commit -m "feat: serve local Webflow mirror"`.

### Task 3: Source/local mirror verification and external-dependency report

**Files:**
- Create: `scripts/mirror/verify.mjs`
- Create: `tests/mirror-verify.spec.ts`
- Modify: `README.md`, `package.json`

**Produces:** `mirror/verification.json`, `npm run mirror:verify`.

- [ ] Write failing tests requiring every manifest route to load first-party assets locally and every unresolved third-party dependency to be reported by route and URL.
- [ ] Run `npm run test:e2e -- tests/mirror-verify.spec.ts`; expect verifier-module failure.
- [ ] Implement network interception/reporting, same-pinned-context screenshots, and strict first-party route/asset validation.
- [ ] Run format, lint, typecheck, unit tests, mirror tests, and `npm run mirror:verify`.
- [ ] Commit: `git add scripts/mirror tests/mirror-verify.spec.ts README.md package.json mirror/verification.json && git commit -m "test: verify local Webflow mirror"`.
