# Checkout And Payment (Blocks 13.1-13.4)

## Phase 8G.3: current customer payment boundary

Use the [current integration and exact file inventory](../../README.md#phase-8g3-customer-payment-integration).
Authentication and browser payments share credentialed customer HTTP transport on
localhost **3003**. Fresh catalogue/stock/coupon/financial and billing validation remain
in the existing Order Context. Fixed fulfilment mapping permits only validated synthetic
recipient name, email/mobile and delivery address, not arbitrary authored values,
billing addresses, ownership fields or payment credentials.

Checkout, Payment and Confirmation are verified-customer pages. There is no anonymous
recovery/Confirmation exception or anonymous payment fallback. Identity/session-rotation
and activation guards span preparation, CSRF, final dispatch and GET recovery. Payment
401 or verified response-owner mismatch requests the existing auth reconciliation.
Timeout/cancellation/unavailability never prove logout or payment cancellation.

Owner/source v2 recovery references retain original purchased-line provenance across
logout/refresh/switching without exposing another scope. Unknown/processing allow GET
only and block new submission IDs for that customer's source. Lost references use the
approved unresolved-discovery GET; null cannot establish previous payment failure.
Confirmed pre-admission rejections can release only their new marker, never retry
automatically. Original provenance must be durable before POST.

Confirmation uses the authorized immutable backend snapshot, not a current-catalogue
recalculation or unrelated customer draft. COD remains due on delivery. Journaled cart
cleanup requires matching order/submission/owner/source/original purchased quantities
and live access; standalone/historical entries show cleanup pending and do not modify
the cart. Preserve unrelated products, variants and extra quantities.

The sections below describe earlier accepted stages. Their anonymous API/raw recovery
and blanket "no customer network data" exclusions are historical, superseded by this
bounded fixed synthetic fulfilment contract. Hosted payments, provider reconciliation,
cross-tab cart transactions and production privacy policies remain out of scope.

## Phase 8F: verified customer access and draft ownership

Checkout/new Payment are centrally gated before Eager initialization. See the
[Phase 8F contract](../../README.md#phase-8f-header-authentication-and-protected-navigation).
Order Context rechecks authentication and activation epoch after asynchronous preparation
and at actual dispatch. Recovery-only access uses `checkPendingPayment`, never POSTs or
initializes payment/billing forms. Public legacy Confirmation hides customer recipient
details unless the current verified customer owns the associated draft.

Use draft v4 with `ownerCustomerId`, never an auth snapshot or session credential.
`initializeCheckoutDraft(customerId)` requires a verified UUID; further initialization
without an argument reuses an established scope only. Legacy/unowned/mismatched drafts
are discarded. Uncertain authentication suspends sensitive writes/getters; confirmed
logout/identity change clears customer details in both sources and fails closed on errors.
Guest commerce/preferences, payment references and completed-cart journals are preserved.
Existing payment/order endpoints remain unowned; Phase 8G is mandatory before secure
customer checkout/order history. Foreground/BFCache revalidation is implemented, not
immediate cross-tab invalidation.

## Contact Names And Form Layout (Stage 3)

The Contact profile now requires `firstName` and `lastName` text fields with
`given-name` / `family-name` autocomplete. Both reuse the former Unicode name rules
(200 characters each; spaces, apostrophes, hyphens and periods permitted).
The schema profile adapts the existing sole `fullName` sheet row into two fields;
the block creates no input elements. Explicit modern sheets are also supported;
mixed old/new name definitions reject. No DA update is needed for current authoring.
The exact optional modern sheet is documented in the Contact block README.

Core spans are 6/6/6/2/4: equal First/Last and Email/Phone rows when space permits,
with country code and mobile kept together when fields stack. Phone errors remain
inside their original field wrappers. Shared form subgrid rows align labels/controls,
use a four-pixel error gap, and avoid reserved empty helper/error rows.
Disabled controls do not display errors or `aria-invalid=true`; validators still
report missing/unverified mandatory geography and block checkout. State/City no longer
show prerequisite instructions; API-loading/error/retry feedback is retained.

Owned draft v4 allows firstName/text and lastName/text with the fixed expiry.
An original fullName inside an owned draft is preserved verbatim and shown as
reference until both new fields are completed; it is never split or used to satisfy
the new mandatory fields. Confirmation derives fullName from completed trimmed names,
falling back to retained legacy data for existing orders. Payment eligibility validates
the new fields via the same schema and positive draft allowlist; no payment payload changes.

## Location Service (Stage 2)

Contact, Delivery and Billing use the shared `scripts/services/location-service.js`
with CountriesNow GET codes, flag images, states `/q` and state/cities `/q` endpoints.
`supportedCountryCodes` in `scripts/config/countries.js` initially contains IN/US;
extend national-phone and postal rules before enabling another country.
Responses require valid envelopes and metadata, HTTPS flags and matching country/state
parents. Exact duplicates are removed and options sorted. Successful lookups are cached,
in-flight requests shared, and failed requests remain retryable. Requests time out after
10 seconds; responses are bounded to 2 MiB and 5,000 entries. No customer data is sent.

Existing sheets and schema references are unchanged. Legacy providers remain only for
schema compatibility and saved-ID lookup, not availability validation. Active state/city
runtime lists support 5,000 options; other runtime/authored option sets retain 200.
New state/city values are provider names. Existing IDs resolve through their original
parent/name mapping, including IN-KA-MYS to the provider's Mysore name.
Parent changes clear children immediately. Per-instance generations reject stale UI
updates, and controls enable as their corresponding options become ready.

Draft restoration keeps typed geographical selections while options load; failures
preserve entered fields. Required selections cannot pass validation until verified
against the same API-backed options displayed by the form. Payment's headless entry
loads delivery geography before becoming ready. Confirmation supports both legacy IDs
and new name values. No draft format, payment payload, backend or DA authoring changes.

Checkout forms opt out of the generic visible error summary (`errorSummary: false`).
Field errors stay below controls, untouched fields remain clear, blur reviews fields,
corrections update immediately, and explicit validation reveals/focuses invalid fields.
Loading/retry errors and checkout-level blocking messages remain.

Direct browser GET checks from localhost:3000 passed for all four routes for IN/US.
Provider geography is not authoritative: India includes obsolete subdivisions and
city data mixes municipalities, counties and alternative spellings.

## Block 13.4 Address And Draft Extension

`checkoutDetails` adds independent `billingAddress` and `billingSameAsDelivery: true`.
Existing Address APIs take an optional final mode (`delivery` by default, or `billing`);
`setBillingSameAsDelivery(boolean)` updates the preference. Effective billing is derived
from delivery when checked, never copied over the independent draft. Payment requires
exactly one mounted billing-configured Address and validates its effective values for
all methods through Order Context, revealing/focusing independent errors on submission.
Checkout's existing delivery-only composition is unchanged.

Writes now use `product-discovery.checkout-draft.v4.<source>` with exact envelope
`{version:4,ownerCustomerId,source,checkoutId,createdAt,expiresAt,contact,deliveryAddress,billingAddress,billingSameAsDelivery}`.
Address branches share the existing positive ID/type allowlist. Read only matching
verified owners; discard v1/v2/v3 rather than migrating unowned customer values.
Restoration never writes or renews expiry. The POC Payment flow associates the current order ID through
the existing source-scoped draft reference without adding PII.
Invalid newer drafts cannot fall back to older versions. Clear/expiry removes all versions.
Retain the fixed 30-minute lifetime,
schema-aware parent-first restoration, newer-edit protection and storage failure rules.
No new storage service, localStorage/customer network data or payment payload fields.
These rules supersede historical v1-only/Billing exclusions below.

## Block 13 Simplified POC Payment (Current)

Retain the shared App State, Order Context, mounted Checkout/Billing validation,
catalogue, pricing, currency, shipping, coupons and checkout draft. Pay refreshes
these shared inputs, compares the current payable Money with the backend calculation,
and stops for review if the amount changed.

Mock mode uses `POST /v1/orders` with a UUID idempotency key,
`GET /v1/submissions/{submissionId}`, `GET /v1/orders/{orderId}`, and the existing
fixed non-payable `GET /v1/upi/qr`. Card and both UPI options call the backend's
configured MockAPI adapter; it sends only `{}`. Card values and UPI IDs never enter
requests or storage. COD is accepted locally, unpaid, and never sent to MockAPI.

App State contains only the current submission status and identifiers, its result,
and transient QR data. Uncertain responses reuse the same submission ID for a status
check. Processing expires to `unknown` after 30 seconds; prior failed, timed-out, or
abandoned submissions do not block a new purchase. Completed snapshots are stored in
the isolated `payments-poc.sqlite`; Confirmation uses `?orderId=...`, loads by ID,
and subtracts purchased cart quantities once. No customer data enters the order API.

The legacy Gate 3 contract below is historical and inactive for mock mode. Do not
restore session creation, persisted quote/attempt history, checkout predecessor
relationships, reconciliation, or Razorpay in the active POC flow. See the
[Payment block contract](../../blocks/payment/README.md).

## Legacy Block 13.0 Architecture (Historical, Inactive)

## Ownership And APIs

- `createPaymentService({fetchImpl?, configuration?, origin?, now?})` is lazy and
	DOM/rendering-independent. `initialize()` explicitly bootstraps/recovers and
	returns frozen `{expiresAt, recovery, recoveryRequired}` without the capability.
- `execute(operation, input, {operationId?, signal?})` returns frozen
	`{data, expiresAt, recoveryRequired}`. DTOs and exact input/output mappings are in
	`scripts/models/payment.d.ts`. Supported operations are `quote`, `createAttempt`,
	`getAttempt`, `verifyAttempt`, `cancelAttempt`, `reconcileAttempt`, `resumeAttempt`,
	`getCheckout`, `history`, `createCheckout`, `completeCheckout`, `closeCheckout`, `getUpiQr`.
	Only explicit calls perform these actions; recovery never invokes them implicitly.
- `createAttempt`, `resumeAttempt` and `createCheckout` require `operationId`.
	The service reserves one random key and detached payload per operation ID,
	rejects payload changes, coalesces identical requests and serializes mutations.
	Replays reuse the original key/body. At most 128 intents are retained per service;
	there is no automatic eviction/replacement of uncertain intents.
- `dispose()` is final: abort outstanding transport, discard the capability and
	intent metadata, and disable further operations. Abort cannot undo backend work.
- State's `initializePayment(service?)` explicitly activates the lazy default
	service; injection is for isolated transports. The locked source must be explicit.
	A service cannot be replaced within the document. Repeated recovery coalesces.
- State's `executePayment(operation,input,options)` publishes validated projections,
	not optimistic financial statuses. `reviewPaymentQuote(fingerprint,accepted=false)`
	and `invalidatePaymentReview()` own the memory-only review. These low-level State
	commands are not substitutes for the Order Context review orchestration.
- Existing `getOrderContext(document)` adds `initializePayment(service?)`,
	`preparePaymentReview()`, `acceptPaymentReview(quoteId)` and
	`executePayment(operation,input,options)`. Activation requires an active consumer
	on exact source-matched Checkout. Existing blocks never call these APIs.
	Preparation coalesces, refreshes the existing catalogue/pricing/coupon pipeline,
	reuses mounted Checkout validation, requests a trusted quote and stops on changes.
	Acceptance is separate and explicit. Create/resume recheck the accepted baseline.
	Last-consumer cleanup aborts its command signal; visible/BFCache return recovers
	only after explicit activation and invalidates prior review. No polling is added.
- Pure selectors: `samePaymentMoney(a,b)` compares currency/fraction digits/minor
	units; `selectPaymentReview(quote,order,source,checkoutId,now)` returns
	`{matches,reason}`; `selectPayment(payment,source,now)` derives source-filtered
	attempts, cross-source exposure, expiry, authorization readiness and uncertainty.
	The 13.0 `currentCartAttemptId` was always null. In 13.1 it requires an explicit
	accepted binding; recovery alone remains no association.

## Financial And Recovery Contract

App State remains the only observable payment owner. Its frozen `payment` branch
contains session availability/expiry, current trusted quote, normalized attempts
and checkouts, active checkout ID, the latest requested history page/cursor,
operation diagnostics, recovery uncertainty and review. No capability/signature
is retained there. Request coordination metadata belongs to the service, not a store.

Preserve exactly Pending, Processing, Successful, Failed, Cancelled and Timed out.
Checkout lifecycle, quote expiry, authorization, provider status and transport
uncertainty are independent. `paymentVerified` is order-level, so another attempt
can own success. Null provider status is unknown, never fabricated failure/creation.
Lower attempt versions and older equal-version responses cannot overwrite newer
evidence. New equal-version authorization/expiry observations remain admissible.

Compare the backend payable Money AND all five breakdown components against
existing `selectOrder().display`, without arithmetic, FX fallback or currency changes.
Quote requests contain only checkout/source/items/shipping/coupon. `expectedMoney`
is an equality assertion against the trusted quote, never backend pricing authority.
Relevant State edits, schemas, participation and pricing changes stale review.
Contact and Address values never enter payment requests or review fingerprints.

Sessions/capabilities are memory-only. A single renewal occurs only for explicit
401 SESSION_REQUIRED/SESSION_EXPIRED; it retains the operation key/body. A lost,
aborted or malformed mutation response can be uncertain, not Failed or Cancelled.
Reads/recovery do not erase unresolved write uncertainty. Only a successful replay
of its original keyed operation clears that service intent. New keyed operations
are blocked while another intent is uncertain. Reload loses keys and reviews;
explicit backend recovery is required, never a blind replacement create.

Recovery is single-operator and spans both catalogue sources. Bootstrap contains
only recent attempts; `history({before?})` explicitly accesses checkout pages.
Normalized records accumulate in memory; history's page IDs/cursor identify the
last loaded page, not proof of complete history. An empty page is no provider-safety
proof. Cross-source unresolved exposure remains visible and blocks Context's new
create/resume actions. Backend exposure guards remain authoritative.

Never associate an old attempt with the live Cart merely by source or total. Fresh
same-order resume terms still require backend validation. Recovered records do not
contain a complete original line-item presentation, and no UI is supplied for one.
No payment action clears Cart, wishlist, preferences, customer details or drafts,
including verified success and explicit checkout completion. Cancel records intent,
not provider cancellation. There is no automatic reconciliation or checkout finish.

## Security And Verification

Defaults allow only `http://localhost:3000` and `http://localhost:4191`, targeting
the existing `http://localhost:3001`. Other origins fail before network access;
there is no URL/query/metadata override or automatic production activation.
Native fetch omits credentials/referrer, rejects redirects, disables caching,
bounds each request including streamed body to 45 seconds and 1 MiB, validates exact
response fields/relations and sanitizes errors. Timers/listeners/controllers clean up.
An individual caller's abort cancels its shared coalesced request. Callback signatures
exist only transiently inside the explicit verification transport, never State,
storage, URLs, logs or returned errors. Browser storage schemas are unchanged.
As elsewhere in this application, native JSON parsing does not detect duplicate keys.

Native checks use fictional injected transports, never the private backend. Run:

```cmd
node --experimental-vm-modules --test test/*.test.mjs
npm run typecheck:product-discovery
node node_modules/typescript/bin/tsc -p tsconfig.forms.json
```

Serve with the existing preview server and open
`http://localhost:4191/test/payment-foundation.html?source=local` or `source=dummyjson`.
The fixture uses isolated in-memory storage, actual Checkout blocks and mocked
catalogue/payment boundaries. It changes its test URL to the source-matched Checkout
route; rerun via the fixture URL, not a production Payment path. It exposes
`window.paymentFoundationResult` and a passed/failed body result for browser automation.
Blocked external requests fail the fixture. Existing Checkout/Cart/discovery browser
regressions remain separate evidence. A simulated restart/recovery is not a real
backend restart, provider reconciliation or published deployment verification.

### Local Verification Results

- Native frontend suite: 908 passed, zero failed or skipped; this includes 25
	dedicated Payment Service/selector tests plus State and Order Context coverage.
- Product Discovery and Forms strict TypeScript gates passed.
- Scoped ESLint passed for all six new JavaScript files, payment State/Order Context
	changes and the selector test dependency update. Existing CRLF files were checked
	with only `linebreak-style` disabled. Older unrelated formatting diagnostics remain
	in the State and Order Context test files, outside the payment additions.
- Payment browser fixture: 62 assertions passed across both sources and fresh-document
	recovery variants, with zero escaped requests.
- Existing Cart (81 assertions), Order Summary (203) and combined Checkout preview
	(238) browser journeys passed. The combined preview used its existing HTML mapped
	in memory to `/checkout` and `/local/checkout`, with matching source metadata.
- Existing Filter (42 per source) and Comparison (17 per source) fixtures passed.
- Listing passed 44 of 45 assertions per source. Both failed the image assertion
	`missing and broken images have fallbacks and valid images have alt text` with
	`Timed out waiting for fixture`.
- The production-shaped Checkout journey failed twice at
	`dummyjson/tall-multi-item: sticky Summary fully accessible`.

The requested regression gate is therefore not entirely green. These failures have
not been established as pre-existing by a baseline comparison. No unrelated CSS,
image fixtures or assertions were changed to suppress them. Investigation or fixes
outside the approved manifest require separate approval. No private backend, provider,
real order or database was exercised by this verification.

## Historical Gate 3 Manifest (Inactive)

Created (8), repository-relative:
`scripts/config/payment.js`, `scripts/models/payment.d.ts`,
`scripts/services/payment-service.js`, `scripts/selectors/payment-selectors.js`,
`test/payment-service.test.mjs`, `test/payment-selectors.test.mjs`,
`test/payment-foundation.html`, `test/payment-foundation.browser.js`.

Modified (10): `scripts/state/app-state.js`,
`scripts/models/product-discovery.d.ts`, `scripts/controllers/order-context.js`,
`test/app-state.test.mjs`, `test/product-selectors.test.mjs`,
`test/order-context.test.mjs`, `test/product-contracts.ts`,
`scripts/checkout/README.md`, `README.md`,
`.github/skills/product-discovery-development/SKILL.md`.

At Gate 3, Block 13.1 required separate approval. The approved current contract
above now covers cross-page recovery and hosted Cards UI; Billing and hosted
backend/CORS remain outside this implementation and verification.

# Block 12.5: Final Checkout Integration (Historical Baseline)

This current contract supersedes the historical Block 12.4 exclusions below.
Listing, PDP, Add to Cart, Cart and Checkout use production decorators and ordinary
commerce v2 / checkout-preferences v1 hydration. No product/customer State seeding
is required. The current Block 13 POC contract above adds Payment, Billing validation,
order persistence and Confirmation without changing the existing checkout composition.

## Production Composition

Author `/checkout` with exactly one `product-source` pair equal to `dummyjson`, and
`/local/checkout` with exactly one equal to `local`. Keep the generic authored Hero
in section 1, Progress in section 2, then independent Contact Information, Delivery
Address, Shipping Method and Order Summary tables together in section 3, in that
order. Contact/Address require Heading, Description, Schema version 1 and a Fields
hyperlink. Shipping requires Heading, Description, Schema version 1 and a Methods
hyperlink. Keep existing sheets, IDs, options providers and business shipping IDs.
Keep Contact spans at 6 / 6 / 4 / 8. Fresh delivered-sheet inspection confirms
those values are already present; the historical correction below is reference only.

At 900px the valid, unambiguous section becomes approximately 2:1, with the three
left sections stacked and Summary on the right. Mobile preserves source order.
Extra authored content spans the section. Duplicate or separated blocks do not
activate the layout. Summary sticks only when its complete measured height fits
below the header with clearance; resize, content and header changes recompute fit.
Tall/multi-item Summaries remain in normal flow, with no trapped inner scrolling.

## Final Cart Check And Validation

`proceedToCheckout()` belongs to the existing document-scoped Order Context.
Duplicate activations share one request. Summary announces Checking your cart...
and disables the action during verification. Existing catalogue, pricing and coupon
services refresh/reconcile; Context waits for pending pricing/coupon work with a
bounded subscription and disposes that subscription on completion or timeout.
Eligibility still requires verified available stock, complete current Money, saved
commerce/preferences and no pending coupon. Source metadata is checked again before
same-origin navigation to the source-specific Checkout URL. No URL copies of State
or handoff/completion tokens are introduced.

Changed merchandise prices or displayed payable amount/currency stop navigation
for review. Updated totals remain visible and an eligible action becomes available
again. The next click uses that reviewed baseline and performs fresh verification.
Price notifications do not permanently disable merchandise eligibility. Failed
verification retains the last good catalogue and Cart's existing Refresh recovery.

Production Summary exposes Validate Checkout, the existing combined validation,
focus/error reveal, Return to Cart, draft recovery notices, retry and Clear checkout
details. Validation success becomes stale after meaningful customer/schema/section,
Cart, catalogue, Shipping, coupon, persistence or pricing changes. Revalidation
publishes a fresh result even when values are otherwise unchanged. Draft diagnostics
alone do not stale validation. The pure result retains `navigationAllowed: false`.
Progress identifies only implemented current pages; Cart completion on Checkout
comes from current verified order readiness, never from the URL or a saved flag.

## Customer Draft Privacy

App State remains the sole runtime owner. `initializeCheckoutDraft()` opts valid
Checkout into recovery; `retryCheckoutDraft()` retries storage, and
`clearCheckoutDetails()` resets only Contact/Address and removes their draft.
Defaults, restoration, subscriptions and explicit clear do not create a new draft.
Clear leaves Cart, Saved for Later, Shipping and coupon preferences unchanged.
Failed deletion retries deletion rather than recreating cleared default values.

Use only sessionStorage key `product-discovery.checkout-draft.v1.<source>` with the
exact envelope `{version:1,source,createdAt,expiresAt,contact,deliveryAddress}`.
Branches are null or exact `{fieldTypes,values}` records. A fixed thirty-minute
period starts with the first real customer edit and is never extended by edits.
Read-time expiry checks are mandatory; timer cleanup is best effort. Expiry removes
the stored draft without erasing active runtime inputs; a later edit starts a new
period. Reads do not write. Invalid/oversized/expired envelopes are discarded.

Persistence requires both a prepared schema match and the positive ID/type allowlist
in `scripts/config/checkout.js`: Contact fullName/text, email/email,
dialCountry/select, mobile/tel; Address addressLine1/text, addressLine2/text,
country/select, state/select, city/select, postalCode/text. New dynamic fields remain
renderable/validatable, but require a deliberate code review before persistence.
The field-purpose denylist alone is never permission to persist a field.

Restore compatible IDs/types after each schema is ready; drop removed/changed fields,
recheck options/geography and validators, and apply Address parents before children.
Incomplete email/mobile/address strings are retained. Never overwrite newer edits.
Storage denial leaves runtime values usable, with value-free warnings and retry.
No customer details enter localStorage, URLs, network submissions, logs or analytics.
Never store prices, totals, quotes, coupon entitlement, validation/completion or orders.

sessionStorage is plaintext and readable by same-origin JavaScript, not encrypted
or a security boundary. Duplicated tabs and browser session restoration may clone it.
Expiry does not promise deletion from browser backups or a closed/suspended process.

## Preview And Evidence Levels

From the repository, using an existing Node installation:

```sh
node test/order-summary-preview.mjs 4191 --production
node test/order-summary-preview.mjs 4190
node test/order-summary-preview.mjs 4192 --delivered
node test/checkout-journey.mjs <path-to-existing-playwright>
node test/checkout-journey.mjs <path-to-existing-playwright> checkout-integration
node test/checkout-journey.mjs <path-to-existing-playwright> delivered
node test/checkout-journey.mjs <path-to-existing-playwright> delivered-local
```

Production-shaped preview: http://localhost:4191/local/ and http://localhost:4191/.
Follow product links, Add to Cart, the Header Cart link and Proceed to Checkout.
Direct routes are `/local/cart`, `/cart`, `/local/checkout` and `/checkout`.
New authored fixtures load normal `scripts/scripts.js`, with no preview toolbar,
manual decorator initialization or automatically seeded products.
4190 retains the independent regression aliases and optional legacy toolbar.

Evidence is separate: native/strict contracts, mocked-boundary browser regressions,
production-shaped local composition, delivered author content with local code, and
published production code are not interchangeable. Fresh read-only checks find both
public Checkout routes at HTTP 200 and Contact spans 6/6/4/8 already authored. Both
delivered mains have no H1 and a Hero image with `src="about:error"`; correct those
in DA rather than weakening the Hero contract. The latest raw Local document has
one explicit custom source pair, but its value is `dummyjson`; change that pair to
`local`. The ordinary `product-source` meta is not the custom key/value pair read
by this application. Missing, duplicate or mismatched custom pairs must fail closed.
Published Summary still lacks the
production validation control, so this implementation is not deployment-verified.
The user owns remaining authoring corrections, preview and publication.
No DA writes, publishing, deployment, dependency, branch or commit is included.

Current automated results: 879 native tests and both strict typechecks pass.
Production real-click journey: 93 assertions, 24 layouts at 320-1600px and short
viewports, 8 captures across both sources, empty browser error arrays, and no
forbidden customer/payment/order submissions. External catalogue/FX are isolated
network mocks, not State seeding. Desktop/mobile captures were inspected; these
are synthetic products and customers, not visual-reference or published evidence.
Affected browser regressions pass with empty error arrays:

| Suite | Assertions | Layouts / Other Coverage |
| --- | ---: | --- |
| Forms | 44 | 3 viewports, repeated remounts |
| Contact | 161 | 41 layouts |
| Address | 252 | 74 layouts |
| Shipping | 242 | 76 layouts |
| Cart | 81 | 14 captures |
| Summary | 203 | 14 captures |
| Combined Checkout | 238 | 76 layouts |
| PDP / Listing | 3 result groups | 38 documents |
| Header | 249 | 25 scenarios |

Read-only delivered-main previews use actual public mains/sheets with local code
and a fixture head/navigation. In particular, the fixture head supplies matching
Local metadata; it does not prove that the published Local head is valid. Empty
direct Checkout loads all four sections,
settles real pricing, reveals validation, creates no draft and leaves Payment
disabled. Desktop/mobile screenshots expose authoring defects rather than hiding
them. This is not a populated live-catalogue end-to-end or published-code proof.

## Exact Block 12.5 Manifest

The approved one-line selector VM dependency addition expands the original manifest
by one file: **5 created + 27 modified = 32 files**. No other scope is authorized.

Created:
```text
scripts/services/checkout-draft-service.js
test/checkout-draft-service.test.mjs
test/checkout-journey.mjs
test/checkout-page.html
test/cart-page.html
```

Modified:
```text
scripts/config/checkout.js
scripts/utils/product-navigation.js
scripts/selectors/order-selectors.js
scripts/controllers/order-context.js
scripts/state/app-state.js
scripts/models/order.d.ts
scripts/models/product-discovery.d.ts
styles/styles.css
blocks/order-summary/order-summary.js
blocks/order-summary/order-summary.css
blocks/checkout-progress/checkout-progress.js
blocks/checkout-progress/checkout-progress.css
test/product-navigation.test.mjs
test/order-selectors.test.mjs
test/order-context.test.mjs
test/app-state.test.mjs
test/product-selectors.test.mjs
test/product-contracts.ts
tsconfig.product-discovery.json
test/order-summary-preview.mjs
test/checkout-integration-journey.mjs
test/order-summary-journey.mjs
test/shipping-method-journey.mjs
scripts/checkout/README.md
blocks/order-summary/README.md
README.md
.github/skills/product-discovery-development/SKILL.md
```

# Historical Block 12.4: Combined Checkout Validation

Block 12.4 extends existing document-scoped Order Context, not a new coordinator,
wrapper/monolithic form, customer store or production route. Contact, Address,
Shipping and Summary remain independent authored blocks. Stop for manual review
before Block 12.5; its then-disabled navigation is superseded by the current contract above.

## Pure Validation

`validation.js` exports default `validateCheckout(input)`. Readonly input/result,
role and section contracts live in `../models/order.d.ts`. Inputs contain active
Contact/Address schemas, memory-only values, Shipping ID, four participation
statuses, order readiness and coupon attempt status. Results freeze per-section
status/valid/errors, deduplicated reasons, `validationReady` and literal
`navigationAllowed: false`. No fetch, State mutation, storage or DOM access occurs.

Reuse `validateContactDetails` and `validateAddressDetails`, including dynamic
required fields, mobile, postal and runtime geography checks. Missing schemas fail
closed. Shipping uses existing configured IDs. Calculation availability, validation
readiness and navigation eligibility are separate. Validation requires all four
sections ready/valid, eligible merchandise, complete prices, saved preferences and
no pending coupon. An invalid replacement attempt preserves an accepted application.
Empty Cart, unknown/zero/insufficient stock, failed catalogue verification,
unavailable/expired prices and failed preference writes cannot become ready.

## Context And Lifecycle

`../controllers/order-context.js` retains default `getOrderContext(document)` and exports
`registerCheckoutSection(element, role, handlers)`. Context exposes `subscribe`,
`getSnapshot`, `registerSection` and `attemptValidation`. Registration returns
`update(status)` and `dispose()`; optional handlers are `reveal(errors)` and
`focus(errors)`. Roles are contact/address/shipping/summary. Statuses are
missing/duplicate/loading/error/detached/ready.

Registration is passive outside valid source-matched Checkout routes. Contact and
Address load Order Context lazily only there; standalone forms do not import pricing
providers or activate order work. Connection cancellation guards delayed imports.
The existing source resolver remains authoritative and may reject conflicts.

Exactly one authored root and one successfully mounted active instance per role
are required. Count undecorated duplicates in `main`. Retained schemas/values do not
establish participation. Loading/configuration failures, removed roots/content and
disposed connected instances fail closed. Stale handles cannot alter replacements;
reconnection requires a successful mount. Last-consumer cleanup removes existing
subscriptions/listeners. Observe structural block changes, not internal rendering.
Checkout uses coalesced State initialization; visible return and persisted pageshow
refresh catalogue verification without polling.

Explicit attempts reveal errors through existing renderers and focus the first
invalid section in actual DOM order: invalid field, heading/root, then Summary/main
when no section is available. Preserve blur/touched behavior, geography dependencies,
retry and stable controls. Customer values remain owned only by App State.

## Reusable Summary

Cart retains coupon entry/replacement and existing presentation. Checkout renders
keyed current Cart products: 80px image/fallback, actual name, concise specifications,
subtitle or brand/category, quantity and existing line Money. Only when those details
are absent does description appear, visually limited to two lines. Quantity and line
total share a wrapping row beside the image; product padding is reduced.
Heading/subtotal use item count
with singular wording. Saved for Later is excluded. Selected Shipping label/charge,
totals, Currency Service and document quotes are reused without fabricated details,
stock, discounts or USD fallback. Canonical USD BigInt/half-up arithmetic, 18% tax on
discounted merchandise excluding shipping and displayed reconciliation are unchanged.

Checkout mounts no coupon input/replacement form. Applied-coupon removal uses State
and retains stale-result protection. In this historical baseline Proceed to Payment
was disabled and only the preview enabled Validate Checkout. Current 13.1 uses
guarded handoff, including fixed-lifetime recoverable-draft checks.
Checkout alone displays canonically zero-cost Shipping as Free when prices are ready,
and labels tax using authoritative `taxBasisPoints / 100`. The purple Total Payable
section, calculations and Cart Summary presentation are unchanged.

## Local Preview

Independent Windows CMD commands:

```bat
cd /d "C:\Users\mahala\EDS-block\EDS-block-product"
"C:\Program Files\nodejs\node.exe" test\order-summary-preview.mjs 4190
```

- Local: http://localhost:4190/local/checkout
- DummyJSON: http://localhost:4190/checkout

These are dev-server aliases, not production route activation. Actual decorators,
services and State run. Controls select source, width, USD/INR/EUR/GBP, extended
schemas and unavailable pricing; add an available product, reload or validate.
No Cart is automatically seeded. Commerce/Shipping/coupon actions may write ordinary
localhost commerce/preferences. Real stock/live pricing may prevent readiness.
Customer inputs are memory-only and clear on refresh. Browser journeys use isolated
contexts, test-only network mocks and synthetic customers. Temporary screenshots
are not live DA composition, production media or visual-reference verification.

## Verification

```sh
node --experimental-vm-modules --test test/*.test.mjs
node node_modules/typescript/bin/tsc -p tsconfig.forms.json
node node_modules/typescript/bin/tsc -p tsconfig.product-discovery.json
node node_modules/eslint/bin/eslint.js <approved-changed-js-files>
node node_modules/stylelint/bin/stylelint.mjs blocks/order-summary/order-summary.css
node test/checkout-integration-journey.mjs <path-to-existing-playwright>
```

The combined journey covers both sources, dynamic validation/focus, all participation
states/recovery, shipping/coupon races, shared quotes/reconciliation, expired/failed
pricing, failed persistence, catalogue/stock eligibility, empty Cart and privacy.
Layouts cover 320/390/600/768/900/1024/1280/1600px and 400/500/600/700px containers,
valid/invalid/unavailable states and long names/large prices. Run existing Forms,
Contact, Address, Shipping, Cart and Summary journeys; inspect desktop/mobile captures.

Verified results: 868 native tests; both strict typechecks; scoped ESLint, Summary
Stylelint and correction-file whitespace checks pass. Browser assertions/layouts:
Checkout 236/76 after final UI corrections, Forms 44, Contact 161/41, Address 252/74, Shipping 242/76,
Cart 81 and Summary 203. All seven journeys pass with empty error arrays. Combined
Checkout records no customer submissions. Four captures (Local/DummyJSON, 390/1280px)
were inspected: mobile stacks, desktop uses a 2:1 layout, text/controls fit, the
Summary fallback and singular item count render. Payment was disabled at that baseline.
The standalone Address regression also confirms no forbidden requests.

## Final Manual Review Corrections

Change only these `span` cells in the existing Contact Fields DA sheet manually:

| id | span |
| --- | --- |
| fullName | 6 |
| email | 6 |
| dialCountry | 4 |
| mobile | 8 |

Retain existing IDs, labels, types, required flags, placeholders, options references,
all additional dynamic fields and ordering (Full Name, Email, Country Code, Mobile).
Do not change the Contact block's Fields hyperlink or source metadata. The existing
preview fixture now mirrors those spans. No live DA sheet/document was modified.

Contact uses authored spans: the first pair is equal-width and the adjacent phone
fields sum to a full next row. Its scoped CSS uses two-column spans from a 480px
container, and aligned phone controls with at least 12rem for country selection from
350px, and at least 10.5rem in narrower containers while preserving inline alignment.
Existing dynamic-field order/spans, renderer handles, State and validation remain.
Error summaries no longer prefix an already labeled message with the label again;
inline errors, link targets, focus and announcements remain accessible.

Ten files modified in this correction pass (no files created):

```text
blocks/contact-information/contact-information.css
scripts/forms/renderer.js
test/fixtures/forms-da-contact.json
test/forms.test.mjs
test/contact-information-journey.mjs
blocks/order-summary/order-summary.js
blocks/order-summary/order-summary.css
test/checkout-integration-journey.mjs
scripts/checkout/README.md
blocks/order-summary/README.md
```

The first five were explicitly approved as additions to the original scope. Other
files were already approved. No catalogue integration, route validation, prices,
currency, State, validation rules, lifecycle or persistence contracts changed.
Address/Shipping layouts, Cart Summary, coupon removal and disabled Payment remain.

Updated isolated test captures are saved in the OS Temp directory as
`eds-checkout-review-<source>-<width>.png` for Local/DummyJSON and 1280/390px.
They were inspected for equal desktop fields, phone alignment, compact metadata,
Free Shipping, configured tax, purple total and responsive fit. Test products and
customer values are explicit fixtures, not invented production information.
The enhanced combined journey passes 236 assertions / 76 layouts, including the new
presentation and error-link checks. Block 12.5/Payment remain unimplemented.
Contact's existing regression now derives its desktop expectation from the authored
phone span, retaining extended-field and narrow alignment checks. It passes 161
assertions / 41 layouts. Selector placeholders/selected values and inline alignment
are explicitly checked at 320/390px. All six regression journeys pass; no customer
submissions or forbidden Address requests were recorded.

## Original Block 12.4 Manifest

Created (6):

```text
scripts/checkout/validation.js
scripts/checkout/README.md
test/checkout-validation.test.mjs
test/checkout-integration.html
test/checkout-integration-preview.js
test/checkout-integration-journey.mjs
```

Modified (13):

```text
scripts/controllers/order-context.js
scripts/models/order.d.ts
blocks/contact-information/contact-information.js
blocks/delivery-address/delivery-address.js
blocks/shipping-method/shipping-method.js
blocks/order-summary/order-summary.js
blocks/order-summary/order-summary.css
blocks/order-summary/README.md
test/order-context.test.mjs
test/order-summary-preview.mjs
test/product-contracts.ts
tsconfig.product-discovery.json
.github/skills/product-discovery-development/SKILL.md
```

No customer draft persistence, cross-document handoff, production Checkout/Payment
navigation, Payment/Billing, gateways/backend/QR/COD, order creation/Confirmation,
analytics/customer requests, DA writes/deployment or dependencies were added.
Checkout preferences v1 and commerce v2 keys/payloads remain unchanged. No live
Shipping authoring cleanup, commits or branches are part of this block.

## Gate 9D saved-address selection

Delivery Address on Checkout reuses Account Controller's authoritative saved-address
list. It does not save, edit, delete or set defaults in the address book. Billing and
contact values are independent; profile mobile is not copied into Checkout contact.

`createCheckoutAddressSelection` owns one automatic attempt per connected Checkout
activation and consumer-local cancellation. Account refreshes update choices without
applying another default. Enter Manually preserves delivery values and cancels pending
selection. Selecting a saved address explicitly confirms replacement of existing
fields. Failed account reads preserve authenticated manual entry.

`captureDeliveryAddressTarget` captures private owner, schema, draft and editing guards.
`replaceDeliveryAddressDetails` validates the resolved delivery fields and publishes
one complete immutable delivery snapshot, preserving billing/contact references and
retiring prior order association. Manual intent survives clearing every field; stale
targets cannot commit. Existing draft envelopes and their limits/expiry are unchanged.

`resolveDeliveryAddressValues` resolves country/state/city names through the existing
Location Service. Unknown names are not guessed or installed as verified options.
Cancelled consumers settle without cancelling shared provider requests. Geography
failure remains retryable and never bypasses existing Checkout validation.

Saved Addresses and Profile are separate account pages. See the
[Saved Addresses authoring contract](../../blocks/saved-addresses/README.md).
