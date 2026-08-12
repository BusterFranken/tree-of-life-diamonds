# Local Cart and Quotation Design

## Status

Approved in conversation on 2026-08-12. This specification records the approved product and architecture decisions. It does not authorize implementation until the user has reviewed this written artifact and a separate implementation plan has been produced.

## Context

The local source-faithful mirror preserves the published Webflow presentation, but the captured Webflow Commerce runtime refuses cart actions on insecure HTTP and depends on remote commerce, CSRF, and checkout services that are intentionally absent from the local static server. The desired replacement is a fully local cart and a quotation-only handoff. No payment or order placement will occur.

The quotation recipient is initially `vuurvogel33@gmail.com`. Delivery will use Resend through a server-side API key.

## Goals

- Preserve the captured Webflow HTML/CSS presentation and responsive behavior.
- Replace Webflow Commerce interactions with a reliable local cart.
- Persist cart contents across browser restarts.
- Convert every checkout path into a quotation request.
- Send a real quotation-request email without exposing credentials to the browser.
- Make it explicit that a diamond expert will contact the customer personally.
- Retain the cart and entered form data on delivery failure; clear the cart only after confirmed success.

## Non-goals

- Processing payments or collecting card details.
- Placing binding orders.
- Emulating Webflow Commerce GraphQL, CSRF, checkout, or payment APIs.
- Collecting a full shipping address.
- Rebuilding the mirrored presentation in React.
- Treating client-supplied names, prices, or totals as authoritative.

## Chosen approach

Use a mirror-native local commerce adapter. The captured Webflow document remains the presentation layer. A small local JavaScript module attaches behavior to its existing product forms, cart drawer, quantity controls, and quotation form. A narrowly scoped server endpoint validates and sends quotation requests.

Alternatives considered and rejected:

1. Rebuilding commerce pages in React would offer a conventional component model but materially increases visual-parity risk.
2. Emulating Webflow Commerce would be complex, brittle, and unnecessarily coupled to undocumented remote behavior.

## Architecture

```text
Captured product form
        |
        v
Local commerce adapter ----> versioned browser localStorage
        |                                  |
        v                                  v
Captured cart drawer ------------> quotation page
                                           |
                                           v
                                  POST /api/quotation
                                           |
                                           v
                                  Resend email delivery
                                           |
                                           v
                                  vuurvogel33@gmail.com
```

The adapter intercepts commerce actions before the captured Webflow runtime can show its insecure-site warning or initiate remote commerce requests. It updates the source-shaped DOM rather than replacing it with a new UI.

The local server continues to serve captured files for `GET` and `HEAD`, adds a single application endpoint for `POST /api/quotation`, and redirects `/checkout` to `/request-for-quotation`.

## Product catalogue and trust boundary

The local catalogue is the authoritative source for product identity and presentation. Each catalogue record must provide the stable product/SKU identifiers needed by captured forms plus the display name, category, image, listed price, and available product options.

Browser cart entries store only:

- Stable product or SKU identifier
- Quantity
- Selected ring size when applicable

The browser does not authoritatively store product names, prices, images, or totals. Both the UI and server resolve those values from the local catalogue. The server rejects unknown products, unavailable options, malformed quantities, and empty carts, and independently recalculates the estimated total.

## Cart behavior

The cart uses a versioned `localStorage` key and a schema that can be migrated or safely discarded if corrupted.

- Identical products with the same ring size combine into one line item.
- The same ring in different sizes remains separate.
- Ring size is required before adding a ring.
- Quantities are integer-bounded to a sensible maximum.
- Adding an item updates the count, renders the populated state, and opens the existing drawer.
- Quantity edits and removal update storage, count, subtotal, and empty/populated state immediately.
- Drawer opening, closing, backdrop interaction, Escape handling, and focus behavior follow the captured interface.
- Cart contents survive reloads and browser restarts.
- Invalid or obsolete stored entries are ignored without breaking the page.
- The cart is cleared only after the server confirms successful quotation delivery.

The cart CTA reads `Request quotation` and navigates to `/request-for-quotation`. `/checkout` redirects to the same canonical experience so card fields and payment actions are never reachable.

## Quotation experience

The existing captured quotation presentation is the visual foundation. The form collects:

- First name — required
- Email address — required
- Phone number — required
- Residence — required
- Message — optional

The page includes a read-only cart summary with product, quantity, ring size where applicable, listed price, and estimated total. Copy states that this is a quotation request rather than an order or payment, and that final pricing will be confirmed by an expert.

The primary action is `Request quotation`. A successful request clears the cart and uses the source-styled success state with this meaning:

> Thank you for your request. One of our diamond experts will contact you personally shortly to discuss your selection and prepare your quotation.

An empty cart displays a source-styled explanation and a route back to the collection. A failed submission preserves the cart and entered fields and displays a source-styled retry message. It must never show a success state unless the server has accepted delivery.

No card details, shipping address, payment information, or binding order confirmation are requested or displayed.

## Email delivery

`POST /api/quotation` accepts JSON from the same origin. After validation and catalogue resolution, it sends both plain-text and HTML email through Resend to `vuurvogel33@gmail.com`.

The email contains:

- Customer name and contact fields
- Optional message
- Each resolved product, quantity, ring size, listed unit price, and line estimate
- Recalculated estimated total
- Submission timestamp and a non-sensitive request identifier

The customer's email address is used as `Reply-To`. The Resend API key, recipient, and sender are server-side environment variables. Development may use a Resend-permitted test sender; production uses a verified business-domain sender without changing browser code.

If email configuration is missing, Resend rejects the request, or delivery cannot be accepted, the endpoint returns a structured failure and does not tell the browser to clear the cart.

## Validation, privacy, and abuse controls

- Accept only `application/json` with a strict maximum body size.
- Enforce field presence, type, length, and email-format constraints.
- Escape all customer-controlled content in HTML email.
- Validate products, sizes, and quantities against the server-side catalogue.
- Recalculate all pricing server-side.
- Require a same-origin request and reject unsupported methods.
- Include an invisible honeypot field.
- Apply basic in-memory rate limiting suitable for the local/single-instance server.
- Keep API credentials out of committed files and client bundles.
- Do not persist customer details to repository files or browser storage.
- Avoid logging full customer messages or other unnecessary personal data.

## Failure handling

- Corrupt local cart data: recover to the valid subset or an empty cart.
- Missing required product option: keep the user on the product form and use its existing validation styling.
- Catalogue mismatch: reject the affected line rather than submitting untrusted details.
- Network or server error: keep cart and form data, show retry state.
- Missing server email configuration: return an explicit configuration error without exposing secrets.
- Resend rejection: return a delivery failure and keep the cart.
- Duplicate click: disable the submit action while one request is in flight.
- Reload during form completion: cart persists; personal form fields are not deliberately stored.

## Presentation constraints

- Reuse the captured DOM structure, class names, fonts, images, spacing, breakpoints, transitions, and success/error states wherever they already exist.
- Add only minimal CSS required for states that have no captured equivalent.
- Do not reintroduce a Webflow badge or visible Webflow branding.
- Do not mask screenshot regions or accept unexplained visual differences.
- Keep non-commerce routes and existing mirrored presentation unchanged.

## Verification and acceptance criteria

Automated browser and server tests must cover:

1. A diamond can be added without the insecure-site alert.
2. A ring cannot be added without a size; a valid size is retained.
3. Identical lines combine and different ring sizes remain distinct.
4. Cart count, empty/populated states, quantity updates, removal, subtotal, and drawer controls work at desktop and mobile viewports.
5. Cart contents survive reload and a new browser context using the same storage profile.
6. No Webflow Commerce, payment, CSRF, or checkout request occurs during local cart flows.
7. `/checkout` redirects to `/request-for-quotation`.
8. The quotation summary and estimated total match the server-trusted catalogue.
9. Empty, invalid, oversized, cross-origin, honeypot, and rate-limited submissions are rejected.
10. A mocked successful Resend response sends the complete expected payload, clears the cart, and displays the diamond-expert confirmation.
11. A mocked delivery failure preserves the cart and form fields and displays the retry state.
12. The generated email escapes user input and uses the customer email as `Reply-To`.
13. Existing mirror acquisition, serving, verification, and non-commerce page checks remain green except for any explicitly documented pre-existing runtime-boundary status.

Visual verification compares the cart's empty and populated states and the quotation page at supported desktop, tablet, and mobile viewports against the captured source styling. Differences must be investigated rather than hidden. Resend is mocked for deterministic automated tests; an optional controlled smoke check confirms real delivery after credentials are configured.

## Configuration and operations

Expected uncommitted environment variables:

- `RESEND_API_KEY`
- `QUOTATION_TO_EMAIL` (defaults operationally to `vuurvogel33@gmail.com` only if the implementation plan explicitly approves a default)
- `QUOTATION_FROM_EMAIL`

Project documentation will explain local startup, safe credential configuration, the Resend sender-domain requirement, and how to run deterministic tests without sending live email.

## Delivery boundary

Implementation is complete only after the planned TDD sequence, detached review, browser verification, and repository checks pass; the localhost server is running with the new flow; the approved changes are committed and pushed to the existing public GitHub repository; and any credential-dependent live-email smoke test is clearly distinguished from mocked verification.
