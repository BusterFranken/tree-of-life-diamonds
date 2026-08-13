# Customer Diamond Accounts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a source-styled `/account` experience with passwordless Supabase accounts, per-user saved Tracr diamonds, a protected Tracr XPS gateway, and an explicit deterministic demo mode until external credentials and display permission exist.

**Architecture:** Extend the existing dependency-light mirror server with focused auth, repository, and Tracr provider modules rather than exposing vendor credentials in the browser. Generate the local account page and shared account navigation through the idempotent mirror installer, then drive it with a separate browser client so the existing cart/quotation adapter remains bounded. Real Supabase and Tracr adapters implement the same interfaces as deterministic demo adapters, making absent credentials visible and fail-closed rather than silently fabricating live results.

**Tech Stack:** Node.js ESM HTTP server, browser JavaScript, Supabase Auth/Postgres REST APIs, Tracr XPS OAuth 2.0, Vitest, Playwright, captured Webflow HTML/CSS.

**Spec:** `docs/superpowers/specs/2026-08-13-customer-diamond-accounts-design.md`

## Global Constraints

- The customer-facing term is “saved diamonds”; knowledge of a Tracr ID must never be presented as verified/legal ownership.
- The canonical route is `/account`; signed-out navigation says `Login`, signed-in navigation says `My Diamonds`, with an account icon immediately left of the cart.
- The page has exactly one `My Diamonds` heading, the approved sentence “Discover and preserve the documented journeys of the natural diamonds that matter to you.”, no provenance kicker, no small duplicate add action, and exactly one large add tile.
- Headings use the captured Playfair Display styles; body text uses captured Lato 300 styles and existing spacing/colour tokens.
- Supabase secret/service-role values, Tracr client credentials, OAuth tokens, and upstream raw errors never reach browser assets or public error bodies.
- `saved_diamonds` is unique per `(user_id, tracr_id)` and RLS restricts every user to their own rows.
- Tracr IDs match `^[a-z\d]{20,98}$`; invalid, missing, locked, ambiguous, unavailable, stale, duplicate, and file-unavailable states are explicit.
- Demo mode is visibly labeled and deterministic. Live mode fails closed without configuration and never substitutes demo data after a live failure.
- No live magic-link email or Tracr request runs in automated tests or during implementation.
- Generated mirror outputs are deterministic, source and installed clients are byte-identical, and reacquisition remains idempotent.
- Preserve the unrelated unstaged `tsconfig.tsbuildinfo` change and all existing cart/quotation behavior.

---

### Task 1: Tracr domain model and protected provider boundary

**Files:**
- Create: `scripts/mirror/tracr.mjs`
- Create: `scripts/mirror/demo-tracr-records.mjs`
- Test: `tests/tracr.spec.ts`
- Modify: `README.md`

**Interfaces:**
- Produces `normalizeTracrId(value): string` and `normalizeTracrDiamond(payload): NormalizedDiamond`.
- Produces `createDemoTracrProvider({ now? }): TracrProvider`.
- Produces `createTracrXpsProvider({ clientId, clientSecret, authUrl, baseUrl, fetchImpl?, now?, requestTimeoutMs?, maxResponseBytes? }): TracrProvider`.
- `TracrProvider.getDiamond(tracrId)` returns `{ diamond, fetchedAt, mode: "demo" | "live" }`.
- `TracrProvider.getHistory(tracrId)` returns a normalized ordered history array.
- `TracrProvider.getFile(tracrId, fileHash)` returns the approved upstream redirect URL without following it.

- [ ] **Step 1: Write failing domain/provider tests**

Cover exact ID trimming/lowercasing and rejection, representative complete/sparse/locked V1/V2 normalization, preservation of documented extra scalar/object fields under bounded `details`, no invented null values, OAuth client-credentials request shape, bearer header, token reuse and pre-expiry refresh, diamond/history/file requests, response/content-type/body caps, timeout, status mapping (`401/403`, `404`, `409`, `422`, `429`, `5xx`), raw-error redaction, and live configuration rejection. Assert the deterministic provider returns only official-schema-shaped simulated records with `mode:"demo"`.

- [ ] **Step 2: Run the focused tests and record RED**

Run: `npm run test:e2e -- tests/tracr.spec.ts`

Expected: failure because `scripts/mirror/tracr.mjs` does not exist.

- [ ] **Step 3: Implement the minimal domain and provider modules**

Use a single typed-by-contract normalized object:

```js
{
  tracrId, parentId, lifecycleState, currentStage, assuranceLevel,
  unlockStatus, provenance, rough, polished, grading,
  objectiveVerification, assets, history, details
}
```

Token caching must be in memory only. Parse JSON through a capped stream reader and abort every upstream call on timeout. Map upstream outcomes to stable internal codes without returning provider bodies.

- [ ] **Step 4: Run GREEN and quality gates**

Run:

```bash
npm run test:e2e -- tests/tracr.spec.ts
npm run lint
npm run typecheck
npx prettier --check scripts/mirror/tracr.mjs scripts/mirror/demo-tracr-records.mjs tests/tracr.spec.ts README.md
git diff --check
```

Expected: all pass.

- [ ] **Step 5: Commit Task 1**

```bash
git add scripts/mirror/tracr.mjs scripts/mirror/demo-tracr-records.mjs tests/tracr.spec.ts README.md
git commit -m "feat: add protected Tracr provider boundary"
```

---

### Task 2: Account session and saved-diamond server APIs

**Files:**
- Create: `scripts/mirror/account.mjs`
- Create: `scripts/mirror/supabase-account.mjs`
- Create: `scripts/mirror/demo-account.mjs`
- Create: `supabase/migrations/202608130001_saved_diamonds.sql`
- Test: `tests/account-api.spec.ts`
- Modify: `scripts/mirror/serve.mjs`
- Modify: `tests/mirror-serve.spec.ts`
- Modify: `README.md`

**Interfaces:**
- Produces `createAccountHandler({ auth, repository, tracrProvider, origin, rateLimiter?, now? })`.
- `auth.requestMagicLink(email, redirectTo)`, `auth.verifyMagicLink(tokenHash, type)`, `auth.getUser(accessToken)`, `auth.refresh(refreshToken)`, `auth.signOut(accessToken)`.
- `repository.list(userId)`, `repository.upsert(userId, tracrId, snapshot)`, `repository.remove(userId, tracrId)`.
- `createMirrorServer` accepts `accountHandler` and routes only normalized exact `/api/account/*` paths to it.

- [ ] **Step 1: Write failing real-HTTP API tests**

Test exact methods/content types/origin checks/body caps and stable JSON contracts for:

- `POST /api/account/magic-link`;
- `GET /api/account/callback?token_hash=...&type=email`;
- `POST /api/account/refresh`;
- `POST /api/account/logout`;
- `GET /api/account/session`;
- `GET /api/account/diamonds`;
- `POST /api/account/diamonds`;
- `DELETE /api/account/diamonds/{tracrId}`;
- `GET /api/account/diamonds/{tracrId}/history`;
- `GET /api/account/diamonds/{tracrId}/files/{hash}`.

Assert secure HTTP-only same-site cookies, exact callback token/type parsing, authenticated user authority, duplicate idempotency, lookup-before-save, stale snapshot preservation on outage, per-address/per-user rate limits, method gates, unread chunked-body closure, and no secret/upstream leakage.

- [ ] **Step 2: Run the focused tests and record RED**

Run: `npm run test:e2e -- tests/account-api.spec.ts tests/mirror-serve.spec.ts`

Expected: account module/routes absent while existing mirror-server tests remain green.

- [ ] **Step 3: Implement account orchestration and deterministic demo adapters**

The demo auth adapter must generate deterministic local sessions without sending email, visibly report `mode:"demo"`, and remain inaccessible when `ACCOUNT_MODE=live`. The demo repository stores session-scoped data in memory for automated/local development only.

- [ ] **Step 4: Implement Supabase HTTP adapters and migration**

Use Supabase's documented Auth and REST endpoints server-side. Configure the Magic Link email template to send `token_hash={{ .TokenHash }}&type=email` to the exact account callback; verify that token server-side and keep the resulting access/refresh tokens in server-managed cookies. Never accept a submitted `user_id`; derive it from the verified session. The migration must create the table, unique constraint, indexes, enable RLS, and add explicit select/insert/update/delete policies using `auth.uid() = user_id`.

- [ ] **Step 5: Wire exact routes into the mirror server and CLI configuration**

`ACCOUNT_MODE=demo` selects deterministic adapters. `ACCOUNT_MODE=live` requires all Supabase and Tracr settings at startup; missing values yield a bounded unavailable state. Unset mode defaults to disabled, not demo, outside tests. Keep quotation routing unchanged.

- [ ] **Step 6: Run GREEN and quality gates**

Run:

```bash
npm run test:e2e -- tests/account-api.spec.ts tests/mirror-serve.spec.ts tests/tracr.spec.ts
npm run lint
npm run typecheck
npx prettier --check scripts/mirror/account.mjs scripts/mirror/supabase-account.mjs scripts/mirror/demo-account.mjs scripts/mirror/serve.mjs tests/account-api.spec.ts tests/mirror-serve.spec.ts supabase/migrations/202608130001_saved_diamonds.sql README.md
git diff --check
```

Expected: all pass.

- [ ] **Step 7: Commit Task 2**

```bash
git add scripts/mirror/account.mjs scripts/mirror/supabase-account.mjs scripts/mirror/demo-account.mjs scripts/mirror/serve.mjs tests/account-api.spec.ts tests/mirror-serve.spec.ts supabase/migrations/202608130001_saved_diamonds.sql README.md
git commit -m "feat: add customer account APIs"
```

---

### Task 3: Deterministic account page and shared navigation installation

**Files:**
- Create: `scripts/mirror/account-page.mjs`
- Create: `scripts/mirror/client/local-account.js`
- Create: `tests/mirror-account-install.spec.ts`
- Modify: `scripts/mirror/install-local-commerce.mjs`
- Modify: `scripts/mirror/acquire.mjs`
- Modify: `tests/mirror-acquire.spec.ts`
- Generate: `mirror/site/account/index.html`
- Generate: `mirror/site/local-account/local-account.js`
- Modify generated: all `mirror/site/**/*.html`
- Modify: `mirror/manifest.json`

**Interfaces:**
- Produces `renderAccountPage({ shellHtml }): string` using captured shared header/footer and source CSS/assets.
- Extends `installLocalCommerce` (rename only if required by clarity) to install exactly one account client, exactly one account nav control per route, and regenerate `/account` idempotently.
- Browser client consumes only the same-origin `/api/account/*` contracts from Task 2.

- [ ] **Step 1: Write failing installer/generation tests**

Use real temporary HTML fixtures and the committed mirror to require:

- one account link/icon immediately before the cart on all 125 captured routes plus `/account`;
- relative-path-safe navigation and script URLs at root and nested product routes;
- one deterministic `/account` page with captured header/footer/CSS ordering;
- exactly one heading, approved copy, no provenance kicker, no small duplicate button, and one add tile;
- Playfair/Lato source classes rather than duplicated arbitrary font styling;
- exact raw-text preservation, traversal containment, marker ambiguity rejection, and installer idempotency;
- manifest inclusion of `/account` and local-account assets without weakening the known nine runtime diagnostics.

- [ ] **Step 2: Run focused tests and record RED**

Run: `npm run test:e2e -- tests/mirror-account-install.spec.ts tests/mirror-acquire.spec.ts`

Expected: new account generator/client/route assertions fail for missing behavior.

- [ ] **Step 3: Implement generator and parsed-markup installation**

Reuse the existing safe opening-tag scanner. Do not run replacements across executable/raw-text bodies. Derive header/footer/source asset paths from a known captured shell, generate semantic account main markup, and install account assets before captured Webflow runtime.

- [ ] **Step 4: Integrate deterministic reacquisition**

Run the installer from acquisition after source routes/assets/catalog exist. Add `/account` as a local synthetic manifest route with dependencies derived from its generated HTML. Reacquisition must replace stale generated output and preserve content-addressed source assets.

- [ ] **Step 5: Run GREEN and artifact audits**

Run:

```bash
npm run test:e2e -- tests/mirror-account-install.spec.ts tests/mirror-acquire.spec.ts
npm run mirror:install-commerce -- --manifest mirror/manifest.json --root mirror/site --client scripts/mirror/client/local-commerce.js
cmp scripts/mirror/client/local-account.js mirror/site/local-account/local-account.js
rg -l 'data-local-account-nav="true"' mirror/site -g '*.html' | wc -l
rg -n 'Your provenance collection|class="[^"]*account.*small.*add' mirror/site/account/index.html
npm run lint
npm run typecheck
npx prettier --check scripts/mirror/account-page.mjs scripts/mirror/client/local-account.js scripts/mirror/install-local-commerce.mjs tests/mirror-account-install.spec.ts tests/mirror-acquire.spec.ts
git diff --check
```

Expected: focused tests pass; account client source/generated bytes match; every route has one nav entry; forbidden copy/action audit is empty.

- [ ] **Step 6: Commit Task 3**

```bash
git add scripts/mirror/account-page.mjs scripts/mirror/client/local-account.js scripts/mirror/install-local-commerce.mjs scripts/mirror/acquire.mjs tests/mirror-account-install.spec.ts tests/mirror-acquire.spec.ts mirror/site mirror/manifest.json
git commit -m "feat: install source-styled account page"
```

---

### Task 4: Complete account browser behavior and responsive diamond cards

**Files:**
- Modify: `scripts/mirror/client/local-account.js`
- Generate: `mirror/site/local-account/local-account.js`
- Test: `tests/mirror-account.spec.ts`
- Create: `playwright.mirror-account.config.ts`
- Modify: `README.md`

**Interfaces:**
- Uses Task 2 same-origin API and Task 3 semantic account markup.
- Produces signed-out, magic-link-sent, callback, signed-in empty, add-dialog, populated, locked, sparse, stale, error, remove, and sign-out UI states.

- [ ] **Step 1: Write failing real-browser behavior tests**

Against real local HTTP servers with deterministic account/Tracr providers, cover:

- `Login`/`My Diamonds` nav labels and route navigation;
- magic-link request success/failure, deterministic callback, session restore/refresh, and sign-out;
- empty account and exactly one add tile;
- valid add, invalid/not-found/ambiguous/rate-limited/unavailable states;
- duplicate idempotency, multiple cards, remove confirmation/cancel/confirm;
- complete/sparse/locked/stale card data and every normalized detail section;
- history and file gateway behavior;
- no Tracr/Supabase credential or direct upstream request in browser traffic;
- dialog semantics, focus trap, Space/Enter/Escape, live-region errors, opener restoration;
- desktop 1440, tablet 768, and mobile 390 layouts with no horizontal overflow.

- [ ] **Step 2: Run focused browser tests and record RED**

Run: `npx playwright test -c playwright.mirror-account.config.ts tests/mirror-account.spec.ts`

Expected: behavior tests fail because the client does not yet implement state/rendering.

- [ ] **Step 3: Implement minimal state controller and semantic rendering**

Keep all text rendering through DOM APIs (`textContent`, element creation), never `innerHTML` with upstream data. Render known overview fields first and recursively render remaining bounded normalized `details` as labeled definition groups so every available field remains accessible without bloating the collection summary.

- [ ] **Step 4: Implement dialog, session, and card interactions**

Use one add dialog, source-shaped buttons/fields, focus containment/restoration, and explicit busy/live states. Never persist auth tokens or Tracr payloads in localStorage. The server cookie remains account authority.

- [ ] **Step 5: Run GREEN, responsive, and privacy gates**

Run:

```bash
npx playwright test -c playwright.mirror-account.config.ts tests/mirror-account.spec.ts
npm run test:mirror-commerce
npm run test:e2e -- tests/account-api.spec.ts tests/tracr.spec.ts tests/mirror-account-install.spec.ts tests/mirror-acquire.spec.ts tests/mirror-serve.spec.ts tests/mirror-verify.spec.ts
npm test
npm run lint
npm run typecheck
npx prettier --check scripts/mirror/client/local-account.js mirror/site/local-account/local-account.js tests/mirror-account.spec.ts playwright.mirror-account.config.ts README.md
cmp scripts/mirror/client/local-account.js mirror/site/local-account/local-account.js
git diff --check
```

Expected: all deterministic suites and byte checks pass.

- [ ] **Step 6: Commit Task 4**

```bash
git add scripts/mirror/client/local-account.js mirror/site/local-account/local-account.js tests/mirror-account.spec.ts playwright.mirror-account.config.ts README.md
git commit -m "feat: complete customer diamond account flow"
```

---

### Task 5: Whole-branch acquisition, passive verification, and operational handoff

**Files:**
- Modify generated: `mirror/manifest.json`
- Modify generated: `mirror/verification.json`
- Modify generated: `mirror/site/**`
- Modify: `README.md`
- Create ignored report: `.superpowers/sdd/2026-08-13-customer-diamond-accounts/task-5-report.md`

**Interfaces:**
- Consumes every preceding task and produces final reproducible mirror artifacts and setup documentation.

- [ ] **Step 1: Run a fresh live source acquisition**

Run: `npm run mirror:acquire`

Expected: 125/125 source routes acquired plus local `/account` generated; command retains the exact previously documented nine unresolved shared-Webflow runtime diagnostics and no new category. Confirm the account route, navigation, generated client, catalog, hashes, and all first-party assets are complete.

- [ ] **Step 2: Run passive 126-route verification**

Run: `ACCOUNT_MODE=demo npm run mirror:verify`

Expected: all 126 routes verified; zero bad route responses, bad local requests, first-party leaks, unsupported CSRF requests, unreported third-party requests, or route errors. Exit remains nonzero solely while the manifest honestly contains the known nine runtime diagnostics. Audit all screenshot files against recorded SHA-256 and byte lengths.

- [ ] **Step 3: Run every deterministic gate fresh**

Run:

```bash
npx playwright test -c playwright.mirror-account.config.ts tests/mirror-account.spec.ts
npm run test:mirror-commerce
npm run test:e2e -- tests/tracr.spec.ts tests/account-api.spec.ts tests/mirror-account-install.spec.ts tests/mirror-acquire.spec.ts tests/mirror-serve.spec.ts tests/mirror-verify.spec.ts
npm test
npm run lint
npm run typecheck
npm run build
git diff --check
```

Expected: every deterministic command exits zero.

- [ ] **Step 4: Audit production boundaries and documentation**

Confirm secrets do not occur under `mirror/site`, demo UI is labeled, live mode refuses missing configuration, SQL RLS policies are complete, setup instructions cover Supabase project/callback/migration and Tracr onboarding/permission without asking users to paste secrets into chat, and no live external message/request was sent.

- [ ] **Step 5: Commit refreshed artifacts and handoff**

```bash
git add mirror/manifest.json mirror/verification.json mirror/site README.md
git commit -m "test: verify customer diamond accounts"
```

Record exact commands, counts, expected nine-diagnostic boundary, screenshot audit, and commits in the task report and SDD ledger. Do not stage `tsconfig.tsbuildinfo`.
