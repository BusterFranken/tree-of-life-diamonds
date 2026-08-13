# Customer Diamond Accounts and Tracr Integration Design

Date: 2026-08-13
Status: Approved in conversation; awaiting written-spec review

## Objective

Add a real customer account area to the source-faithful Tree of Life Diamonds mirror. Customers authenticate through an emailed magic link, save one or more diamonds by entering a valid Tracr ID, and see each saved diamond as a refined provenance card in the established site design.

Version one deliberately treats entries as **saved diamonds**, not proof of legal ownership. One-time ownership claim codes and their administration workflow are deferred.

## Product Experience

### Navigation

- Add an account control immediately to the left of the existing cart control on every mirrored route.
- Use an account/person outline icon beside the label.
- Signed out label: `Login`.
- Signed in label: `My Diamonds`.
- Desktop and mobile navigation must retain the captured header geometry and interaction behavior.
- The control leads to one canonical route: `/account`.

### Signed-out account state

The `/account` page uses the captured header, footer, spacing, colour system, Playfair Display headings, and Lato 300 body typography. It presents:

- a single `Login` page heading;
- concise copy explaining that a secure link will be emailed;
- one email field;
- one primary `Send login link` action;
- bounded states for invalid email, rate limiting, delivery failure, and successful dispatch;
- a privacy note stating that no password is required.

Magic-link callbacks return to `/account` and establish a secure server session.

### Signed-in collection state

The approved content hierarchy is:

- one page heading: `My Diamonds`;
- one description: `Discover and preserve the documented journeys of the natural diamonds that matter to you.`;
- no redundant kicker above the page heading;
- no small duplicate add button in the heading row;
- one large `+ Add another diamond` tile in the collection grid.

The empty state uses the same tile as `+ Add your first diamond` and explains that the customer should enter the Tracr ID supplied with the diamond.

### Adding and removing diamonds

Selecting the add tile opens a source-styled dialog with:

- one Tracr ID field;
- an explanation that saving a Tracr ID does not independently prove ownership;
- `Save diamond` and `Cancel` actions;
- keyboard focus containment, Escape close, and opener focus restoration.

The server accepts only normalized Tracr IDs matching the documented format (`^[a-z\d]{20,98}$`). It validates the diamond with Tracr before inserting the user-to-diamond relation. Duplicate adds are idempotent. A customer can remove a saved diamond after an explicit confirmation.

### Diamond card and details

Collection cards follow the approved visual direction: thin neutral borders, warm light surface, editorial spacing, Playfair Display title, Lato supporting text, restrained accent lines, and no generic application-dashboard styling.

The card overview contains, when returned:

- assurance and unlock status;
- Tracr ID;
- lifecycle/current stage;
- shape and carat;
- colour, clarity, cut, polish, symmetry, and fluorescence;
- provenance name/type and mine/country information;
- grading laboratory and certificate/report/inscription identifiers;
- objective-verification status.

Progressive sections expose all additional supported Tracr fields under:

- `Overview`;
- `Journey` (history/ancestry);
- `Grading`;
- `Verification`;
- `Files & media`.

Nullable fields are omitted or marked unavailable without inventing values. Locked or uninscribed records use a clearly restricted card and never imply that full provenance is available. File access uses time-limited Tracr URLs obtained through the server gateway; credentials and bearer tokens never reach the browser.

## Architecture

### Supabase boundary

Use Supabase for:

- passwordless email magic-link identity;
- session issuance and refresh;
- Postgres persistence;
- row-level security.

Required table:

`saved_diamonds`

- `id` UUID primary key;
- `user_id` UUID referencing `auth.users`;
- `tracr_id` text;
- `snapshot` JSONB containing a bounded normalized Tracr response cache;
- `snapshot_status` text;
- `snapshot_fetched_at` timestamp;
- `created_at` timestamp;
- unique constraint on `(user_id, tracr_id)`.

RLS permits an authenticated customer to select, insert, and delete only rows where `user_id = auth.uid()`. Browser code uses only Supabase's publishable project value; service-role credentials remain server-only. All server mutations also verify the authenticated user rather than trusting a submitted `user_id`.

### Tracr boundary

Use Tracr Cross-Participant Search (XPS), not the participant inventory/transfer API.

Server responsibilities:

1. Validate and normalize the requested Tracr ID.
2. Obtain an OAuth 2.0 client-credentials token from `https://auth.tracr.com/oauth/token` using server-only credentials.
3. Cache the token until shortly before expiry.
4. Query the approved XPS diamond endpoint and, when needed, history and file endpoints.
5. Validate response size, content type, status, and schema before normalization.
6. Redact upstream/provider details from public errors.
7. Apply per-user and per-address throttles below any limits later provided by Tracr.
8. Save a bounded normalized snapshot so account views do not query Tracr on every render.

Required environment values are server-only and uncommitted:

- `SUPABASE_URL`;
- `SUPABASE_PUBLISHABLE_KEY`;
- `SUPABASE_SECRET_KEY`;
- `TRACR_CLIENT_ID`;
- `TRACR_CLIENT_SECRET`;
- the final Tracr XPS base URL/version confirmed during onboarding.

### Demo and live modes

Tracr has not yet issued credentials or written commercial-display permission. Therefore:

- development and automated tests use a deterministic adapter shaped from Tracr's published schema and official simulated Diamond Experience records;
- the UI visibly marks records as `Demo` while the server is in demo mode;
- production/live mode fails closed when credentials are absent;
- production never silently substitutes demo data for a failed live request;
- raw copied Tracr website content, screenshots, or embedded Diamond Experience pages are not used;
- live branded rendering is enabled only after Tracr confirms XPS access, permitted fields, commercial display rights, privacy/DPA requirements, rate limits, file-use terms, and the production endpoint/version.

The server owns a single adapter contract so the deterministic and live providers can be exchanged without changing UI or database authority.

## Security and Privacy

- Use secure, HTTP-only, same-site session cookies where the deployment architecture permits.
- Validate callback destinations against the canonical site origin; do not accept arbitrary redirects.
- Do not expose Supabase secret/service-role values or Tracr OAuth credentials to HTML, JavaScript, logs, screenshots, or error bodies.
- Do not treat knowledge of a Tracr ID as legal ownership.
- Avoid storing Tracr bearer tokens in the database.
- Bound request and upstream response bodies and timeouts.
- Rate-limit magic-link dispatch and diamond lookup.
- Log request IDs and result categories, not email addresses, tokens, or full upstream payloads.
- Provide account sign-out and saved-diamond removal. Full account deletion/data-export workflows are deployment requirements before public launch and must follow the eventual privacy policy.

## Failure States

The user receives source-styled, non-technical messages for:

- invalid Tracr ID format;
- diamond not found;
- locked/restricted diamond data;
- ambiguous Tracr instance (`409`);
- expired authentication/session;
- lookup rate limit;
- temporary Tracr or Supabase outage;
- missing live credentials;
- duplicate saved diamond;
- unavailable file or certificate.

Unavailable upstream services never delete an existing saved snapshot. Stale cards can remain visible with a last-updated label and a retry action.

## Responsive and Accessibility Requirements

- Desktop: the card and add tile form a two-column collection grid.
- Tablet/mobile: cards stack to one column; facts reflow without horizontal overflow.
- All authentication, add, remove, tab/section, and sign-out flows work by keyboard.
- Dialogs expose a name, modal semantics, focus containment, Escape close, and focus restoration.
- Status and errors use text and live regions, not colour alone.
- Account and add icons have accessible names or remain decorative beside visible labels.
- Reduced-motion preferences disable nonessential transitions.

## Verification Strategy

Strict test-driven implementation will cover:

1. Navigation installation on every mirrored page, including mobile and idempotent reacquisition.
2. Magic-link request, callback, invalid/expired link, sign-out, and session refresh with deterministic Supabase doubles.
3. RLS policies proving one user cannot read, insert, or delete another user's saved rows.
4. Tracr ID normalization and every documented upstream response category.
5. OAuth token caching, timeout/body caps, secret non-disclosure, and rate limits.
6. Demo/live fail-closed switching.
7. Add, duplicate, remove, stale snapshot, locked result, and multiple-diamond browser flows.
8. Rendering of representative complete and sparse Tracr responses without invented values.
9. Keyboard and focus behavior.
10. Unmasked responsive screenshots at desktop, tablet, and mobile widths using the source typography and shared chrome.
11. The existing cart, quotation, acquisition, static-server, and passive mirror gates.

No real magic-link email or live Tracr call occurs in automated tests. A live smoke test is a separately approved external side effect after Supabase and Tracr credentials exist.

## External Setup and Launch Gates

Before live deployment, the owner must:

1. Create a Supabase project in the desired region.
2. Configure the final site URL and allowed magic-link callback URLs.
3. Configure a production email sender for Supabase Auth once the real domain exists.
4. Contact `support@tracr.com` for XPS technical onboarding.
5. Obtain written permission for branded commercial presentation of Tracr data.
6. Confirm API version/base URL, field permissions, pricing, quotas, SLA, privacy/DPA, cache/retention rules, file/media rights, and sandbox/test credentials.
7. Install secrets only in the deployment environment and run an explicitly approved live smoke test.

The local implementation can be built in deterministic demo mode before these external steps, but it must not be represented as a live Tracr connection.

## Deferred Scope

- Tree of Life one-time claim codes and an admin issuance screen;
- verified/legal ownership claims;
- social login, passwords, or MFA beyond Supabase's chosen magic-link flow;
- diamond transfers between customer accounts;
- bulk Tracr search;
- participant inventory management or asset transfer;
- mobile applications;
- production deployment/domain/DNS work;
- live Tracr or transactional email calls without credentials and explicit approval.

## Acceptance Criteria

- A visitor can select `Login`, request a magic link, complete a deterministic callback, and see the signed-in `My Diamonds` state.
- A signed-in customer can save any valid, retrievable Tracr ID and access it across sessions/devices through the database.
- The page uses exactly one heading and one add tile with the approved copy and source-faithful typography.
- Cards faithfully represent all normalized available Tracr data and clearly handle restricted/missing fields.
- Users can remove their own saved diamonds and cannot access another user's rows.
- Secrets never appear client-side.
- Live mode fails closed without Supabase/Tracr configuration; demo mode is explicit.
- Existing mirror/cart/quotation behavior remains green.
- The full implementation is committed and pushed only after detached review finds no unresolved Critical or Important issues.
