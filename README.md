# EDS Block Product Application

## Railway customer API activation

Hosted customer APIs are **enabled in this activation revision**. The sole activation switch is
`hostedCustomerApiEnabled` in [customer-http.js](scripts/config/customer-http.js).
There are no query-string, storage, content or browser-global activation overrides.
Only the exact frontend origins
`https://main--eds-block-product--manaswini-mahala.aem.page` and
`https://main--eds-block-product--manaswini-mahala.aem.live` may use
`https://skillful-dedication-production-d1764fa4.up.railway.app`.
Both existing localhost development origins remain enabled independently.
Other origins are rejected; hosted outages never fall back to localhost.

The shared resolver feeds authentication, profile/addresses, commerce/wishlist,
checkout/payments, order history and returns. Commerce and account-cart payment
lifecycle activation use the same policy. Credentialed requests, CSRF, ownership
checks and recovery remain unchanged. Configuration contains no backend secrets.

Coordinated cutover:

1. Keep the currently served frontend revision unchanged while preparing release.
   This local activation commit must not be pushed to served `main` prematurely.
   Resolve outstanding legacy
   payment operations before replacing the payment-only deployment. Verify the
   separate hosted customer database, private operator inbox, exact backend
   Host/Origin allowlists and browser Secure/HttpOnly/Partitioned session cookies.
2. The switch is now `true`; release remains pending coordinated publication. Validate with
   `node --experimental-vm-modules --test test/customer-http-config.test.mjs test/commerce-activation.test.mjs`,
   `npm run validate:frontend` and the paired integration gate below.
3. After approval, make the immutable activation commit available on a non-serving
   release branch so the backend Docker build can fetch it without activating `main`.
   Update backend `FRONTEND_COMMIT` to that exact full commit SHA and verify its image.
   The previous candidate `efad292e8a72e5ea55c0c6ac9103591439f2f5bf` keeps activation off.
   The backend must be ready with `CUSTOMER_REQUIRE_ACCOUNT_CART_PAYMENTS=1` before
   publishing activation to the served frontend; do not activate against the legacy API.
   `customer-http.js` is shared with the backend image, so this switch changes a
   pinned runtime module but adds no shared dependencies. No backend changes are
   included in this frontend commit.
4. Verify hosted login/session/CSRF, profile/addresses, cart/wishlist, mock payment,
   order history and returns from both approved origins. Complete password-reset
   and COD tests using the private SSH-forwarded simulator, never a public inbox.
   Browser third-party cookie policy may still block sessions and must be checked.

To disable hosted clients, publish a revision with the switch `false`; localhost
continues working. Do not silently restore anonymous legacy APIs or switch data
stores. Backend rollback requires its separate backup/runbook and reconciliation
of any customer payments created after cutover.

## Standalone and cross-repository CI

`npm ci` followed by `npm run validate:frontend` is the standalone frontend CI gate:
configured ESLint/Stylelint, type-check infrastructure tests and existing strict profiles.
It does not require the sibling backend. Backend import resolution is deferred only for
`../../EDS-payment-backend/` imports in the four explicit producer/integration suites;
all other imports in those files and ordinary frontend imports remain checked.

With compatible source checkouts named `EDS-block-product` and `EDS-payment-backend`
under the same parent, install each repository's locked dependencies and run
`npm run validate:integration` from the frontend. This restores unresolved-import checks
without exceptions for the four suites, then runs their existing tests against disposable
databases. A missing/incompatible backend fails explicitly; no integration tests are skipped.
Other DOM-based native suites also borrow the backend's installed LinkeDOM and are not
part of the standalone CI command. This is not a new whole-application regression gate.

Before a paired release, run the **Pinned frontend/backend integration** Actions workflow
with compatible, published, full 40-character `frontend_sha` and `backend_sha` commits.
Record both pins and the successful run with the release. For a private backend, configure
`CROSS_REPO_READ_TOKEN` with read-only access to that repository; public checkout uses the
normal GitHub token. The frontend revision must include these validation scripts.
There is deliberately no backend `main` default: the currently committed backend revision
does not contain the pending customer/commerce/returns implementation. Remote paired
validation must wait until that compatible backend source is committed and pushed.

Standalone frontend CI does not depend on backend packaging. The paired workflow checks out
source directly and does not build/pull a Docker image. Thus frontend source can be published,
then consumed by the backend's existing pinned `FRONTEND_COMMIT` Docker build, without a
circular CI/image dependency. A green standalone gate alone is not paired-release approval.

## PDP initial rendering

For a composed Gallery / Information / Actions first section, eager loading starts
the existing shared Product Detail Context before block loading. The EDS section
reveal waits for its first non-loading snapshot and the primary image; unavailable
and invalid routes still render their existing outcomes. The temporary subscription
is released after preparation. This prevents loading rows expanding into the gallery
and the mobile heading moving above already-visible content. Existing early grid CSS,
the 4:3 gallery stage and explicit image / SVG dimensions remain unchanged.

The primary gallery image is created before thumbnails can initiate its shared URL;
only that initial primary image uses high fetch priority. Selected main images load
eagerly on demand: they are hidden until loaded, so native lazy loading would prevent
them from becoming visible. Thumbnails retain lazy loading. The primary URL
still comes from the validated dynamic catalogue, so it cannot be discovered in the
initial authored HTML without a server/content routing change. Starting the shared
context earlier shortens discovery without preloads or duplicate catalogue requests.

## Gate 12E: Simulated COD mobile verification

The existing Payment block delegates registered-mobile loading, OTP send/resend/verify
and intent invalidation to Order Context and the existing payment State commands.
Place Order requires unexpired verification for the current reviewed checkout;
Check Payment remains GET-only and does not require a new OTP for existing admission.
Card/UPI controls and recovery behavior are preserved.

`PaymentService.codVerification(action,input,options)` uses shared customer HTTP,
CSRF, owner attestation, cancellation and strict exact response validation. It consumes
the backend contracts documented in the backend README; existing endpoint limits
are unchanged. `validCodVerification` validates the five response fields and verify
must return the requested challenge identity.

The optional immutable `payment.codVerification` contains status, masked mobile,
challenge identity, expiry/resend timestamps, reviewed-intent identity and error code.
It never contains the entered OTP. `loadCodProfile`, `requestCodVerification` and
`clearCodVerification` reuse the existing publication/subscription mechanisms and
sequence/customer guards. Newer selections, authentication reset and stale responses
cannot restore retired evidence. OTP input is cleared after verification, challenge/
method changes, pagehide and disconnect; no OTP or private request body is persisted.
Returning from the protected demo inbox re-verifies page access. Order Context
cancels old requests and renews its payment signal only after access is allowed.
Committed COD challenges survive same-session re-verification in memory; in-flight
operations, logout/session changes and changed checkout intents invalidate evidence.
Pending pricing refreshes retain the last reviewed financial identity; actual changed
amounts invalidate COD evidence once fresh pricing settles.

The UI provides masked mobile, Send OTP, six-digit input, Verify OTP, Resend OTP,
expiry/cooldown text, accessible feedback and a missing-mobile My Profile link.
Attachments, SMS providers, real payment reversal and DA.live authoring are unchanged.
The active version-4 backend does not provide these new operations until separately
approved backup, migration 5 and restart; refreshed COD UI deliberately fails closed.

### Exact Gate 12E file inventory

No production frontend files were created. Modified:

- [Payment block](blocks/payment/payment.js) and [styles](blocks/payment/payment.css).
- [Order Context](scripts/controllers/order-context.js).
- [Payment Service](scripts/services/payment-service.js).
- [Payment commands](scripts/state/internal/payment-commands.js) and
  [existing State exports](scripts/state/app-state.js).
- [Payment contracts](scripts/models/payment.d.ts) and
  [error/admission constants](scripts/constants/payment-constants.js).
- [transport tests](test/payment-service.test.mjs),
  [State tests](test/payment-commands.test.mjs),
  [Payment UI regressions](test/payment-ui.test.mjs),
  [billing fixture regressions](test/payment-billing.test.mjs), and this README.

Manual flow after approved backend activation: My Profile mobile -> reviewed Checkout
-> COD -> Send OTP -> existing capability-protected synthetic inbox (COD verification)
-> Verify OTP -> Place Order. Test incorrect/expired codes and cooldown, and repeat
payment recovery after reload without a new POST. No DA.live table changes are required.

Validation: 218 focused payment/Cart/Order/Auth/Event Bus tests passed; all three existing
strict profiles reported zero diagnostics. The legacy Payment block and Order Context
remain outside existing strict enrollment. Production scoped ESLint, test correctness
lint and Payment Stylelint passed. An isolated mocked-controller browser fixture
verified invalid/successful COD verification and submission navigation, with no
horizontal overflow at exact 1440, 768 and 375 CSS-pixel widths. Backend financial/
security behavior was verified separately against disposable SQLite fixtures.
The temporary browser fixture/server was removed; the original backend stayed running.

## Gate 12C: Returns & Refunds UI

History cards show the return reference as text with a View Return Details action;
selected details use a compact, labelled back control. Shared presentation helpers
provide reusable metadata icons, compact status badges, subtle refund panels and a
highlighted refundable total. Wizard review and confirmation reuse those styles.
Both history and eligible-order pagination are hidden for a single page. The
five-step workflow, authoritative amounts, ownership and GET-only recovery are unchanged.

### File inventory

Created:

- [Return Request JS](blocks/return-request/return-request.js) and
  [CSS](blocks/return-request/return-request.css): the approved five-step wizard,
  historical order selection, partial quantities, backend reasons, optional comments,
  simulated descriptors, authoritative preview, confirmation and GET-only recovery.
- [Return History JS](blocks/return-history/return-history.js) and
  [CSS](blocks/return-history/return-history.css): bounded history, historical products,
  details, recorded tracking, estimated/approved/simulated-completed refunds,
  rejected/COD states and component-width responsive details.
- [Presentation helpers](scripts/utils/return-view.js) and
  [shared scoped styles](styles/return-view.css).
- [Return UI tests](test/return-ui.test.mjs).

Modified:

- [Return configuration](scripts/config/returns.js), [contracts](scripts/models/returns.d.ts)
  and [Controller](scripts/controllers/return-controller.js).
- [Access policy](scripts/config/access-policy.js),
  [safe authentication navigation](scripts/utils/auth-navigation.js) and
  [Account Navigation](blocks/account-navigation/account-navigation.js).
- [Order Controller](scripts/controllers/order-controller.js),
  [Order History](blocks/order-history/order-history.js) and
  [Order Details](blocks/order-details/order-details.js).
- [Order tests](test/order-history.test.mjs),
  [navigation tests](test/account-navigation.test.mjs) and
  [access-policy tests](test/access-policy.test.mjs).
- [Strict enrollment](tsconfig.product-discovery.json), [ESLint enrollment](.eslintrc.js)
  and this README.

### Reusable operations and lifecycle

`createReturnView` builds text-safe historical products, status badges, recorded timelines
and financial breakdowns. Its money operation only formats supplied historical minor units;
it never requests catalogue prices or exchange rates. `replaceReturnContent` restores keyed
control focus and text selection. `connectReturnView` owns subscriptions, consumer release,
detach cleanup, BFCache lifecycle and asynchronous owner/epoch guards.

The existing Controller's `readOrder` and `readReturn` hydrate presentation without changing
wizard selection; requests are canceled on retirement. View caches are bounded to the visible
page and selected order, discarded on pagination, ownership changes and teardown, and protected
against late responses. `refreshOrder` reuses existing selection refresh without dropping drafts.
Validated status observations refresh selected Return Details as well as independent history
and Order consumers.

`readReturnRoute`, `returnRequestUrl` and `returnHistoryUrl` admit only the exact optional UUID
query for each protected page. Both pages belong to the Returns navigation group. Reasons and
eligibility/deadlines come from the backend. Comments are optional and shown after selecting a
reason; no additional reason-specific policy is invented.

The existing immutable Return State, seven API operations, Event Bus contracts and opaque
recovery receipts are unchanged. Blocks never call APIs directly. URL preselection rechecks
current selection and recovery locks before acting. Missing recovery records never permit a
replacement submission. No files are uploaded and no private request data is stored in the browser.

Order consumers now opt into `includeReturns=1`. Return actions require backend-confirmed
eligibility; pending quantity and completed partial/full coverage are separate from original
delivery/payment status and purchase amounts. Buy Again remains governed by its existing checks.

### DA.live authoring

For each page, author these tables **in one section**, in the listed order. Do not add a
second page heading above the block. No catalogue-source metadata is required.

First, on both `/account/return-request` and `/account/returns`:

| Account Navigation | |
| --- | --- |
| Heading | My Account |
| Logout Label | Log out |

Then, on `/account/return-request`:

| Return Request | |
| --- | --- |
| Heading | Return Request |
| Description | Return eligible delivered items and track simulated refunds. |

Or, on `/account/returns`:

| Return History | |
| --- | --- |
| Heading | Returns & Refunds |
| Description | Review your return requests and track simulated refunds. |

Finally, on both pages:

| Section Metadata | |
| --- | --- |
| Style | account-layout, account-background |

Return block Heading and Description rows are optional; unknown/duplicate rows are rejected.
Existing account layout prepares the sidebar and compact mobile navigation.

In the DA.live sheet serving `/data/account-navigation.json`, add or update this row, leaving
all other authored rows unchanged:

| Label | Route ID | Enabled |
| --- | --- | --- |
| Returns & Refunds | returns | true |

Do not add a `return-request` sheet destination: it is a protected subroute highlighted under
Returns. Supported deep links are `/account/return-request?orderId={UUID}` and
`/account/returns?returnId={UUID}`; extra parameters, duplicates and fragments are rejected.

### Verification

- **132/132 frontend tests:** nine focused block cases plus Return foundation/real-backend
  producer, Order, Auth, Account Navigation, access-policy, payment and Event Bus regressions.
- **24/24 disposable backend tests:** Returns and Order History, including concurrency,
  migration preservation, ownership, historical amounts and COD.
- All three frontend strict profiles and both backend strict profiles: zero diagnostics.
- Scoped ESLint with zero warnings and scoped Stylelint: passed.
- Real browser/disposable SQLite: five-step multi-product partial return, simulated descriptor,
  historical discounted/taxed preview, explicit confirmation, lost-response reload recovery
  by GET with one additional committed return, history/tracking, rejection and COD zero refund.
  Validated return events independently refreshed Order Details from pending to completed
  partial coverage without changing original totals or delivery status. Fully returned COD
  orders hide the request action while preserving Due on Delivery.
- Both blocks were checked at actual CSS widths **1440, 768 and 375px**, with no horizontal
  overflow. History uses two columns at sufficient component width and separate details on
  narrow screens. Keyboard detail navigation restores focus; compact Account Navigation and
  logout clearing were verified. Synthetic image failures use the existing safe removal
  behavior; extended frozen-clock fixture rate limiting surfaced explicit retry states.

The browser fixture was stopped and disposable databases were removed. No actual customer
database migration, DA.live edit, production configuration change or deployment was performed.
No functional/security blockers remain; DA.live authoring above is a manual follow-up.

## Gate 12B.1: Submission recovery

The recovery blocker is resolved by the existing Return Service's customer-owned
`GET /v1/customer/returns/submissions/{idempotencyKey}` operation. A successful response
is exactly `{idempotencyKey,return}`, with the normalized original UUID key and the
authoritative tracked return. The service validates both the response and key correlation,
using the unchanged credentialed transport, cancellation and owner attestation.

The Return Controller automatically performs GET-only recovery for either known or unknown
return IDs on acquisition/BFCache resume, coalesces concurrent calls before dispatch and
retains the existing owner-scoped Web Lock. A matching committed return resolves the receipt
and submission lock. Missing/foreign records, malformed results, changed receipts, mismatched
known IDs, unavailable coordination and retired authentication remain blocked. A 404 alone
never proves non-admission and never authorizes a replacement POST.

No request bodies, comments or attachment data are persisted in browser storage. Explicit
`startNew()` resets an acknowledged submission, including one recovered with an empty draft.
No EDS blocks, DA.live content, configuration, dependencies or actual databases were changed.

**Modified:** [Return Service](scripts/services/return-service.js),
[validation](scripts/services/return-validation.js), [contracts](scripts/models/returns.d.ts),
[Controller](scripts/controllers/return-controller.js),
[foundation tests](test/return-foundation.test.mjs),
[producer tests](test/return-service-producers.test.mjs) and this README.
The backend reuses its existing return records, repository and HTTP/authorization layers;
no migration or new persistence architecture is needed.

Verified: **134/134 frontend tests passed**, including 27 focused return tests.
All three strict frontend profiles passed with zero diagnostics; scoped ESLint passed
with zero errors/warnings. The real producer test commits a POST, loses its response,
reloads with opaque metadata and recovers through GET without another POST or database row.
Backend verification passed 24 tests, both strict profiles and scoped correctness lint.

## Gate 12B: Return frontend foundation

Reusable foundation only: no Return EDS blocks, DA.live content, production configuration,
uploads, payment reversals or database changes.

### Modules and file inventory

**Created**

- [Return configuration](scripts/config/returns.js): wizard definitions, presentation labels,
  status mappings, technical bounds and strict pagination/query admission.
- [Return contracts](scripts/models/returns.d.ts): readonly API, state, controller and recovery types.
- [Response/input validation](scripts/services/return-validation.js):
  `validateReturnInput`, `validReturnEligibility`, `validReturnPreview`, `validReturnDetails`,
  refund reconciliation, historical identities, quantity ranges and actual status timelines.
- [Return Service](scripts/services/return-service.js): `createReturnService` integrates the
  Gate 12A APIs and Gate 12B.1 submission lookup using shared customer HTTP transport and attestation,
  cancellation and sanitized errors. Return-only limits are 65,536 request bytes and 262,144
  response bytes; existing endpoint limits are unchanged.
- [Recovery Service](scripts/services/return-recovery-service.js):
  `createReturnRecoveryService` prepares durable opaque receipts before dispatch and uses
  owner-scoped native Web Locks. Storage/coordination failures prevent submission.
- [Return State](scripts/state/return-state.js): `createReturnState` owns detached, deeply frozen
  snapshots with immediate, isolated, reentrant subscriptions and no-op suppression.
  `setReturnDetails` and `setSubmittedReturn` commit related private fields atomically;
  controller guards prevent reentrant owner/selection changes from restoring retired data.
- [Return selectors](scripts/selectors/return-selectors.js): selected historical products,
  per-step validity and navigation/submission eligibility.
- [Return Controller](scripts/controllers/return-controller.js): `createReturnController` and
  document-scoped `getReturnController` coordinate independent reads, selection, wizard,
  authoritative preview, explicit confirmation, submission, history, details and recovery.
  `startNew()` resets an acknowledged wizard; it cannot bypass uncertain recovery.
- [Strict contracts fixture](test/return-contracts.ts).
- [Foundation tests](test/return-foundation.test.mjs).
- [Actual backend producer tests](test/return-service-producers.test.mjs), using disposable SQLite
  and a temporary HTTP server only.

**Modified**

- [Shared HTTP admission](scripts/services/customer-http-service.js).
- [Application event registry](scripts/events/application-events.js) and
  [event types](scripts/events/application-events.types.d.ts).
- [Order configuration](scripts/config/orders.js), [Order contracts](scripts/models/order-history.d.ts),
  [Order Service](scripts/services/order-service.js) and [Order Controller](scripts/controllers/order-controller.js).
- [Strict enrollment](tsconfig.product-discovery.json), [scoped lint rules](.eslintrc.js) and this README.

### State and wizard

`ReturnSnapshot` contains owner/epoch and revision; eligible orders, selected order, preview,
history and details resources (`data`, `status`, sanitized `error`); selected return ID;
draft (`orderId`, historical `lineId`/quantity/reason/comment items, simulated attachment
descriptors, step and confirmation); submission status/key/return ID; and opaque recovery state.
Unfinished drafts remain in memory. No order details, comments or attachment contents are
written to browser storage.

Steps: Select Order → Select Products → Return Details → Refund Summary → Review and Submit.
Backend reasons, eligibility deadlines, remaining quantities and refund calculations are
authoritative. Relevant edits invalidate previews/confirmation; unchanged selections preserve
them. Separate request versions, cancellation and live owner/epoch guards prevent retired
responses from replacing current selections. Logout, customer switching, auth rejection,
pagehide/BFCache and final consumer release retire private data.

### API and events

All paths below are under `/v1/customer/returns`:

| Service operation | Contract |
| --- | --- |
| `eligibleOrders` | `GET /eligible-orders?page=1&pageSize=10` |
| `eligibleOrder` | `GET /eligible-orders/{orderId}` |
| `preview` | `POST /preview`, `{orderId,items:[{lineId,quantity}]}` |
| `submit` | `POST /`, `{orderId,items:[{lineId,quantity,reason,comment}],attachments}`, UUID `Idempotency-Key` |
| `history` | `GET /?page=1&pageSize=10` |
| `detail` | `GET /{returnId}` |
| `submission` | `GET /submissions/{idempotencyKey}`, validates `{idempotencyKey,return}` and returns the authoritative details |

Page size is bounded to 20. Attachment descriptors are `{name,kind,simulated:true}` only.
Submission reuses one stable key, coalesces duplicate calls and requires explicit confirmation.
It never automatically replays an uncertain POST or creates a replacement key.

`return.created` and `return.status.changed` carry exactly
`{revision,returnId,orderId,status}`: no financial snapshots, comments or attachment data.
Only validated authoritative creation and forward status timelines are published; retained
observations are bounded. Return History and selected eligibility refresh independently of
Order History/Details. Order Service `includeReturns:true` requests `includeReturns=1`
(plus `view=history` for details), validates additive return data and leaves legacy consumers
unchanged. Pending quantity, completed partial/full coverage and delivery status stay distinct.

### Recovery: authoritative lookup or fail closed

The opaque stored `{version:1,key,returnId}` remains an untrusted hint. Gate 12B.1 resolves
its original key using the customer-owned submission endpoint, never history heuristics or
automatic POST replay. The validated response must echo the normalized key and match any known
return ID; the receipt and owner/epoch must remain current before acknowledgment.
Only a verified committed return unlocks recovery. Empty history, 404, missing/corrupt evidence,
changed metadata and transport failures are not proof of non-admission.
Cleanup failures preserve confirmed outcomes and remain safely retryable with the same key.

### Verification

Run from this repository:

```powershell
node --test test\return-foundation.test.mjs test\return-service-producers.test.mjs test\auth-state.test.mjs test\auth-controller.test.mjs test\auth-service.test.mjs test\account-service.test.mjs test\payment-service.test.mjs test\account-cart-payment.test.mjs test\account-cart-payment-producers.test.mjs test\order-history.test.mjs test\application-events.test.mjs test\event-bus.test.mjs
npm.cmd run typecheck
node node_modules\eslint\bin\eslint.js scripts\config\returns.js scripts\services\return-validation.js scripts\services\return-service.js scripts\services\return-recovery-service.js scripts\state\return-state.js scripts\selectors\return-selectors.js scripts\controllers\return-controller.js scripts\services\customer-http-service.js scripts\events\application-events.js scripts\config\orders.js scripts\services\order-service.js scripts\controllers\order-controller.js test\return-foundation.test.mjs test\return-service-producers.test.mjs --max-warnings 0
```

Focused tests cover all seven actual APIs, lost-response/reload recovery, exact UTF-8 byte/stream boundaries, financial and
tracking contradictions, partial historical selections, wizard validation, no-op/reentrant
state, stale responses, auth/customer retirement, BFCache, idempotency and uncertain reloads,
receipt tampering/cleanup failures, and independent return/order event refresh.

Gate 12B verification: **130/130 tests passed** (23 focused return tests and 107 relevant regressions).
All three existing strict profiles reported zero diagnostics. Scoped ESLint passed with
zero errors and warnings. The pre-existing Node module-type warnings remain unchanged.

## Gate 10D: Saved Items / Wishlist

Implemented the reusable protected `wishlist` block for `/account/wishlist`.
App State remains the only commerce snapshot. Pure Wishlist selectors resolve the full
catalogue, not Listing filters, and use authoritative Wishlist `addedAt` metadata.
The existing shared Commerce Controller owns Add to Cart, removal and recovery.
Add to Cart adds one default configuration and leaves the Wishlist entry unchanged.
Unavailable products remain visible and removable when account mutation is eligible.
Wishlist is independent of Cart Save for Later and never reads historical guest Wishlist.

Search is case-insensitive; the selector's total count is independent of search. Sorting supports
recent additions, name and shared-price ascending/descending order. Account identity epoch,
source and verified ownership gate cards, counts, mutations and sharing; retirement,
pagehide and teardown clear private UI and pending feedback.

Product Card adds a compact `wishlist` presentation with selected hearts,
review counts, shared prices, availability and reusable Remove controls. Existing
presentations retain their behavior. Commerce interaction outcomes use centralized
messages and the shared notification component, including committed-but-refresh-failed results.
Action/share successes are not repeated inline; persistent errors and recovery information
remain accessible. Wishlist cards omit descriptions/highlights, use compact media and align
buttons in equal-height rows. Sort uses the shared `ds-control` arrow and spacing.
There is no Wishlist-specific breadcrumb.
Listing opts into the shared Product Card wishlist toggle; Related Products and recommendations
do not. Hearts follow authoritative Commerce State and use the shared Controller, pending guards
and notifications. Guest clicks request login without changing saved selections.
Recovery controls reuse existing Controller operations; nothing automatically retries
uncertain/rejected commerce operations.

Sharing includes the entire resolved Wishlist's public names and source-aware product
links. Native sharing is preferred; unsupported sharing uses the clipboard. Cancellation
is silent; errors remain retryable. No customer, private entry, authentication or recovery
metadata is included. Unresolved products cannot produce fabricated public links.

**Created:** [Wishlist block](blocks/wishlist/wishlist.js),
[block CSS](blocks/wishlist/wishlist.css), [authoring/messages](scripts/config/wishlist.js),
[selectors](scripts/selectors/wishlist-selectors.js),
[sharing](scripts/utils/wishlist-sharing.js), [tests](test/commerce-wishlist.test.mjs).

**Modified:** [Product Card](components/product-card/product-card.js),
[types](components/product-card/product-card.types.d.ts),
[component CSS](components/product-card/product-card.css),
[access policy](scripts/config/access-policy.js),
[pricing service](scripts/services/product-pricing-service.js),
[Discovery Context](scripts/controllers/product-discovery-context.js),
[Card tests](test/product-card.test.mjs), [access tests](test/access-policy.test.mjs),
[Context fixture](test/product-discovery-context.test.mjs),
[strict enrollment](tsconfig.product-discovery.json),
[coverage guard](test/typecheck-baseline.json), [lint](.eslintrc.js),
both development skills and this README.

The existing document pricing accessor/cache moved into the existing pricing service,
with the same Discovery Context export retained. This shares the **same** instance with
existing consumers and lets the new block use the strictly checked pricing module without
pulling unrelated Discovery UI orchestration into its strict dependency graph.
No new service, controller or state store was introduced.

### DA.live authoring (instructions only; nothing published)

Create `/account/wishlist`. Put these two blocks in the **same section**, Account Navigation
first. Do not insert a section break between them. Existing account layout/bootstrap
will place navigation beside the Wishlist.

| Account Navigation | |
| --- | --- |
| Heading | My Account |
| Logout Label | Logout |

| Wishlist | |
| --- | --- |
| Schema Version | 1 |
| Search Label | Search saved items |
| Search Placeholder | Search in saved items |
| Sort Label | Sort by |
| Recently Added Label | Recently Added |
| Name Sort Label | Name A-Z |
| Price Low Label | Price Low-High |
| Price High Label | Price High-Low |
| Share Label | Share Wishlist |
| Add Label | Add to Cart |
| Remove Label | Remove |
| Columns | 4 |

The block tables above have a merged/full-width block-name header and **two data columns**.
Labels are optional and default to the values shown; Columns is an integer from 1 to 4.
Unknown, duplicate or invalid settings fail explicitly. Retired Heading/Description rows
are accepted but ignored for existing authored tables; remove those block rows when updating content.

Keep the existing authored Saved Items page heading and description. The Wishlist block
does not generate another heading or introductory description and never hides authored content.

Section metadata for that same section must contain exactly this style row:

| Section Metadata | |
| --- | --- |
| Style | account-layout, account-background |

Page metadata:

| Metadata | |
| --- | --- |
| Title | Saved Items |
| Description | Your saved products |
| Robots | noindex, nofollow |
| Custom Meta Key | product-source |
| Custom Meta Value | local |

Use `dummyjson` instead of `local` only for the explicitly selected DummyJSON catalogue.
Do not use direct `product-source` metadata, query parameters or duplicate custom keys.
Keep the existing homepage currency authority.

In the existing `/data/account-navigation` sheet, add or replace **only** the Wishlist row;
preserve other rows and avoid duplicate route IDs:

| label | routeId | enabled |
| --- | --- | --- |
| Saved Items | wishlist | true |

### Verification and remaining acceptance

Focused UI correction verification: **26 tests passed**, including notification counts,
retired completions, compact Product Card compatibility and authored-heading preservation.
Strict profiles/contracts and scoped JS/CSS lint passed. The isolated browser confirmed
1/2/4-column layouts without overflow, contained landscape/portrait images, equal row
heights/aligned buttons, 160px media, 16px internal padding/image-to-title spacing and
8px button spacing. Product information flows naturally without reserved title/rating
tracks or fixed card heights. The block renders no heading/description; authored page
content remains intact. Shared notifications and Sort styling are preserved.
No full regression was run.

Initial Gate 10D focused run: **57 passed, zero failed**. Both strict profiles and the contract/
coverage-integrity checks passed with zero diagnostics. Scoped JavaScript/CSS lint and
whitespace checks passed. No full application regression was repeated.

Focused tests cover full-catalogue resolution, search/count/sorts, stock/default variants,
shared Money, Add/Remove, selected hearts, unresolved products, pending/rejected outcomes,
native sharing/cancellation/clipboard, ownership/source retirement, BFCache, teardown,
loading/empty/errors and pricing retry. Existing Product Card, access policy, pricing,
interaction and Discovery Context tests are included; no full application regression.

The isolated synthetic browser fixture confirmed 375/768/1440px layouts with 1/2/4 columns
and no horizontal overflow, native keyboard focus to Sort, search-independent sharing,
Add/Remove and immediate removal of all private cards after logout. It did not access the
running backend, database or real customer storage.

Manual acceptance remains: author the tables, verify real login/guest-Cart merge and the
current customer's authoritative Wishlist, test native OS share/clipboard permissions,
and visually compare the supplied reference. Prior Gate 10C.1/10C.3 browser failures below
remain open and were not investigated. Hosted commerce/payment activation remains disabled;
no backend, Auth Controller, payment/bootstrap, database, deployment or DA.live changes.

## Gate 11: Customer Order History and Order Details

### Architecture and exact files

New reusable blocks:
[Order History](blocks/order-history/order-history.js) and its
[styles](blocks/order-history/order-history.css);
[Order Details](blocks/order-details/order-details.js) and its
[styles](blocks/order-details/order-details.css).

New shared modules:
[Order Controller](scripts/controllers/order-controller.js),
[Order Service](scripts/services/order-service.js),
[history contracts](scripts/models/order-history.d.ts),
[configuration/query validation](scripts/config/orders.js),
[Buy Again selector](scripts/selectors/order-history-selectors.js),
[close icon](icons/close.svg), and
[focused tests](test/order-history.test.mjs).

Directly modified integration files:
[customer HTTP](scripts/services/customer-http-service.js),
[account access policy](scripts/config/access-policy.js),
[Account Navigation](blocks/account-navigation/account-navigation.js),
[account layout styles](styles/styles.css),
[navigation tests](test/account-navigation.test.mjs),
[access tests](test/access-policy.test.mjs),
[strict enrollment](tsconfig.product-discovery.json), [.eslintrc.js](.eslintrc.js),
and this README.

`getOrderController(document)` shares one ref-counted controller across independent
blocks. Its snapshot subscriptions communicate selection without cross-block DOM
manipulation or duplicate Event Bus publications. No second order store, browser
history persistence, checkout Order Context changes or new dependencies are introduced.
Equivalent reads coalesce; query/selection changes abort older reads. Logout, expiry,
customer switching, owner-attestation failures, BFCache suspension and final consumer
release retire private presentation and late responses.

`createOrderService` reuses credentialed customer HTTP and existing immutable-order
validation. `validateOrderQuery`/`parseOrderQuery` also define the backend listing grammar.
`selectBuyAgain` resolves exact current catalogue identities and variants using existing
Cart/product/pricing/commerce selectors; the controller dispatches through the shared
Commerce Controller. Current stock, capacity, prices, source, verified ownership,
pending operations and recovery remain authoritative. Historical snapshots never change.
Unavailable lines receive named feedback; confirmed partial additions and uncertain or
refresh-failed outcomes are not presented as complete success. Shared notifications
announce results once; necessary persistent partial/recovery feedback is not live-announced
again.

Historical customer orders are independent of the active checkout context. Details are
initially hidden. CSS-only account composition expands a right-hand panel when the shared
account layout container is at least 1072px wide, with History/Details proportions of
1.08:1, and restores full list width on close. Narrower layouts use a separate Details
view; Back preserves controls, pagination, card focus and relevant scroll. The existing
900px Account Navigation breakpoint is unchanged.
Very narrow details use a vertical tracking timeline to keep milestone names readable.
Only recorded tracking timestamps appear. COD remains Due on Delivery.

### API and migration prerequisite

- `GET /v1/customer/orders`: `{orders,total,page,pageSize}`.
- Existing `GET /v1/customer/orders/{id}`: unchanged immutable snapshot.
- `GET /v1/customer/orders/{id}?view=history`: `{order,delivery}`.
- Query: `search` (maximum 100 characters), `status`, `from`, `to`,
  `sort=recent|oldest`, `page=1..100000`, `pageSize=1..20` (default 10).
- `status=all|confirmed|processing|out_for_delivery|delivered|cancelled|returned`.
  Dates are valid `YYYY-MM-DD`, inclusive UTC calendar days. Unknown/duplicate
  parameters are rejected. Sorting is stable; the count reflects all matching orders,
  not the current page.

The backend requires explicit delivery migration 3 before the new local runtime starts.
Existing immutable snapshots are unchanged and receive Confirmed with **no fabricated
tracking timestamps**. Newly successful orders receive an actual Confirmed event in the
existing payment completion transaction. No customer delivery mutation, cancellation,
Returns, automatic progression, refunds or hosting activation was added.

Exact backup/migration/start commands and backend file changes are in the
[backend Gate 11 documentation](../EDS-payment-backend/README.md#gate-11-customer-order-history).
Keep both repositories together for their shared contracts. No pinned hosted frontend
revision or deployment was changed; do not deploy the backend alone against an older
frontend contract checkout.

### Exact DA.live authoring (manual only)

Create `/account/orders` using the existing account page layout. In the DA.live block
library, add these two tables. Merge the first/header row across both columns; keep
exactly two columns for configuration rows. All listed settings are optional.

| Order History | |
| --- | --- |
| Heading | Order History |
| Description | View and manage your orders. |
| Search Label | Search by order reference or product name |
| Status Label | Delivery status |
| Sort Label | Sort by |

| Order Details | |
| --- | --- |
| Details Heading | Order Details |
| Buy Again Label | Buy Again |
| Back Label | Back to Orders |

Place **Account Navigation, Order History, Order Details**, in that order, in one
section. Reuse this Account Navigation table:

| Account Navigation | |
| --- | --- |
| Heading | My Account |
| Logout Label | Logout |

That same section has:

| Section Metadata | |
| --- | --- |
| Style | account-layout, account-background |

Do not add another authored H1/introductory description or breadcrumb: Order History
renders its configured heading and description. Remove a legacy duplicate authored
heading manually if the existing page contains one; JavaScript never hides authored
content. Do not put Order Details in a separate section.

Page metadata:

| Metadata | |
| --- | --- |
| Title | Order History |
| Description | View your orders and historical order details |
| Robots | noindex, nofollow |
| Custom Meta Key | product-source |
| Custom Meta Value | local |

Use `dummyjson` only when intentionally choosing that current catalogue. Historical
orders from either source remain readable; Buy Again requires the matching current
source. Do not author direct `product-source` metadata or source query parameters.
Preserve the existing homepage currency authority.

In the existing `/data/account-navigation` sheet, add or replace **only** this row,
retaining the other rows and avoiding duplicate route IDs:

| label | routeId | enabled |
| --- | --- | --- |
| Order History | orders | true |

Orders is now permitted by the existing protected route policy. Returns remains disabled.
No DA.live content or navigation sheet was changed or published by the implementation.

### Presentation refinement

Both block Views/styles, order presentation labels and shared account layout styles
use dark headings, compact controls/cards, neutral thumbnails and subtle lavender
selection. Search includes the existing icon; native From/To inputs form an accessible
UTC date range without a visible timezone suffix. Count and Sort share one row.
Paid uses a green tick and light-green badge (with simulated-payment title); COD remains
amber Due on Delivery, separate from delivery status. Thumbnail slots align across cards,
and item counts use singular/plural labels. Heading, controls, count and sorting remain
full-width above the desktop list/detail split; closing details restores the full list.
Details formats recipient/address lines and aligns delivery/payment sections.
Order Details has no Returns & Refunds section, and History cards omit return summary
text. Completed full-return coverage displays Returned instead of the payment badge
in both views; pending/partial returns retain Paid or Due on Delivery. This changes
presentation only, not payment records or delivery status. Return functionality
remains accessible from the dedicated Returns & Refunds account page.
Details uses the existing cart icon, connected recorded-only tracking,
compact historical item rows, responsive delivery/payment columns and a distinct total.
Internal layouts use container queries rather than assuming viewport width is available.
No Controller, Service, API, payment, ownership, pricing or Buy Again logic changed.
Authoring tables and the compact Account Navigation remain unchanged.

Refinement verification: **13 focused order tests passed**, product-discovery strict
checking and scoped JS/CSS lint passed. Real blocks with synthetic HTTP/identity/commerce
fixtures were checked at exact CSS widths **375, 390, 768, 1280 and 1440px**, selected and
unselected, with no horizontal overflow; narrower desktop 1100px used separate Details.
Screenshots covered desktop, tablet and mobile. Native keyboard selection, search,
status/date filtering, sorting, pagination and Back preserved controls/card focus;
a nonzero 180px list scroll position was restored exactly. This UI-only fixture used
no database or actual backend; signed-in actual-storefront visual acceptance remains.
No full regression was repeated.

### Focused verification and manual acceptance

**46 frontend tests passed**, including 13 Order History tests, existing mobile account
navigation/access policy, payment transport/entry and Order Confirmation compatibility.
Frontend strict profiles and integrity passed with zero diagnostics. Scoped JS/CSS lint
passed. The backend's **14 targeted history/account-payment HTTP tests passed** and its
customer-payment strict contracts passed; earlier green payment regression evidence was
reused, with the directly outdated migration fixture corrected and rechecked.
No full application regression was repeated.

The isolated browser uses a disposable synthetic database, the real Order Service and
both real blocks; identity and commerce dispatch are injected test doubles, not a change
to production authentication. No actual customer storage or running backend was used.
Desktop 1440px and mobile 320/375px plus tablet 767/769px were checked for initial full-width
listing, selected details, overflow, image containment and 44px targets. Initial viewport
sizing at the integrated browser's 80% zoom checked both adjacent tablet widths; the
presentation refinement below uses device emulation to verify exact 768px.
Search, delivery/date filters, sorting, pagination, Back/focus, keyboard selection,
mobile disclosure/Escape, retry after transport errors, partial Buy Again notifications,
immutable historical prices and immediate private-data retirement on logout were exercised.
Mobile Back restored the recorded scroll position exactly. Account Navigation sign-in
now preserves the validated current account destination instead of always returning
Orders visitors to Profile; disabled destinations retain the existing safe fallback.
The documented SQLite backup command was also verified against disposable data.

Manual acceptance after you execute the safe backend migration/restart and author the
page: sign in as the synthetic customer; check old/new Card and COD orders; verify search,
filters, paging, desktop panel and mobile Back; Buy Again at current prices; then log out
or switch customers and verify private orders disappear. Use a second customer to verify
ownership. Confirm real account-Cart recovery, unavailable variants and native keyboard
behavior on your target browsers. The actual migration, DA.live authoring, real customer
end-to-end validation and existing Gate 10C.1/10C.3 unclassified browser failures remain
open; their previous tracker is preserved. Hosted commerce/payment remains disabled.

## Gate 10E: Mobile Account Navigation and Wishlist toolbar

Below the existing 900px account-layout breakpoint, Account Navigation is a
default-collapsed disclosure showing the verified customer's greeting and the active
authored page label/icon. Enabled sheet links and separated Logout appear on expansion.
Enter/Space, Escape with focus restoration, link navigation, responsive transitions,
identity retirement and lifecycle cleanup are supported. Desktop presentation and
configuration-gated Orders/Returns are preserved. No navigation sheet changes are needed.

The Wishlist toolbar now places an outlined, accessible Share Wishlist icon immediately
right of Sort. Narrow screens use a full-width search followed by Sort/Share. Sharing,
clipboard fallback, notifications, commerce commands and Product Card layout are unchanged.
Shared mobile account layout uses softer purple, 16px gutters/spacing and 44px controls.

Verification: **52 focused tests passed, zero failed** across Account Navigation, Wishlist,
Profile, Addresses and account layout. Strict profiles/integrity and scoped JS/CSS lint
passed. Disposable synthetic browser pages confirmed all three account pages at effective
320/375/1440px and both 767/769px around the requested 768px tablet width: no horizontal
overflow, collapsed/expanded navigation, active links, keyboard/focus, logout/private-data
retirement, responsive transitions and Wishlist sharing. Browser zoom at 80% prevents an
exact 768px effective viewport with integer viewport sizing; exact-width manual acceptance
and native OS share/clipboard permissions remain. Desktop, mobile collapsed/expanded and
tablet screenshots were visually inspected. No full regression, backend/database changes,
deployment, hosted activation or DA.live edits were performed. Earlier tracked failures
remain open.

## Gate 10C.3: Local-only activation

The existing Commerce Lifecycle now starts before eager consumers and uses the same
document Commerce Controller. Authentication restoration starts early without delaying
public browsing; unknown/unavailable identity still blocks commerce authority and writes.
Catalogue/source establishment drives the existing lifecycle subscription. Checkout
continues to require verified ownership and authoritative commerce readiness.

Both flags share the exact-origin gate in commerce configuration:
`http://localhost:3000` or `http://localhost:4191` only. Hosted origins, HTTPS localhost,
127.0.0.1 aliases and other ports remain disabled, even if transport allowlists change.
There is no new controller, service or store. Existing logout/pagehide retirement and
BFCache authentication/reacquisition are reused, not replaced by bootstrap listeners.

**Changed frontend files:** [bootstrap](scripts/scripts.js),
[commerce configuration](scripts/config/commerce.js),
[payment configuration](scripts/config/payment.js),
[activation tests](test/commerce-activation.test.mjs) (created),
[producer tests](test/account-cart-payment-producers.test.mjs),
[development guidance](.github/skills/product-discovery-development/SKILL.md) and this README.
Backend changes and exact user-executed backup/startup commands are in
[backend guidance](../EDS-payment-backend/README.md): runtime configuration/contracts,
runtime option forwarding, configuration tests and disposable producer fixtures only.
No actual database, running backend, DA.live content or hosted deployment was changed.

### Verification and open acceptance items

- Final targeted frontend run: **194 tests, 193 passed, one failed**. Activation/origin
  gates, automatic merge, account ownership, reservation/payment recovery, coordinated
  guest writers, checkout and functional Listing/product navigation cases passed.
- The one failure is the carried-forward protected browser test:
  `Runtime.enable` timeout at `navigate:local:/local/order-confirmation`.
  It passed in Gate 10C.2 but recurred here; it remains unclassified and open.
  The intermediate public-Cart stall was corrected by exact-origin gating and
  nonblocking restoration; assertions were not weakened.
- Backend targeted configuration/preparation and legacy recovery: **three passed**,
  using disposable databases. Frontend strict profiles/integrity/contracts and both
  backend contract profiles passed. Scoped lint and whitespace checks passed.
- Actual same-origin browser tabs exercised native Web Locks: exclusive source ownership,
  busy rejection in both directions, release/reacquisition with newer storage preserved,
  exclusive short registry locks and zero held locks afterward. Unapproved ephemeral
  browser origin correctly kept both activation flags off.
- A separate fully isolated local-bootstrap browser attempt was refused by the integrated
  browser's storage-affinity restriction before creating a page or making backend requests.
  No unsafe shared-storage fallback was used. Activated account/payment UI journeys remain
  manual cutover checks after the user restarts the backend with enforcement.
- All earlier Header/PDP and unclassified browser tracker entries remain open. Functional
  navigation unit/Listing checks do not close the long PDP browser-navigation timeout.
  Cosmetic fixes are deferred. No additional full regression was run; Gate 10C.2's
  1,641-pass/zero-failure/six-skip result remains historical evidence, not current acceptance.

### Manual local cutover checks

Execute the backend backup/startup commands yourself, retaining existing private settings.
Do not migrate an unprepared database without separate approval. Use an existing frontend
server at an approved origin and close mixed-version tabs before testing.

1. For Local and DummyJSON, build guest Cart intent, log in and verify one automatic merge,
   preserved historical Wishlist/saved entries and no repeated merge on notifications/reload.
2. Exercise account Cart/Wishlist/Header in two tabs: ownership switches must hide private
   data; a competing guest writer must show busy, then reacquire current storage safely.
3. Checkout the full authoritative Cart; inspect revision/entry IDs and reservations.
   Verify success refreshes account Cart without browser subtraction.
4. Interrupt merge/payment responses and reload: recover the original ID with GET only.
   Failed Cart refresh must retain payment success and stale/non-mutable Cart state.
5. Logout/switch customer during requests, use Back/Forward and BFCache, and verify immediate
   retirement, no stale counts, preserved fences and no mutation replay.
6. Verify Listing-to-PDP navigation and intended destination restoration. Keep unresolved
   content/lifecycle assertions tracked separately from cosmetic presentation issues.

## Gate 10C.2: Default-off account Cart payment

Implementation and focused verification are complete. Production account commerce and
account payment remain **disabled**; this gate does not approve their activation.
No backend, actual database, running backend, Auth Controller, bootstrap, EDS block or
DA.live changes were made.

### Flow and reusable functions

- `selectAccountCartCheckout` adds explicit opt-in eligibility to existing Cart/Order
  selectors: an authoritative ready account snapshot, full entry identities, no
  reservations, no commerce recovery/conflict and no processing/unknown payment.
  Existing catalogue availability, stock, pricing, forms and checkout draft checks remain.
- Order Context captures the full Cart as `{version:2, source, cart:{revision, entries}}`,
  with original entry IDs, merchandise IDs, variants and quantities plus the existing
  money, shipping, coupon, payment and fulfilment fields. Changes after preparation
  invalidate admission; there is no automatic rebasing.
- Existing payment commands route to `submitCartOrder`; duplicate in-flight IDs share
  one promise and another account admission is rejected during payment uncertainty.
  Existing customer transport supplies verified owner attestation, credentialed requests,
  fresh single-use CSRF, limits and error classification.
- Payment Service uses existing `POST /v1/customer/cart-orders`,
  `GET /v1/customer/cart-submissions/{id}` and owner/source unresolved discovery.
  The backend reserves and reconciles account quantities. No frontend subtraction occurs.
- Existing Payment Workflow prioritizes durable recovery before dispatch and performs
  GET-only checks/discovery after uncertainty. Rejected/uncertain submissions never replay
  automatically. Confirmation still reads the existing customer orders endpoint.
- Fresh validated payment provenance determines cleanup, not the current commerce mode.
  Account completion uses the shared Commerce Controller's `refresh` rather than the
  guest purchased-Cart journal. A failed refresh retains successful payment status and
  the original ticket; Order Context marks the Cart stale/non-mutable. Released reservations
  also require authoritative refresh before retiring a failed/timed-out payment ticket.
  Retired owner/source responses cannot refresh, subtract or acknowledge another scope.

### Recovery compatibility and limitations

The existing `product-discovery.payment-submission.v2.{source}.{customerId}` key remains.
Legacy v2 records retain their exact five-field shape and purchased-line provenance.
Account v3 records contain only
`{version:3, source, customerId, submissionId, purchasedLines:null,
mode:'account-cart', cartRevision}`. The revision is original admission metadata, or
`null` for GET-discovered work. No snapshots, receipts, credentials, fulfilment, profile
or authentication epochs are persisted. Versions, owners, sources and modes are strictly
validated; corrupt or ambiguous storage blocks new admission.

Durable preparation precedes dispatch. A crash between those steps can leave a ticket
whose lookup returns 404; it remains unresolved, potentially indefinitely, rather than
permitting an unsafe replacement. Backend reservations/idempotency remain authoritative;
browser storage is not a cross-tab payment transaction or a replay queue.
Historical settlement revisions are not installed as the current Cart revision.

### Exact Gate 10C.2 files

**Created:** [account payment tests](test/account-cart-payment.test.mjs),
[disposable producer tests](test/account-cart-payment-producers.test.mjs).

**Modified runtime/contracts:**
[customer endpoint configuration](scripts/config/customer-http.js),
[payment opt-in configuration](scripts/config/payment.js),
[payment constants](scripts/constants/payment-constants.js),
[customer payment types](scripts/models/customer-payment.d.ts),
[workflow/payment types](scripts/models/payment.d.ts),
[Payment Service](scripts/services/payment-service.js),
[Recovery Service](scripts/services/payment-recovery-service.js),
[payment commands](scripts/state/internal/payment-commands.js),
[App State](scripts/state/app-state.js),
[commerce selectors](scripts/selectors/commerce-selectors.js),
[Cart selectors](scripts/selectors/cart-selectors.js),
[Order selectors](scripts/selectors/order-selectors.js),
[Payment Workflow](scripts/checkout/payment-workflow.js),
[Order Context](scripts/controllers/order-context.js).

**Modified fixtures/configuration/documentation:**
[Order Context tests](test/order-context.test.mjs),
[billing/preparation tests](test/payment-billing.test.mjs),
[lint configuration](.eslintrc.js),
[development skill](.github/skills/product-discovery-development/SKILL.md)
and this README. Fixture updates preserve behavioral assertions and model normalized
account variants; lint overrides follow the existing producer-test conventions.

### Verification and activation blockers

- Focused payment, billing, UI, reservation, owner and producer suites: **160 passed,
  zero failed**; includes three producer tests using disposable SQLite and ephemeral ports.
- One bounded final frontend regression: **1,647 total; 1,641 passed, zero failed,
  six existing skips**. Compiler-integrity regression cases passed.
- Both strict profiles and compiler/contract checks: **zero diagnostics**; protected
  enrollment remains **112/147 (76.2%)**. Scoped lint: **zero errors/warnings**.
  Whitespace checks passed.
- No new outstanding Gate 10C.2 verification failures. The protected-navigation browser
  case passed in this run, but this does not diagnose or close its earlier Gate 10C.1
  timeout. All prior Gate 10C.1 tracker entries below remain open; separate Header/PDP
  journeys were not rerun or investigated.
- Activation still requires Gate 10C.1 acceptance, approved lifecycle/payment cutover
  and mixed-client rollout. Account-payment browser UX under an activated lifecycle
  remains a later cutover verification task. No UI redesign or new architectural layer
  was introduced.

## Gate 10C.1: Shared commerce consumers

Listing, Product Actions, Cart/Save for Later and Header now consume one App State
snapshot. Related Products remains unchanged because it has no commerce actions.
`getCommerceController(document)` returns one shared Controller for consumers and
future default lifecycle activation; disconnecting a view does not dispose it.
Production authentication-commerce activation remains **disabled**.

Consumer flow: block -> `createCommerceInteraction` -> shared Commerce Controller
intent -> existing guest command or account Commerce Service -> App State -> existing
Pub/Sub/Event Bus renderers. Blocks do not select storage authority or call commerce APIs.
The stateless internal consumer helper adds no store or subscribers.

Controller intents: `addToCart`, `setCartQuantity`, `removeFromCart`,
`setWishlistSelected`, `moveCartItemToSaved`, `restoreSavedItem`, `removeSavedItem`,
`acknowledgeCartPriceChange`, `retryCommercePersistence`, `recoverCommerce`,
`refreshCommerce` and `retryGuestMerge`. Results contain outcome/refresh/durability,
safe codes and warning codes, never private receipts or account snapshots.

Guest Wishlist additions are denied with “Please log in to add items to your wishlist.”
Historical guest records still hydrate and can be removed; no automatic migration occurs.
Verified authentication while account activation is disabled never falls back to a browser
Wishlist addition. Central configuration owns notices and error messages.

Interaction pending tokens are UI-only and per target, preserving unrelated guest actions.
Uncertain operations permit original-ID GET recovery, not replay. A committed mutation
with failed refresh is still committed; refresh is required before new account admission.
Cart controls preserve unavailable merchandise IDs and enforce backend reservation limits.
Owner/source retirement invalidates pending feedback and hides stale private projections.

Remaining cutover requirements: approved lifecycle bootstrap, all consumer readiness,
account payment integration and mixed-client/Web Locks rollout approval. Legacy payment
admission and browser purchased-Cart cleanup remain guest-only. Gate 10C.2 account
payment integration is implemented separately above, with activation disabled.
Browser fixtures seed historical Wishlist data explicitly; they do not bypass production
guest-addition restrictions. Broader unrelated PDP fixture debt is reported separately.

### Gate status: implementation complete, acceptance pending

Exact Gate 10C.1 file inventory (relative to this repository):

**Created:** [consumer commands](scripts/controllers/internal/commerce-consumer-commands.js),
[interaction helper](scripts/utils/commerce-interaction.js),
[consumer tests](test/commerce-consumer-commands.test.mjs),
[interaction tests](test/commerce-interaction.test.mjs),
[strict consumer contracts](test/commerce-consumer-contracts.ts),
[historical guest fixtures](test/commerce-guest-fixtures.js).

**Modified runtime:** [Commerce Controller](scripts/controllers/commerce-controller.js),
[Lifecycle](scripts/controllers/commerce-lifecycle.js),
[Discovery Context](scripts/controllers/product-discovery-context.js),
[configuration](scripts/config/commerce.js),
[commerce types](scripts/models/commerce.d.ts),
[App State](scripts/state/app-state.js),
[commerce selectors](scripts/selectors/commerce-selectors.js),
[Cart selectors](scripts/selectors/cart-selectors.js),
[Listing](blocks/product-listing/product-listing.js),
[Product Actions](blocks/product-actions/product-actions.js),
[Cart](blocks/shopping-cart/shopping-cart.js),
[Header](blocks/header/header.js),
[Product Card](components/product-card/product-card.js),
[Product Card types](components/product-card/product-card.types.d.ts).

**Modified tests/configuration/documentation:**
[controller fixtures](test/commerce-controller-fixtures.mjs),
[App State tests](test/app-state.test.mjs),
[producer tests](test/commerce-service-producers.test.mjs),
[PDP suite](test/pdp-blocks.browser.js),
[PDP journey](test/pdp-journey.mjs),
[payment fixtures only](test/payment.browser.js),
[Cart journey](test/shopping-cart-journey.mjs),
[Header journey](test/header-journey.mjs),
[Listing tests](test/product-listing-progressive.test.mjs),
[Product Card tests](test/product-card.test.mjs),
[strict profile](tsconfig.product-discovery.json),
[protected baseline](test/typecheck-baseline.json),
[lint configuration](.eslintrc.js),
[development guidance](.github/skills/product-discovery-development/SKILL.md)
and this README.

- One bounded final frontend regression: 1,616 passed, one failed, six existing skips
  (1,623 total). The failure is the real-Chrome protected-navigation test:
  `Runtime.enable` timed out at `navigate:local:/local/order-confirmation`.
  A focused isolated retry reproduced it. This is a browser-protocol timeout,
  not a demonstrated authorization failure; its root cause remains unclassified.
- Listing/Product Card focused verification: 32 passed, zero failed. The pending-focus
  defect was corrected: temporary pending disablement is not exhausted inventory.
  The fixtures use a bounded explicit clock and strict node-identity assertions rather
  than recursive comparisons of circular DOM nodes; timing thresholds are retained.
- Cart browser journey: 81 assertions, zero page errors, Local and DummyJSON,
  including Save for Later, persistence failures, BFCache, focus and responsive layouts.
- PDP browser suite: 274 passed, 19 failed. All migrated Product Actions/Wishlist
  cases passed. Remaining assertions concern Information structured/decorative content,
  disclosure and mutation stability; composition block order; Details normalized/HTML-like
  content. These unchanged-feature failures are not proven to be pre-existing.
  Missing native-key bindings remain reported skips.
- Header journey stops at the existing shared-command typography assertion; earlier
  commerce scenarios pass. The long PDP journey stops waiting for the loaded Listing
  link. Neither root cause is classified; do not treat these as acceptance passes.
- Both strict profiles, integrity/contracts: zero diagnostics; protected scope
  112/147 (76.2%). Scoped lint and whitespace checks passed.

Gate 10C.1 is implementation complete, acceptance pending. Resolve the critical protected-navigation
browser timeout and classify remaining browser failures before claiming complete verification.
No backend, Auth Controller, Payment Workflow, production bootstrap or Related Products
implementation changes were made. A small default lifecycle Controller-selection change
ensures the future opt-in lifecycle shares the consumer instance; activation stays disabled.

### Gate 10C.1 outstanding regression tracker

All failures remain open. No Gate 10C.2 work may implicitly close or reclassify them.
The final regression was 1,616 passed / one failed / six skipped; the separate PDP
browser suite was 274 passed / 19 failed. Exact outstanding assertions follow.

| Suite / exact failing test name | Scope / observed failure | Status and impact |
| --- | --- | --- |
| real Chrome gates Eager initialization, restores intended navigation and protects checkout ownership | `Runtime.enable` timeout at `navigate:local:/local/order-confirmation`; isolated retry reproduced | Open, critical acceptance blocker; browser-protocol timeout, root cause unclassified |
| Header: responsive navigation and lifecycle | `Shared command type` typography assertion | Open; not demonstrated to be a commerce defect |
| PDP journey: initial Listing navigation | Loaded Listing-link wait times out | Open; consumer navigation verification incomplete, root cause unclassified |
| Information: local/dummyjson structured cells and three checked features match JSON | Structured specification assertion | Open; two PDP failures, origin unproven |
| Information: local/dummyjson decorative hardware icons and exact configured values | Content/icon assertion | Open; two PDP failures, origin unproven |
| Information: local/dummyjson demonstration claims are disclosed, never genuine comparisons | Disclosure assertion | Open; two PDP failures, origin unproven |
| Information: local/dummyjson currency transitions, stable nodes and instance lifecycle | `Unchanged shared updates must not mutate Information nodes` | Open; two PDP failures, origin unproven |
| local/dummyjson: Composition: complete | `Authored block order stays unchanged` | Open; two PDP failures, origin unproven |
| local/dummyjson: Composition: without Details | `Authored block order stays unchanged` | Open; two PDP failures, origin unproven |
| local/dummyjson: Composition: without Related | `Authored block order stays unchanged` | Open; two PDP failures, origin unproven |
| local/dummyjson: Composition: without product-actions | `Authored block order stays unchanged` | Open; two PDP failures, origin unproven |
| local/dummyjson: Details normalized content, semantics and introduction | Normalized-content assertion | Open; two PDP failures, origin unproven |
| local: Details HTML-like text is inert | Inert-content assertion | Open; one PDP failure, origin unproven |

Existing six frontend skips and separately reported native-key/browser fixture skips
remain tracked limitations, not passes. The pending-focus defect and Listing fixture
stall are resolved; all migrated Product Actions/Wishlist browser cases and the
81-assertion Cart journey passed. Production account activation remains disabled.

## Gate 10B.3: Opt-in authentication lifecycle and durable commerce recovery

The running storefront remains unchanged. [Commerce Lifecycle](scripts/controllers/commerce-lifecycle.js)
defaults to `enabled: false`: no subscriptions, activation, recovery writes or requests.
There is no production bootstrap/block wiring and no account-payment integration.
Auth Controller owns authentication, Commerce Controller owns operations and App State
owns the only active account snapshot. The lifecycle adds only reconciliation scheduling;
the approved private [operation recovery helper](scripts/controllers/internal/commerce-operation-recovery.js)
has no state store, subscribers, authentication logic or operation slot.

### Lifecycle and dependency flow

Auth State + App State subscriptions -> Lifecycle -> Commerce Controller ->
Commerce Service / Recovery Service / Coordination Service -> App State commands.

| Verified condition | Behavior inside the opt-in boundary |
| --- | --- |
| Unknown, unavailable or expired authentication | Immediately retire private account data and requests; block, never assume anonymity |
| Registration without verified authentication | No account activation |
| Source unresolved | Block until explicit selection or catalogue initialization establishes the source |
| Confirmed anonymous | Acquire exclusive source writer lease; reject unresolved merge fences; reconcile current guest storage |
| Verified customer | Activate account, check registry before readiness, load current snapshot, then recover existing tickets |
| No ticket/conflict and eligible nonempty guest Cart | Request one automatic initial merge with a caller-owned ID |
| Repeated/reentrant notifications, same-session updates | Coalesce the existing activation; do not initiate another merge |
| Logout, customer/source switch or disposal | Abort and retire immediately; retain durable fences and recovery evidence |
| Navigation/BFCache | Release ownership on pagehide; reuse Auth Controller lifecycle restoration before reactivation |

Existing tickets always precede new merge admission. Rejected merges retain their
ticket, including across reload, and require an explicit subsequent `mergeGuestCart`
attempt. That attempt obtains fresh rejection evidence before atomically replacing
the rejected ticket. Uncertain operations permit GET-only recovery: no replay,
replacement IDs, rebasing or polling. A lookup 404 can remain unresolved indefinitely.
A snapshot refresh alone cannot resolve an uncertain operation.
An initialized default catalogue source is eligible only inside the installed writer
boundary. Detached callers still require explicit source selection; idle catalogue
defaults never establish a source.
An admitted merge rejected without a durable backend receipt retains its prepared
ticket; a later lookup 404 cannot authorize replacement and can require indefinite
fail-closed recovery. Storage failure before ticket admission creates no backend mutation.

### Durable recovery contract

[Recovery Service](scripts/services/commerce-recovery-service.js) uses the versioned
`product-discovery.commerce-recovery.v1` localStorage registry:

```json
{
  "version": 1,
  "tickets": [{
    "customerId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    "source": "local",
    "operationId": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    "originalRevision": null,
    "command": {"kind": "merge", "input": {"items": [{"productId": "synthetic", "variantId": null, "quantity": 2}]}},
    "createdAt": 0,
    "phase": "prepared",
    "confirmedOutcome": null,
    "guest": {"cartFingerprint": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "cleanup": null}
  }]
}
```

Ordinary commands retain their original revision and validated input/entry ID; `guest`
is null. Phases are `prepared`, `receipt-confirmed`, `cleanup-prepared`,
`cleanup-confirmed`. Cleanup adds `{before, after}` full-envelope SHA-256 fingerprints.
Only merge has a null revision. No account snapshots, private receipts, credentials,
profiles or process-local epochs are stored.

Bounds are eight tickets, 40 KiB per ticket and 256 KiB for the registry; one outstanding
operation per customer/source and one merge per source across customers. There is no
expiry or eviction. Exact schema, command, identity, cardinality and byte validation
precedes use. Mutation dispatch requires verified write/readback under the registry
lock. Invalid/missing known evidence, capacity or ambiguous storage failure blocks
admission. Stored phases/outcomes are hints, not proof: reload recovery obtains fresh
owner-attested backend receipts and validates original command-specific merchandise
and per-merchandise quantities, not merely aggregate totals. Ambiguous catalogue
canonicalization fails closed; receipt revisions never replace the latest snapshot revision.

### Merge, cleanup and crash windows

Acquire source lease -> reread fences/storage -> reconcile and durably flush guest
intent -> persist original ticket -> dispatch existing atomic merge endpoint ->
validate fresh receipt -> persist cleanup journal -> verify current guest envelope ->
clear only unchanged Cart intent -> verify cleanup -> refresh account -> retire ticket.
Guest Wishlist/Save for Later are never migrated and current entries are preserved.
Current guest merchandise/quantities must independently match the freshly confirmed
command as well as the recorded fingerprint; tampered hashes alone cannot authorize cleanup.
Any Cart divergence preserves the entire current Cart; no quantity subtraction or
restoration of stale suspended storage is attempted.

| Interruption | Safe recovery |
| --- | --- |
| Before ticket durability | No mutation dispatch; preserve guest intent |
| Prepared ticket, before dispatch | GET only; 404 is not proof of failure and may fence indefinitely |
| Backend commit, before receipt journal | Keep original ticket and guest Cart; obtain fresh receipt |
| Receipt confirmed, before cleanup journal/write | Preserve guest Cart; freshly validate receipt and prepare journal |
| Cleanup write, before confirmation | Match after fingerprint plus empty Cart to avoid repeating cleanup; mismatches block reconciliation |
| Cleanup confirmed, refresh/retirement failed | Keep committed evidence/fence; recover through GET and refresh |
| Logout/customer switch at any window | Retire private state, never transfer the ticket to another customer |

### Browser coordination and cutover limits

[Coordination Service](scripts/services/commerce-coordination-service.js) uses native
Web Locks only: exclusive source writer leases and short registry locks, in source ->
registry order, with explicit busy/unavailable outcomes. All current guest writers
participate through App State: commands/no-ops, hydration, retry, price acknowledgement,
catalogue price reconciliation and purchased-Cart cleanup. Released/disposed ownership
cannot write stale guest intent; reacquisition rereads current storage and fences.

One cooperating guest document per source is writable; competing tabs are read-only/
busy until ownership is released and reconciliation is explicitly requested or a fresh
lifecycle activation occurs. Locks do not coordinate different origins, old clients,
extensions or nonparticipating writers. Storage loss/tampering and mixed-version rollout
therefore prevent unconditional exactly-once cleanup or confidential browser storage.
There is no simulated localStorage-lock fallback or dependency addition.

Gate 10C activation remains blocked by consumer migration, approved payment cutover,
coordinated deployment of every guest writer, Web Locks availability, and UX for busy,
unresolved/rejected tickets, storage failure and reconciliation-required Cart divergence.
Legacy payment admission and purchased-Cart cleanup still reject account/blocked modes.

Public additions:

- Lifecycle: `start`, `reconcile`, `dispose`.
- Controller: `connectGuestWriter`, `acquireGuestWriter`, `hasGuestCart`,
  `mergeGuestCart`, `recoverPendingOperation`; existing operation APIs remain.
- Recovery: `read`, `fenced`, `owns`, `prepare`, `update`, `retire`.
- Coordination: `acquireGuest`, `updateRegistry`; lease `isCurrent`, `release`.
- Validation: `validateRecoveryTicket`, `decodeRecoveryRegistry`, `fingerprintGuest`,
  `validateCommandReceipt`.
- App State: `installCommerceWriter`, `blockCommerce`, `setCommerceRecoveryStatus`,
  `hasGuestCart`, `prepareGuestMerge`, `readGuestCommerce`, `writeGuestCommerce`.

### Gate verification

Final frontend regression run: 1,598 passed, zero failed and six existing skips.
Disposable backend suites: 109 passed, zero failed. Three actual same-origin browser
checks passed for native writer exclusion, registry exclusion and lease reacquisition.
Both strict profiles and the combined compiler-integrity/contract runner passed with
zero diagnostics; protected strict enrollment is 110/145 (75.9%). Scoped implementation
and commerce-test lint passed. The supplemental legacy App State/payment-billing
fixture lint retains 26 pre-existing errors; no rules or assertions were weakened.
Whitespace checks passed. These checks do not authorize production activation or
verify a mixed-version deployment.

## Gate 10B.2: Detached Commerce Controller and App State

[Commerce Controller](scripts/controllers/commerce-controller.js) coordinates the
stateless Commerce Service and [internal App State commands](scripts/state/internal/commerce-commands.js).
It is DOM-independent and is **not wired into storefront authentication or blocks**.
App State remains the single active snapshot: top-level `cart`, `wishlistIds` and
`savedForLater` are compatibility projections; `commerce` adds mode/readiness,
owner/epoch/generation/source, validated backend revision, Wishlist entry metadata,
staleness and the current operation. It does not retain a second backend snapshot.

Create with `createCommerceController()`. Explicit `activateAccount(source)` loads a
verified account; `activateGuest(source)` requires verified anonymity; `retire`,
`suspend` and `dispose` invalidate requests and clear private active data immediately.
Auth State is observed only to retire a previously activated scope, never to activate
one or silently fall back to guests. `refresh` coalesces compatible reads.
Cart/Wishlist/save/restore/remove methods take caller-owned operation IDs and dispatch
against the latest authoritative revision. `recoverOperation(id, {kind})` is GET-only
and must match the current uncertain operation's original owner/source/identity/kind.

One mutation slot is installed before notification; there is no queue, replay,
rebasing, replacement ID or polling. Account updates are server-confirmed. A committed
receipt remains committed if refresh fails; its historical revision never advances
the active revision. Snapshot refresh or lookup 404 alone cannot resolve uncertainty.
Decreasing revisions and inconsistent content at equal revisions are rejected.
Existing subscriptions and `CART_CHANGED` are reused after atomic commits; pending
metadata alone produces no Cart event. Events contain only existing non-private facts.

Guest intent and persistence diagnostics are suspended privately inside the internal
command boundary. Account data never enters guest persistence or legacy guest writes.
Explicit anonymous restoration reconciles readable current guest storage, preserving
unsaved divergent intent or failing closed with `GUEST_RECONCILIATION_REQUIRED`.
Gate 10B.3 adds opt-in reconciliation and merging; the guest persistence schema remains v3.

[Commerce selectors](scripts/selectors/commerce-selectors.js) expose readiness and
mutation capabilities while preserving unresolved catalogue identities, stable entry
IDs, reservations and safe metadata lookup for opaque Wishlist IDs. Unreserved intent
is not verified inventory. Account and blocked modes cannot enter legacy checkout,
payment admission or browser purchased-Cart cleanup, including direct command calls.
Guest behavior and unrelated discovery/comparison/checkout state are preserved.

Gate 10B.3 adds persistent recovery and detached authentication lifecycle integration.
Block migration and account-payment cutover still require separate approval before
production account-commerce activation.

## Gate 10B.1: Customer Commerce Service foundation

`scripts/services/commerce-service.js` is a stateless customer-commerce API adapter.
It reuses the Customer HTTP Service; `scripts/services/commerce-validation.js`
validates exact, bounded contracts and returns detached, deeply frozen data.
Customer types extend `scripts/models/commerce.d.ts` without replacing browser
Cart, Wishlist or persistence contracts. Limits live in `scripts/config/commerce.js`.

Create the service with `createCommerceService()`. Every operation takes an explicit
`local` or `dummyjson` source, expected `customerId`, live `canDispatch` guard and
optional `signal`/`onDispatch`. Ordinary mutations additionally require a caller-owned
`operationId` and scope `revision`; guest merges require the operation ID and must
omit revision. The transport sends credentialed requests, fresh CSRF, Idempotency-Key
and ordinary-mutation If-Match. Commerce limits and headers do not enter CSRF requests.

Public methods are `readSnapshot`, `addCartEntry`, `updateCartEntry`,
`removeCartEntry`, `addWishlistEntry`, `removeWishlistEntry`, `saveCartEntry`,
`restoreSavedEntry`, `removeSavedEntry`, `mergeGuestCart`, `getOperation` and `dispose`.
Updates set absolute quantities; saved entries are quantity-free and restore one unit.
Wishlist is product-level and retains `addedAt`.

Mutation results discriminate committed and durable rejected receipts. Generic
failures throw sanitized `CommerceServiceError` with status, uncertainty, Retry-After
and retry classification. No automatic mutation retry or operation-ID replacement
occurs. Ledger hard-cap errors may require operator intervention, not merely waiting.
Private outcomes require owner attestation and exact source/revision ETags.

Operation lookup returns HTTP 200 containing the original `{status, revision, body}`
receipt, including original 204/null or 409 outcomes. Historical receipt revisions
are not current Cart revisions, and absent historical `reservedQuantity` stays absent.
Lookup 404 does not establish that an uncertain mutation failed.
Snapshot reservations are mandatory; quantity minus reserved quantity is unreserved
Cart intent, not verified inventory. STOCK_UNVERIFIED never establishes Checkout eligibility.

Gate 10B.1 alone does not adopt account commerce into App State, publish events, change
authentication orchestration, persist recovery tickets, clear guest Cart or integrate
Cart payment endpoints. Existing Auth/Account/Payment defaults remain unchanged.
Only currently configured local origins are enabled. UI adoption and payment transition
are deferred to later approved gates.

Focused verification:
`node --test test/commerce-service.test.mjs test/commerce-service-producers.test.mjs`.
Producer tests use temporary databases and ephemeral HTTP ports, never the running backend.

## Current architecture

This is a vanilla Adobe Edge Delivery Services storefront with reusable blocks under `blocks/`, shared runtime code under `scripts/`, catalogue data under `data/`, and browser/native fixtures under `test/`. The application supports Local JSON and DummyJSON sources, exact source-matched routes, and shared immutable App State.

## Gate 9C: Account Navigation and User Profile

Profile is the only enabled account destination. The existing Header remains unchanged.
The reusable account section preserves authored order and supports future independent
right-column blocks. Account/Auth Controllers, the generic form engine and existing
revision-only Event Bus contracts remain authoritative; no new events or identity
store are introduced. Profile reads are demanded by the Profile block, not every page.

Authoring instructions:
[central navigation sheet and block](blocks/account-navigation/README.md),
[Profile block, section arrangement and page metadata](blocks/user-profile/README.md).
No DA.live content, backend/database changes, hosted deployment or Gate 9D work is included.

The DA.live layout correction supports section classes already produced from authored
Section Metadata, as well as raw metadata fixtures. Both paths create the same reusable
sidebar/content columns, preserve authored order and place future independent blocks
in the right column. The browser fixture now uses actual class-based delivery.
Profile editing instructions appear only during editing through existing runtime help;
valid read-only inputs have token-derived neutral borders. Header and authentication
behavior are unchanged. Authenticated localhost verification remains manual.
Correction validation passed 46 focused tests, both relevant strict profiles,
scoped JS/CSS lint and nine-file whitespace checks. Processing the actual authored
localhost response creates one sidebar/content layout, preserving block identity,
order and lifecycle status. No additional full regression batch was run.

### Gate 9C file inventory

Frontend root: `C:\Users\mahala\EDS-block\EDS-block-product`.
All entries below are relative to that full root.

Created:

- `blocks\account-navigation\account-navigation.js`
- `blocks\account-navigation\account-navigation.css`
- `blocks\account-navigation\README.md`
- `blocks\user-profile\user-profile.js`
- `blocks\user-profile\user-profile.css`
- `blocks\user-profile\README.md`
- `scripts\config\account-navigation.js`
- `scripts\config\profile-forms.js`
- `scripts\forms\profile.js`
- `scripts\utils\account-layout.js`
- `icons\edit.svg`
- `icons\logout.svg`
- `test\account-ui-fixtures.mjs`
- `test\account-layout.test.mjs`
- `test\account-navigation.test.mjs`
- `test\profile-forms.test.mjs`
- `test\user-profile.test.mjs`
- `test\account-ui-contracts.ts`
- `test\account-ui.html`
- `test\account-ui-browser.js`

Modified:

- `scripts\models\forms.d.ts`
- `scripts\forms\schema.js`
- `scripts\forms\runtime.js`
- `scripts\forms\renderer.js`
- `scripts\config\access-policy.js`
- `scripts\scripts.js`
- `styles\styles.css`
- `tsconfig.product-discovery.json`
- `test\account-fixtures.mjs`
- `test\forms.test.mjs`
- `test\access-policy.test.mjs`
- `test\protected-navigation.test.mjs`
- `test\protected-navigation.browser.test.mjs`
- `scripts\forms\README.md`
- `README.md`

### Validation and limitations

Focused account/layout/profile tests preceded strict checks and scoped lint; the
final focused run passed all 20 tests. One 30-file non-browser regression batch
passed 296 tests; subsequent direct read-only-engine coverage brings the combined
unique non-browser result to 297 passes. The isolated real-Chrome
Header/protected-navigation/payment/confirmation regression passed, including direct
guest Profile access, Login return and logout with invalid catalogue metadata.
Its first attempt timed out at a Chrome protocol operation in the existing historical
Confirmation scenario while other checks were running; one isolated retry passed.

Real EDS/Header/Profile fixture checks covered keyboard editing/validation/cancellation,
canonical name synchronization, optional clearing, rejected and uncertain saves,
explicit review without replay, committed refresh failure and private pagehide retirement.
CDP device metrics verified exact CSS widths of 375, 768 and 1440px with no horizontal
overflow, stacked/sidebar layouts and one/two-column fields. The integrated browser's
host zoom required CDP metrics rather than treating physical viewport size as CSS width.

All existing strict profiles report zero diagnostics; scoped JS/CSS lint and
35-file whitespace/final-newline checks pass.
The shared Linkedom UI fixture is the only extra helper beyond the approved module
inventory and adds no dependency. Native date appearance and departure dialogs are
browser-controlled. Actual localhost delivery has been inspected; synthetic fixture
checks do not verify authenticated DA.live rendering or production authentication hosting.

## Gate 9B: shared frontend account foundation

This is memory-only infrastructure, not Account UI. No account data is fetched during
application bootstrap. Gate 9C subsequently enables Profile through its approved UI.
Backend, databases, deployment and Checkout integration are unchanged.

### Public responsibilities and lifecycle

- [Account Service](scripts/services/account-service.js): `createAccountService` provides
  `profile`, `updateProfile`, `addresses`, `createAddress`, `updateAddress`,
  `deleteAddress`, `setDefault` and `dispose`. It reuses Customer HTTP transport,
  credentialed requests, single-use CSRF, cancellation, timeouts, sanitized failures
  and verified owner attestation, including DELETE 204. PATCH/PUT are typed additions;
  only Account uses a 64 KiB response budget. Auth and Payment budgets are unchanged.
  `validateProfilePatch` and `validateAddressPatch` validate/normalize inputs;
  `freezeAccountData` freezes already-validated detached results.
- [Account State](scripts/state/account-state.js): `createAccountState` and `accountState`
  provide immutable snapshots and immediate, isolated subscriptions with unsubscribe.
  State contains `revision`, `owner` (`customerId,authEpoch,generation`), independent
  `profile`/`addresses` resources (`data,status,stale,failure`), per-domain `pending`
  flags and mutation receipts. Profile data holds **only** `mobile,dateOfBirth`.
  Owner retirement immediately clears all private resources and progress.
- [Account Controller](scripts/controllers/account-controller.js):
  `createAccountController` supports injection; `getAccountController` lazily connects
  the existing auth lifecycle. `connectAccountLifecycle` owns pagehide/pageshow
  suspension/resumption and returns listener/controller cleanup. Use controller
  `subscribe`/`getSnapshot` rather than implementing a second synchronization layer.
  `profileView` joins canonical Auth identity with current profile extensions and
  reacts to both stores, including name-only changes. `addressesView` is null unless
  the complete list is current and authoritative; retained stale `addresses.data`
  is not a current address list.
- Reads are demanded explicitly and coalesced per domain. Authentication epochs,
  activation/resource generations and AbortSignals retire old-owner/stale responses.
  Same-domain mutations exclude each other; independent domains can proceed.
  Waiting reads settle on rejection, refresh failure, retirement and disposal; internal
  authoritative refresh never waits on its own mutation.
- Profile mutations restore canonical identity through the existing Auth Controller,
  then retrieve Profile. Address mutations retrieve the complete authoritative list.
  Receipts separate `outcome` (`committed,rejected,uncertain`) from `refresh`
  (`not-needed,pending,succeeded,failed,retired`). A failed refresh does not undo confirmed
  success. Uncertain writes reconcile through GETs only and are **never replayed**;
  matching address content cannot prove successful creation. Identity retirement
  requires a new explicitly demanded read after authentication restoration.
- Account requests do not supply customer ownership authority to the backend.
  401/owner mismatch uses existing auth reconciliation; unavailable transport alone
  does not assert logout. No account data enters browser storage, URLs, analytics or
  persistent caches. Consumers must discard private projections on retirement.

### Contracts, validation and events

The [Account contracts](scripts/models/account.d.ts) match Gate 9A:
`GET/PATCH /v1/customer/profile`, `GET/POST /v1/customer/addresses`,
`PATCH/DELETE /v1/customer/addresses/:addressId`, and
`PUT /v1/customer/addresses/:addressId/default`. Responses are `{profile}`, `{addresses}`
or `{address}`; creation returns 201, deletion 204, other successes 200.
Profile contains `customerId,fullName,email,createdAt,mobile,dateOfBirth`;
saved addresses contain `addressId,label,deliveryAddress,isDefault,createdAt,updatedAt`.
Email is read-only. Nullable mobile/DOB explicitly clear existing values. Address PATCH
accepts a label and/or a **complete** replacement deliveryAddress.

[Account configuration](scripts/config/account.js) centralizes 20-address/40-code-point
label limits, DOB lower bound 1900-01-01, request bounds and Account response budget.
[Shared policies](scripts/config/customer-details.js) and
[pure validation](scripts/forms/customer-details-validation.js) expose exact-object,
name/email, ID/timestamp, mobile/DOB, delivery address, label and saved-list guards.
IN/US national-contact and postal rules are shared without changing existing
registration, Checkout or Payment limits. Backend geography checks remain structural:
state/city membership is not authoritatively verified.

Future Checkout mapping remains `addressLine1 -> line1`, `addressLine2 -> line2`,
`postalCode -> postalCode`, `country -> countryCode`. The existing `addressLocation`
resolves selected `city`/`state` identifiers to names for `city`/`region`; they are not
interchangeable raw dropdown identifiers. No Checkout UI or persistence integration
is added here.

`account.profile.changed` and `account.addresses.changed` carry **exactly**
`{revision: positiveSafeInteger}`. State publishes only after actual authoritative data
changes, not progress, errors, retirement or unchanged refreshes; retired queued facts
are dropped. Names, emails, mobile, DOB, addresses, customer IDs and raw responses never
enter events. Existing auth events continue to own identity presentation.

### Exact Gate 9B inventory

All paths below are relative to `C:\Users\mahala\EDS-block\EDS-block-product`.

Created:
- [account.d.ts](scripts/models/account.d.ts), [account.js](scripts/config/account.js),
  [customer-details.js](scripts/config/customer-details.js).
- [customer-details-validation.js](scripts/forms/customer-details-validation.js),
  [account-service.js](scripts/services/account-service.js),
  [account-state.js](scripts/state/account-state.js),
  [account-controller.js](scripts/controllers/account-controller.js).
- [account-fixtures.mjs](test/account-fixtures.mjs),
  [account-service.test.mjs](test/account-service.test.mjs),
  [account-state.test.mjs](test/account-state.test.mjs),
  [account-controller.test.mjs](test/account-controller.test.mjs),
  [account-contracts.ts](test/account-contracts.ts).

Modified:
- [customer-http.d.ts](scripts/models/customer-http.d.ts),
  [customer-http.js](scripts/config/customer-http.js),
  [customer-http-service.js](scripts/services/customer-http-service.js).
- [auth-forms.js](scripts/config/auth-forms.js),
  [auth-validation.js](scripts/forms/auth-validation.js),
  [contact.js](scripts/checkout/contact.js), [address.js](scripts/checkout/address.js),
  [payment-service.js](scripts/services/payment-service.js).
- [application-events.js](scripts/events/application-events.js),
  [application-events.types.d.ts](scripts/events/application-events.types.d.ts),
  [application-events.test.mjs](test/application-events.test.mjs),
  [event-bus-contracts.ts](test/event-bus-contracts.ts).
- [app-state.test.mjs](test/app-state.test.mjs),
  [product-selectors.test.mjs](test/product-selectors.test.mjs): existing VM dependency
  allowlists include the extracted validation modules; no changed test expectations.
- [tsconfig.product-discovery.json](tsconfig.product-discovery.json), this README.

### Gate 9B validation and limitations

| Check | Result |
| --- | --- |
| Focused Account Service/State/Controller and event tests | 40 passed, zero failed |
| Existing strict profiles and compiler-integrity harness | Zero diagnostics |
| Scoped runtime ESLint | Zero errors; five sanitized console-diagnostic warnings |
| Whitespace, including new files and final newlines | Passed for all 28 touched files |
| Combined unique non-browser frontend regression | 1,375 passed, zero failed, six existing skips (1,381 tests) |

One regression batch covered 69 non-browser test files. Its initial 224 failures were
confined to two existing VM fixtures missing the newly extracted module dependencies.
After fixing those allowlists, only those two files were rerun: 224 passed, six existing
skips. The combined result above counts each test once, not both executions.

No browser tests, backend changes, database preparation, user-process restarts,
deployment or DA.live changes were performed. UI/authoring, Checkout selection and
hosted enablement remain future approval gates. Backend remains authoritative for
validation and ownership. Lost/uncertain creations cannot be reliably identified from
address content; explicit authoritative reads never imply permission to replay them.

## Phase 8G.3: customer payment integration

Local development now uses the unified customer backend on **3003** for authentication
and payments. Hosted customer payments remain disabled. There is **no anonymous payment
fallback**. Earlier phase sections below are historical baselines; their 3002 payment
startup, anonymous recovery and public Confirmation exceptions are superseded here.
Use synthetic customer information only. No dependencies, deployment, DA.live content
or existing user databases are changed by this gate.

### Responsibilities and reused functionality

- [Customer HTTP Service](scripts/services/customer-http-service.js) owns validated
  backend/path selection, credentialed fetch, fresh single-use CSRF, abort/timeouts,
  bounded JSON, sanitized transport errors/Retry-After and final dispatch/response guards.
  [Configuration](scripts/config/customer-http.js) and
  [contracts](scripts/models/customer-http.d.ts) are shared by Auth and Payment.
  There are no retries or additional customer stores.
- [Auth Service](scripts/services/auth-service.js) retains authentication-specific
  validation and errors. [Auth State](scripts/state/auth-state.js) supplies ephemeral
  customer access guards. Identity epochs change on identity loss, customer switching
  and session rotation, not same-session idle refresh.
- [Payment Service](scripts/services/payment-service.js) owns the fixed request DTO,
  bounded/versioned immutable historical response validation and payment errors.
  [Fulfilment mapping](scripts/checkout/fulfillment.js) selects only validated recipient
  name, email/mobile and delivery address. Billing, arbitrary authored values, card/CVV,
  UPI credentials and frontend customer ownership fields never enter the request.
- [Order Context](scripts/controllers/order-context.js), existing fresh pricing/stock/
  coupon/billing checks and [Payment Workflow](scripts/checkout/payment-workflow.js)
  retain preparation, explicit submission and GET-only recovery responsibilities.
  App State's existing payment commands own guarded publication; views do not authorize.
- Payment 401/verified response-owner mismatch requests the existing Auth Controller
  reconciliation through `auth.reconciliation.requested` with only `{reason:"payment"}`.
  Network failures/timeouts do not themselves log out the customer. Stale identity/
  activation results cannot disclose an order, navigate or clean the current cart.

### Actual customer API integration

All requests use `credentials: include`, exact local Origins and `X-EDS-Customer: 1`.
POST additionally acquires `/v1/customer/auth/csrf` and sends its single-use
`X-EDS-CSRF`, JSON and the original UUID-v4 `Idempotency-Key`.

| Endpoint | Contract |
| --- | --- |
| `POST /v1/customer/orders` | `source,items,shippingMethodId,couponCode,expectedMoney,payment,fulfillment`; no client ownership authority |
| `GET /v1/customer/submissions/{submissionId}` | Owned submission result, never provider invocation |
| `GET /v1/customer/submissions?source=local\|dummyjson` | `{submission: processingOrUnknownResult\|null}` for the verified owner/source |
| `GET /v1/customer/orders/{orderId}` | Validated version-1 historical snapshot |
| `GET /v1/customer/upi/qr` | Bounded non-payable simulated PNG data URL |

Submission results are `{submissionId,status,orderId,updatedAt}`; successful results
also contain `order`. See [typed customer contracts](scripts/models/customer-payment.d.ts)
and the [backend contracts](../EDS-payment-backend/README.md#customer-api-contracts).
Missing/foreign/legacy records share generic 404; invalid sessions return 401.

Two backend corrections were explicitly approved for this integration:

1. Owner/source unresolved-submission discovery after browser-reference loss. It accepts
   exactly one unencoded `source` query and never invokes/reconciles a provider.
2. Backend-verified `X-EDS-Customer-Id` on authenticated CSRF and successful customer
   payment responses, exposed through the existing restricted CORS policy. The client
   compares it before POST dispatch/private response consumption to detect cross-tab
   cookie switching. It is not a credential or client-supplied authorization authority.

### Recovery, Confirmation and cart provenance

[Recovery Service](scripts/services/payment-recovery-service.js) stores source/owner-
scoped session references at `product-discovery.payment-submission.v2.{source}.{customerId}`.
The exact envelope is `{version:2,customerId,source,submissionId,purchasedLines}`.
Original lines contain only product/variant IDs and purchased quantities; discovered
references have `purchasedLines:null`. Old raw-UUID references are preserved separately,
never adopted by a customer. Logout/expiry/switching hides another scope but does not
delete its unresolved evidence.

Original provenance must be durably saved immediately before dispatch. Failed storage
blocks POST. Explicitly confirmed pre-admission rejections may retire only the rejected
new marker, without retrying in the same action. `PAYMENT_UNRESOLVED` uses GET discovery
of the original lock. Unknown/processing, 404, cancellation and network loss never
justify replacement or automatic replay. The backend's customer/source lock also
protects against a new submission ID when the browser has lost its reference.

[Protected Navigation](scripts/controllers/protected-navigation.js) now protects
Confirmation as well as Checkout/Payment before Eager initialization. No anonymous
recovery/Confirmation exception remains. [Confirmation](blocks/order-confirmation/order-confirmation.js)
hides all order information during identity loss/unavailable verification and renders
only the authorized historical product/variant/quantity, canonical/displayed totals,
payment status, recipient and delivery snapshot. It never reprices historical orders.
COD is accepted with payment due on delivery, not represented as paid.

`clearPurchasedCartOnce` and the existing journal subtract only original purchased
quantities, preserving unrelated products, variants and excess quantities. Cleanup
requires an authorized order, matching original submission/source/lines and current
verified identity/activation. Historical/direct/new-tab Confirmation without original
provenance cannot change the cart and displays **cart cleanup pending**.

Limitations: the accepted unresolved owner/source lock can block indefinitely. Discovery
does not find completed payments after total local-reference loss; `null` is not proof
of failure. There is no provider reconciliation API or automatic resubmission. Browser
cart journals do not provide cross-tab transactional guarantees. Production retention/
deletion, hosted customer integration and deployment remain separate approval gates.

### Exact Phase 8G.3 file inventory

Created:
- [customer-http.d.ts](scripts/models/customer-http.d.ts), [customer-payment.d.ts](scripts/models/customer-payment.d.ts).
- [customer-http.js](scripts/config/customer-http.js), [customer-http-service.js](scripts/services/customer-http-service.js).
- [fulfillment.js](scripts/checkout/fulfillment.js), [customer-payment-fixtures.mjs](test/customer-payment-fixtures.mjs).

Modified implementation/contracts:
- [auth.js](scripts/config/auth.js), [payment.js](scripts/config/payment.js), [access-policy.js](scripts/config/access-policy.js).
- [auth.d.ts](scripts/models/auth.d.ts), [payment.d.ts](scripts/models/payment.d.ts), [navigation.d.ts](scripts/models/navigation.d.ts).
- [auth-service.js](scripts/services/auth-service.js), [payment-service.js](scripts/services/payment-service.js), [payment-recovery-service.js](scripts/services/payment-recovery-service.js).
- [payment-workflow.js](scripts/checkout/payment-workflow.js), [auth-state.js](scripts/state/auth-state.js), [app-state.js](scripts/state/app-state.js), [payment-commands.js](scripts/state/internal/payment-commands.js).
- [application-events.js](scripts/events/application-events.js), [application-events.types.d.ts](scripts/events/application-events.types.d.ts).
- [auth-controller.js](scripts/controllers/auth-controller.js), [protected-navigation.js](scripts/controllers/protected-navigation.js), [order-context.js](scripts/controllers/order-context.js).
- [payment-constants.js](scripts/constants/payment-constants.js), [auth-navigation.js](scripts/utils/auth-navigation.js), [scripts.js](scripts/scripts.js).
- [access-status.js](components/access-status/access-status.js), [access-status.types.d.ts](components/access-status/access-status.types.d.ts).
- [order-confirmation.js](blocks/order-confirmation/order-confirmation.js), [payment.js](blocks/payment/payment.js), [tsconfig.product-discovery.json](tsconfig.product-discovery.json).

Modified tests:
- [product-contracts.ts](test/product-contracts.ts), [app-state.test.mjs](test/app-state.test.mjs), [payment-commands.test.mjs](test/payment-commands.test.mjs).
- [payment-service.test.mjs](test/payment-service.test.mjs), [payment-recovery-service.test.mjs](test/payment-recovery-service.test.mjs), [payment-workflow.test.mjs](test/payment-workflow.test.mjs).
- [payment-ui.test.mjs](test/payment-ui.test.mjs), [payment-billing.test.mjs](test/payment-billing.test.mjs), [order-context.test.mjs](test/order-context.test.mjs), [order-confirmation.test.mjs](test/order-confirmation.test.mjs).
- [access-policy.test.mjs](test/access-policy.test.mjs), [protected-navigation.test.mjs](test/protected-navigation.test.mjs), [protected-navigation.browser.test.mjs](test/protected-navigation.browser.test.mjs).
- [auth-state.test.mjs](test/auth-state.test.mjs), [auth-controller.test.mjs](test/auth-controller.test.mjs), [product-selectors.test.mjs](test/product-selectors.test.mjs).

Updated documentation: this README, [checkout README](scripts/checkout/README.md),
[Payment README](blocks/payment/README.md), [development skill](.github/skills/product-discovery-development/SKILL.md)
and [backend README/inventory/startup commands](../EDS-payment-backend/README.md#phase-8g3-coordinated-local-cutover).
No backend schema/migration, Docker revision or dependency manifest changes occur in 8G.3.

### Validation and coordinated manual cutover

Final Phase 8G.3 checks:

| Check | Result |
| --- | --- |
| Complete frontend regression | 1,341 passed, zero failed, six existing skips (1,347 tests) |
| Complete backend regression | 296 passed, zero failed/skipped |
| All existing frontend strict profiles | Zero diagnostics |
| Both backend strict profiles | Passed |
| Scoped frontend ESLint (23 touched runtime modules) | Zero errors/warnings |
| Backend touched-module syntax and both repository whitespace checks | Passed |

Run all `test/*.test.mjs` with Node's existing VM-modules runner and concurrency 1,
`npm.cmd run typecheck`, scoped ESLint and `git diff --check`. Backend validation
includes every test file and both strict profiles. Native Chrome uses isolated profiles,
synthetic owner/API fixtures and synthetic geography/flag responses, for Local/DummyJSON,
desktop/mobile, logout, restoration, historical rendering and direct/new-tab Confirmation.
The fixture waits for loaded EDS sections and actual cart hydration, not merely early
Contact/block-ready signals. External HTTPS assets/rates are synthetic, unexpected
external requests are blocked and telemetry is explicitly disabled. New-tab verification
uses an independent background target so closing it cannot race primary-tab foreground
restoration with deliberate navigation.

The Chrome teardown exit race was reproduced: graceful exit during PowerShell startup
made a PID-only force-stop fail, aborting later server/socket cleanup and stalling the
runner. Cleanup now checks the unique owned profile before force-stop, confirms original
process exit and always releases socket/server/profile in `finally`. Only the owned
stalled runner and its positively identified synthetic profile were removed.
Existing strict frontend enrollment is **83/118 (70.3%)**, not full runtime coverage;
35 legacy modules including Order Context and Payment/Confirmation DOM remain unenrolled.

Follow the [exact PowerShell preparation/startup/private MockAPI/inbox commands](../EDS-payment-backend/README.md#phase-8g3-coordinated-local-cutover).
Coordinate replacement of your own old 3003 auth process manually; implementation does
not stop it. Existing anonymous databases/3002 runtime remain isolated and untouched,
and the frontend never falls back to them. Existing DA.live authoring is not changed;
fixture results do not establish readiness of unpublished/missing source-specific pages.
Phase 8G.4 is not started.

## Phase 8F: Header authentication and protected navigation

> Historical accepted baseline. Phase 8G.3 above supersedes anonymous payment access,
> recovery/Confirmation exceptions and split 3002/3003 frontend startup.

This phase is local frontend protection, **not customer-authorized payment**.
Payment/order APIs still lack customer ownership. Phase 8G is a mandatory separate
gate before authenticated checkout can be described as secure or order history enabled.
No backend policy, deployment, DA.live content, vendored EDS or reset bootstrap changed.

### Responsibilities and reusable contracts

- [Access policy](scripts/config/access-policy.js): `resolveAccessPolicy(url, metadata)`
  returns public/protected/invalid; `isProtectedDestination(path)` shares the source
  definitions with existing safe auth navigation. `accountNavigation` owns labels and
  future destinations; unavailable entries are hidden. Enable an implemented entry
  there without changing Header rendering.
- Login and Register hide forms until initial session resolution. Already verified
  customers entering those routes replace-navigate home; anonymous form submissions
  retain their validated `returnTo` journey. Recovery routes do not use this redirect.
- [Protected navigation](scripts/controllers/protected-navigation.js): one controller
  per document, backed by existing Auth State/Controller, not another session store.
  `initialize`, `verify`, `canAccess`, `subscribe`, `navigate`, `login`, `getEpoch`,
  `leaveCheckout` and `dispose` coordinate verification, ownership and lifecycle.
  The injectable checkout port has `prepare(customerId)`, `suspend()` and `clear()`.
  Identity/lifecycle epochs reject stale activations and final payment dispatches.
- [Access status](components/access-status/access-status.js): reusable view accepting
  `onRetry`, `onSignIn`, `onCheckPayment`; `update(decision)` and
  `recovery(message, confirmationUrl)` render feedback without owning authentication.
- [Page bootstrap](scripts/scripts.js) hides/inerts protected main content before
  Eager decoration, initializes Header once, and admits subsequent sections only
  while access remains verified. Public browsing does not await session restoration.
  Same-customer foreground checks preserve mounted forms; retired identity/BFCache
  activations reload before reinitializing content.
- Header reads the current Auth snapshot and independently subscribes to
  `auth.state.changed` and `auth.operation.changed`. Existing dropdown, Escape,
  responsive menu, authored navigation, search, wishlist and cart behavior remain.
  Unknown shows neutral Account, anonymous Sign In, authenticated My Account/name/
  Sign Out, and unavailable Account unavailable with a session retry. A fallback
  account slot remains when `/nav` has no authored Sign In. Sign Out uses Auth Controller.
  Authenticated My Account uses the existing outlined user SVG and a small chevron,
  with the same icon tokens/color as Search/Cart and the accessible name "My Account".
  Anonymous Sign In retains its purple button. Public-page logout updates the Header
  in place; protected Checkout retains its source-Cart logout navigation.
- Checkout's existing facade adds `initializeCheckoutDraft(customerId)`,
  `suspendCheckoutDraft()` and `clearCustomerCheckoutData()`. Auth State remains
  separate from App State. Guest cart/wishlist/saved entries, preferences, payment
  references and completed-cart journals are not cleared by customer cleanup.
- Payment Workflow's `checkPendingPayment({isCurrent})` only looks up an existing
  recovery ticket and uses existing reconciliation/idempotency safeguards. It never
  creates an identifier or POSTs. Order Context rechecks access/epoch after preparation
  and passes a live `canSubmit` guard to the actual payment dispatch.

### Routes, lifecycle and privacy

| Routes | Policy |
| --- | --- |
| Browse, search, filters, compare, wishlist, temporary cart, authentication | Public |
| `/checkout`, `/local/checkout` | Verified customer and matching source required |
| `/payment`, `/local/payment` | Verified customer for forms/new payment; limited legacy read-only recovery otherwise |
| `/order-confirmation?orderId=...`, Local equivalent | Public legacy financial confirmation; verified matching owned draft for recipient details |
| Future configured/enabled `/account/*` destinations | Protected; all currently unavailable and hidden |
| Conflicting/missing/invalid commerce metadata | Configuration error; never substitute DummyJSON |

Cart-to-Checkout keeps existing catalogue/price validation then verifies authentication.
Confirmed guests go to Login with validated source-aware `returnTo`; unavailable sessions
do not navigate. Direct entry/refresh/new tabs use the same pre-Eager gate. Successful
login retains safe `returnTo`/authored success redirect and the centralized `/` default.
Confirmed logout on Checkout returns to source Cart; expiry requires fresh verification.
Visibility and persisted `pageshow` force protected verification. Immediate background-tab
invalidation is not implemented: another tab's logout is discovered on foreground/restore
or subsequent verification. Authentication never automatically replays a payment.

Drafts use `product-discovery.checkout-draft.v4.<source>` with exact envelope
`{version:4,ownerCustomerId,source,checkoutId,createdAt,expiresAt,contact,deliveryAddress,billingAddress,billingSameAsDelivery}`.
Read only for a verified matching customer UUID. Legacy v1/v2/v3 and mismatched drafts
are discarded, never assigned to the next customer. Sensitive writes/getters are suspended
while authentication is uncertain. Confirmed logout/identity changes clear both source
namespaces; storage/ownership failure blocks protected access. No credentials, tokens or
auth snapshots enter storage, checkout drafts, analytics, logs or event payloads.

### Exact Phase 8F files

Created:
[access-policy.js](scripts/config/access-policy.js),
[protected-navigation.js](scripts/controllers/protected-navigation.js),
[navigation.d.ts](scripts/models/navigation.d.ts),
[access-status.js](components/access-status/access-status.js),
[access-status.css](components/access-status/access-status.css),
[access-status.types.d.ts](components/access-status/access-status.types.d.ts),
[access-policy.test.mjs](test/access-policy.test.mjs),
[protected-navigation.test.mjs](test/protected-navigation.test.mjs),
[protected-navigation.browser.test.mjs](test/protected-navigation.browser.test.mjs).

Modified runtime/contracts:
[scripts.js](scripts/scripts.js), [auth-navigation.js](scripts/utils/auth-navigation.js),
[product-navigation.js](scripts/utils/product-navigation.js),
[header.js](blocks/header/header.js), [header.css](blocks/header/header.css),
[checkout.d.ts](scripts/models/checkout.d.ts),
[checkout-draft-service.js](scripts/services/checkout-draft-service.js),
[checkout-details-commands.js](scripts/state/internal/checkout-details-commands.js),
[app-state.js](scripts/state/app-state.js), [order-context.js](scripts/controllers/order-context.js),
[payment-workflow.js](scripts/checkout/payment-workflow.js),
[payment.js](blocks/payment/payment.js),
[order-confirmation.js](blocks/order-confirmation/order-confirmation.js),
[tsconfig.product-discovery.json](tsconfig.product-discovery.json).

Modified tests/documentation:
[auth-forms.test.mjs](test/auth-forms.test.mjs),
[app-state.test.mjs](test/app-state.test.mjs),
[checkout-draft-service.test.mjs](test/checkout-draft-service.test.mjs),
[checkout-details-commands.test.mjs](test/checkout-details-commands.test.mjs),
[payment-workflow.test.mjs](test/payment-workflow.test.mjs),
[payment-ui.test.mjs](test/payment-ui.test.mjs),
[payment-billing.test.mjs](test/payment-billing.test.mjs),
[order-confirmation.test.mjs](test/order-confirmation.test.mjs),
[checkout-journey.mjs](test/checkout-journey.mjs),
this README, [Checkout README](scripts/checkout/README.md), and the
[commerce development skill](.github/skills/product-discovery-development/SKILL.md).
No backend files were modified.

### Local verification and authoring

Keep existing services; start only missing ones in separate terminals:

```powershell
Set-Location C:\Users\mahala\EDS-block\EDS-block-product
npx -y @adobe/aem-cli up
```

```powershell
Set-Location C:\Users\mahala\EDS-block\EDS-payment-backend
npm.cmd run start:auth-local
```

Payment stays on 3002; authentication stays on 3003. Existing inbox startup/key
instructions below remain unchanged. Do not replace running services or their data.
Frontend modules are served directly: reload Chrome after changes; no build/migration.
If the existing mock payment service is needed and not running, use its existing
`start-mock-backend.bat` launcher in the backend repository with its already configured
private environment; do not create/reset a database or paste credentials into chat.

In normal Chrome, browse/add a guest cart item, proceed to Checkout, sign in, and
verify the original source-aware destination/cart. Inspect My Account/name/Sign Out
and Escape at desktop/mobile sizes. Edit contact details, refresh, then sign out;
cart/preferences remain while customer details disappear. Reenter Checkout as guest,
try unavailable authentication, another customer, back/forward and returning to a tab.
On unauthenticated Payment, only Check saved payment/Sign in are available; checking
an absent/uncertain ticket must never POST or initialize billing/payment forms.

No new block tables are required. `/nav` may retain its existing Sign In link or omit
it (fallback supported). Existing authentication authoring is unchanged. Commerce
pages require exactly one custom `product-source` pair matching their route:
DummyJSON uses `dummyjson`; `/local/*` uses `local`. A standalone `product-source` tag
does not override conflicting custom metadata. At inspection, `/local/checkout` had
conflicting DummyJSON metadata; Local Cart/Payment/Confirmation were missing. Use
isolated fixtures until these pages are correctly authored; this phase publishes nothing.

Regression commands:

```powershell
node --experimental-vm-modules --test --test-concurrency=1 test\*.test.mjs
npm.cmd run typecheck
node --test test\protected-navigation.browser.test.mjs
```

Validated Phase 8F results: complete frontend **1,364 passed, zero failed, six existing
skips**; backend **254 passed, zero failed/skipped**; all three frontend strict profiles
and backend contracts **zero diagnostics**; scoped runtime/new-test ESLint, Header/access
Stylelint and whitespace checks passed. Strict coverage remains scoped (80/115 owned
runtime files); this is not a full-application TypeScript migration.
The complete suite is run serially to avoid concurrent browser/compiler fixture pressure;
the concurrent run was stopped after its browser fixture failed and did not terminate.
Real Chrome separately passed both sources at 1440px/390px, source-aware login return,
pre-Eager gating, current-snapshot Header rendering, Escape, owned refresh, back navigation,
same-customer foreground checks, logout/cart preservation and recovery with zero POSTs.

The browser test uses installed Chrome (or `CHROME_PATH`), an ephemeral synthetic HTTP
fixture and its own temporary profile; no user runtime/account is mutated. It exercises
real EDS initialization and UI for both sources. Set `EDS_AUTH_UI_SCREENSHOT_DIR` to an
existing directory for desktop/mobile PNG evidence. Backend regression remains
`node --experimental-vm-modules --test --test-concurrency=1 test\*.test.mjs` and
`npm.cmd run typecheck:contracts`. Hosted auth, automatic Remember Me renewal and the
existing Docker/frontend revision incompatibility remain separately documented blockers.

## Phase 8E: local Forgot and Reset Password

The existing [Authentication block](blocks/authentication/authentication.js) and
[View](components/authentication-view/authentication-view.js) now support all four
modes. Schemas, labels and presentation are centralized in
[auth-forms](scripts/config/auth-forms.js); authentication-specific validation
continues to reuse the generic engine without persisting form values.

Forgot Password calls the existing controller and acknowledges generically.
Reset Password uses its existing backend token, password policy and single-use
transaction. Neither workflow automatically logs in. A confirmed password update
remains successful when subsequent session reconciliation is unavailable; the UI
reports that distinction and preserves unrelated authenticated customers.

[reset-token-bootstrap](scripts/reset-token-bootstrap.js) is loaded before EDS
initialization by [head.html](head.html). It removes token fragments immediately,
rejects query/duplicate/malformed credentials and transfers the accepted token once
to private block memory. Tokens never enter form values, Auth State, Event Bus,
logs, analytics or application-managed storage. Initial `pageshow` preserves the
newly received token; departure/BFCache restoration retires it. Refresh requires
reopening the original link. Browser-managed history and compromised extensions
remain an accepted synthetic-POC limitation. Vendored `aem.js` is unchanged.

### Authoring (do not publish automatically)

Use an **Authentication** block, with its first row merged across both columns:

| Authentication | |
| --- | --- |
| Mode | forgot-password |
| Heading | Forgot Password? |
| Illustration | Optional authored illustration |

Page path: `/forgot-password`.

| Authentication | |
| --- | --- |
| Mode | reset-password |
| Heading | Reset Password |
| Illustration | Optional authored illustration |

Page path: `/reset-password`. Never author a token or inbox key.

Metadata for each page: Title `Forgot Password | TechStore` or
`Reset Password | TechStore`; Description `Request password reset instructions.`
or `Choose a new account password.`; Robots `noindex, nofollow`; Referrer
`no-referrer`. Login's Forgot link is now enabled. Reset shows "Reset link received",
not "verified"; authoritative validation occurs on submission.

### Local demonstration

Run the frontend with `npx.cmd aem up --port 3000`. Until DA.live pages are authored,
run `node test\auth-ui-server.mjs` in another frontend terminal and use
`http://localhost:4191/register`, `/login`, `/forgot-password`, `/reset-password`.
These fixtures use a static Header, not production Header integration.
Follow the sibling backend's [private inbox instructions](../EDS-payment-backend/AUTH-HTTP.md)
to explicitly enable the synthetic authentication runtime and select the matching
frontend origin (3000 or 4191). Keep existing payment startup on 3002 unchanged.

In normal Chrome, create a synthetic account, request reset, retrieve its message
in the private inbox and open the actual link. Confirm immediate URL cleanup,
password requirements, visibility, confirmation, success and Login with the new
password; the old password must fail. Reopen the original link to confirm single
use. Refresh Reset to confirm recovery instructions, then reopen an unconsumed
message. Check keyboard focus, narrow layouts and unrelated-session preservation.
Never copy credentials into reports or console logs.

Validation commands: `node --experimental-vm-modules --test --test-concurrency=1 test\*.test.mjs`,
`npm.cmd run typecheck`, and scoped ESLint/Stylelint for the changed runtime/tests.
Final frontend regression: **1,339 passed, zero failed, six existing skips**
(1,345 total; 44.00 seconds). All existing strict profiles and scoped JS/CSS lint
passed. Integrated Chromium observed token cleanup before the real vendor EDS RUM
initialization event, preserved the token through initial `pageshow`, and required
reopening after refresh. Same-document token fragments are cleaned and retired;
open the inbox link in a new tab rather than pasting it into an already open Reset
document. Both recovery modes had no overflow at CSS widths 320, 375, 767, 900 and
1,200 pixels; artwork was hidden below 900 pixels.
Normal-browser acceptance, integrated Chromium network diagnostics, hosted
authentication gates and the unrelated Docker/frontend-pin incompatibility remain
open. No hosted inbox, production migration, Header or protected-page integration.

## Key application areas

- `blocks/`: reusable Header, Product Listing, PDP-related blocks, Shopping Cart, Checkout sections, Checkout Progress, Payment, Order Summary and Order Confirmation.
- `scripts/state/app-state.js`: commerce, checkout, wishlist, saved-for-later, payment, draft and persisted collection state.
- `scripts/state/internal/payment-commands.js`: one factory instance composed by App State owns payment commands and private request/generation/projection tracking. Consumers keep importing the public facade; the internal module receives live payment reads, payment-only publication and source resolution, never its own application state or Pub/Sub.
- `scripts/state/internal/checkout-details-commands.js`: one factory instance keeps customer schema ownership, draft restoration, persistence and expiry together. It receives live state, details/draft-only publication and resolving source selection; public commands remain direct App State aliases, with no separate snapshot or Pub/Sub.
- `scripts/state/internal/checkout-preferences-commands.js`: one factory instance owns shipping preferences and the complete coupon lifecycle, using live state, checkout-only publication and non-resolving source selection. App State registers its internal reconciliation callback once through the centralized subscription mechanism; consumers retain the same public facade.
- `scripts/services/`: catalogue, product pricing, currency, checkout draft, payment transport and persisted-commerce services.
- `scripts/selectors/`: cart, order, payment, product and pricing projections.
- `scripts/controllers/order-context.js`: shared route, state, pricing, checkout, payment and confirmation orchestration.
- `scripts/events/`: reusable named Event Bus and validated application contracts. Discovery coordination/filter facts and selected cart, shipping and payment rendering use the shared instance.
- `scripts/checkout/`: checkout entry, validation and mounted billing/contact/address composition.
- `scripts/constants/`: dependency-free payment, product, form and runtime fixed values; configurable behavior stays in `scripts/config/`, authored content in DA.live and simple implementation-specific values local.
- `data/products.json`: Local catalogue presentation and stock data.
- `data/product-enrichment.json`: approved enrichment that is API-first for DummyJSON and additive for missing presentation fields.

Order Context drains reentrant updates to the latest coherent snapshot without recursive
subscriber dispatch. Removed listeners are skipped; new listeners receive the current
snapshot immediately without receiving it twice in the drain. Unchanged projection
inputs are suppressed, and a newer projection retires an overtaken outer snapshot read.
Each subscription owns its cleanup, even when callers use the same callback. Synchronous
failures and returned Promise rejections use guarded, value-free diagnostics without
interrupting other listeners. Order Context retains its existing snapshot notification path.

## Catalogue, pricing and checkout

Local products come from `data/products.json`. DummyJSON uses API-first normalization and approved enrichment. Currency authority is the homepage Product Listing `Currency` row. Canonical totals remain USD; displayed totals are reconciled through the existing Currency and order selectors. The Cart, Checkout, Payment and Order Confirmation journey reuses App State, exact checkout drafts, shipping configuration, coupons and immutable completed-order Money snapshots.

Checkout Progress derives Cart, Checkout, Payment and confirmation completion from validated state, not URL state. Completed circles show an accessible white checkmark and retain existing navigation/connectors. Billing address, independent billing values and delivery address remain part of the checkout draft and expire with the existing 30-minute draft lifetime.

### Product source registration

[Source definitions](scripts/config/product-sources.js) own the immutable source IDs,
navigation homepages and commerce prefixes. `ProductSource` derives from their keys;
`isProductSource` accepts only exact registered strings, never prototype keys or
coerced/padded values. The [resolver](scripts/services/product-service-resolver.js)
keeps a strictly checked adapter factory map and locks its first selection or failure.
Missing metadata still defaults discovery to Local; commerce requires explicit matching
metadata. IDs are persistence namespaces: do not rename them or change existing keys.

A future provider needs a validated adapter implementing the existing normalized
product service, a source definition and a factory registration, plus focused tests.
Existing Local/DummyJSON mapping and enrichment policies remain provider-specific.
Source-matched authored pages and independently trusted backend acquisition/admission
need separate approval. Registration never authorizes backend fetching or payments;
authors cannot supply endpoints. Navigation homepages do not change the currency
authority at `/index.plain.html`.

The shared Coupon Service now imports `scripts/config/product-sources.js` at runtime.
A future backend frontend-revision-pin upgrade must copy that module into the runtime
image dependency closure and validate both existing sources. The current backend pin,
Dockerfile and deployment are unchanged; candidate contract checks alone do not prove
deployed compatibility or support for another source.

## DA.live authoring

Authors compose the existing page shell and blocks through DA.live. Keep one explicit `custom-meta-key=product-source`/`custom-meta-value=local|dummyjson` metadata pair on source-matched commerce pages. Do not add source overrides in queries or content. Hero, Header and Checkout Progress are composed as normal authored sections. No DA.live content is changed by local implementation work.

## MockAPI payments

Mock mode uses immutable profiles in [payment configuration](scripts/config/payment.js).
The [payment service](scripts/services/payment-service.js) resolves the exact
frontend origin for every submission, recovery, order lookup and QR request:

| Frontend origin | Backend origin |
| --- | --- |
| `http://localhost:3000` or `http://localhost:4191` | `http://localhost:3002` |
| `https://main--eds-block-product--manaswini-mahala.aem.page` or `https://main--eds-block-product--manaswini-mahala.aem.live` | `https://skillful-dedication-production-d1764fa4.up.railway.app` |

Other origins, including branch previews, are disabled. There is no wildcard
matching, backend URL override through page content, automatic retry or failover
between local and hosted databases. Explicitly injected test configurations retain
their own exact origin restrictions. Backend URLs are public configuration; MockAPI
keys and other backend credentials must never be added here.

Requests omit credentials and retain `X-EDS-Payment`, JSON content type and the
submission's `Idempotency-Key`. Hosted 429 responses are errors, not successful
orders; submission 503 responses remain uncertain. Recovery errors retain the
existing uncertain state and submission ID instead of starting another submission
or clearing the cart. Only validated successful orders use the existing clear-once
and confirmation behavior. Local orders are not migrated to hosted storage.

The published preview/live CSP currently permits HTTPS fetches without a
`connect-src` or `default-src` restriction. If a restrictive connection policy is
introduced later, explicitly allow the hosted backend; do not broaden script policy.
Health and preflight checks do not prove provider availability or remaining budgets.
The configuration must reach remote `main` through the normal reviewed release
process before published EDS pages use it; code delivery does not require DA.live
authoring changes.

Focused native verification (mocked transport; no hosted payment submissions):

```powershell
node --experimental-vm-modules --test --test-concurrency=1 test/payment-service.test.mjs test/payment-ui.test.mjs test/order-context.test.mjs
```

Card and UPI use `card-simulated` and `upi-simulated`; COD uses `cod-simulated`. Fictional Card details stay browser-local and are not sent to the backend. UPI QR fetches QuickChart only for `EDS-UPI-DEMO-NOT-PAYABLE`. No real Razorpay checkout or card transfer occurs in mock mode.

## Phase 8D: local Login and Registration

One [Authentication block](./blocks/authentication/authentication.js) supports
authored `login` and `register` modes. Its
[Authentication View](./components/authentication-view/authentication-view.js)
uses the existing form renderer and prepared display inputs/callbacks, not stores
or HTTP calls. The block alone coordinates the existing Auth Controller and reads
Auth State through the two validated named authentication events. No new transport,
controller, state store, dependency, Header integration or route enforcement is added.

### Authoring

Create `/login` and `/register` only after authoring approval. Neither page was
created, previewed or published by this implementation. The first table row is
`Authentication`, merged across both columns:

| Authentication | |
| --- | --- |
| Mode | login |
| Heading | Log in |
| Illustration | Insert an approved image/picture (optional) |
| Success redirect | / |

| Authentication | |
| --- | --- |
| Mode | register |
| Heading | Create account |
| Illustration | Insert the same approved image/picture (optional) |
| Success redirect | / |

Mode is required and must normalize to `login` or `register`. Heading defaults
from mode; Success redirect defaults to `/`. Duplicate/unknown rows, unsupported
modes and unsafe destinations fail visibly. Missing artwork is allowed, and a
failed image uses a non-blocking fallback. Safe authored picture sources are
preserved; executable attributes are not copied. No external artwork dependency
or copy of the manager screenshot is bundled.

Page Metadata:

| Metadata | `/login` | `/register` |
| --- | --- | --- |
| Title | Log in \| TechStore | Create account \| TechStore |
| Description | Log in to your TechStore account. | Create your TechStore account. |
| Robots | noindex, nofollow | noindex, nofollow |

Authentication requires no product-source metadata, new template or navigation
document. The unchanged Header may show unavailable cart quantity on direct
auth-only entry without catalogue metadata; account/Header integration remains
deferred. Existing commerce storage is neither cleared nor merged.

### Behavior and boundaries

- [Auth form configuration](./scripts/config/auth-forms.js) centralizes mode
  schemas, labels, password/customer feedback policy and the default `/` destination.
- [Auth validation](./scripts/forms/auth-validation.js) provides immediate feedback
  outside the generic engine. Backend validation remains authoritative. Registration
  checks password requirements, Unicode/UTF-8 bounds and exact confirmation; login
  does not impose registration strength requirements. Tests compare backend policy.
- The generic engine adds password type, username/current-password/new-password
  autocomplete, rejection of nonempty password defaults and accessible visibility
  controls. Inputs remain stable and passwords are not trimmed.
- Login uses controller verification before navigating. A validated `returnTo`
  overrides an explicitly authored safe Success redirect. The
  [navigation helper](./scripts/utils/auth-navigation.js) accepts implemented
  browse/product/cart destinations and rejects external, auth/API and protected
  checkout destinations. It does not infer or switch catalogue sources.
- Registration shows the same generic acknowledgement for new/existing accounts,
  stays on the acknowledgement screen and never automatically logs in.
- Already-authenticated customers receive explicit Continue and Sign out actions.
  Forgot password is deliberately disabled until Phase 8E.
- Pending operations disable duplicate submissions. Invalid credentials remain
  generic; rate limits enforce cooldowns. Backend unavailability and uncertain
  outcomes are not treated as confirmed anonymity. Verification is explicit and
  mutations are never automatically replayed.
- Credentials remain in private instance memory/native controls. No authentication
  values enter application storage, checkout drafts, analytics, logs or event
  payloads. Password controls are cleared/masked on success, uncertainty, logout,
  BFCache departure/restoration and teardown. Non-BFCache departure destroys owned
  listeners/subscriptions without disposing the shared controller. JavaScript
  strings cannot be promised securely zeroized, and user-controlled password
  managers are outside application-managed persistence.
- Accessible labels, unique IDs, requirement indicators, focus recovery, status/error
  announcements and keyboard controls accompany the scoped responsive layout.
  Mobile prioritizes the form and hides decorative artwork below 900px.

The reference orange link is slightly darkened for 5.26:1 contrast on white;
input borders achieve 3.42:1. Purple primary text/action achieve 12.16:1/6.93:1.
These changes remain local to the component; existing design tokens are unchanged.

### Isolated local browser fixture

Keep the existing frontend and payment commands below (ports 3000/3002), and run
the synthetic authentication runtime on 3003:

```powershell
Set-Location 'C:\Users\mahala\EDS-block\EDS-payment-backend'
npm.cmd run start:auth-local
```

In another terminal, run the loopback-only
[UI fixture server](./test/auth-ui-server.mjs):

```powershell
Set-Location 'C:\Users\mahala\EDS-block\EDS-block-product'
node test\auth-ui-server.mjs
```

Open `http://localhost:4191/register` and `http://localhost:4191/login`.
The fixture serves only isolated authentication pages, test landing destinations
and public frontend assets from 3000. Its static sample header is not the production
Header. `/` and `/local/cart` are test landing pages, not simulated commerce.
Cookies are not isolated by port. Stop fixture/authentication processes with Ctrl+C;
the authentication runtime removes its synthetic database.

Normal Chrome manual acceptance:

1. Register a synthetic customer; test requirements, mismatch, keyboard/focus and
   generic acknowledgement without login. Repeat with the same email.
2. Follow Log in; test wrong credentials, then successful login with Remember Me.
3. Confirm default `/` navigation and `/login?returnTo=%2Flocal%2Fcart` preservation.
4. Return to Login, refresh and navigate fully to Registration. Confirm restoration,
   Continue and explicit logout rather than account switching.
5. Inspect cookie attributes/path/partition key without recording values. Test
   omitted credentials separately through the established transport procedure.
6. Test backend outage/recovery, cooldowns and uncertain outcomes without automatic
   mutation replay. Check password masking/clearing after departure and browser Back.
7. Check 320/375/768/900/1218px, 200% zoom, keyboard and screen-reader announcements.
8. Test third-party-cookie blocking, Incognito and independently verified full-process
   restart with Remember Me. Record actual browser/version and limitations.
9. Logout, remove synthetic cookies, close private windows and stop both fixtures.

Until real pages are authored, full EDS commerce navigation/cart preservation remains
a separate manual check; isolated test landing pages do not establish that journey.

### Verification and remaining gates

Integrated Chromium verified generic registration, cleared registration passwords,
cookie-backed Remember Me login to `/`, full-navigation/refresh restoration and
explicit logout. Cookie metadata verified Secure, HttpOnly, SameSite=None, persistent
expiry, `/v1/customer/` path and partition key `http://localhost`. Synthetic cookies
were removed and both temporary runtimes/database were cleaned up.

Measured CSS widths 320, 375, 767, 900 and 1217px had no horizontal overflow; artwork
was hidden below 900px. Keyboard Tab reached Full name; invalid submission focused
it and announced four field errors. The integrated provider's viewport/capture
scaling limits pixel-perfect screenshot assessment. Normal Chrome/Edge acceptance,
screen-reader and 200% zoom checks remain outstanding. `net::ERR_ABORTED` diagnostics
continue despite fulfilled API/controller outcomes; they are not marked resolved.

Retain hosted authentication/resource/proxy gates, Docker/frontend-pin incompatibility,
cross-document concurrency, automatic Remember Me renewal, Phase 8E private manual
reset delivery and future authenticated-payment cookie-path design.

Final Phase 8D checks:

| Check | Result |
| --- | --- |
| Complete frontend native regression suite | 1329 passed, 0 failed, 6 existing skips (1335 total), 43.14 seconds |
| Combined backend authentication/payment/deployment regressions | 184 passed, 0 failed |
| All frontend strict profiles and negative contracts | Passed, zero diagnostics |
| Backend strict contracts | Passed |
| Scoped authentication/form-runtime/test JavaScript lint | Passed |
| Both authentication stylesheets | Passed Stylelint |
| Worktree whitespace validation | Passed |

Existing accepted blocks, commerce/payment behavior, regression trackers and strict
baseline identities were preserved. No backend runtime edits or production database
changes were made in Phase 8D.

## Phase 8C.2: local authentication foundation

Authentication uses separate [configuration](./scripts/config/auth.js),
[contracts](./scripts/models/auth.d.ts), [Auth Service](./scripts/services/auth-service.js),
[Auth State](./scripts/state/auth-state.js) and
[Auth Controller](./scripts/controllers/auth-controller.js).
Views will call the controller; it coordinates the service and state. Services do
not mutate state, and Auth State does not import commerce, catalogue or product-source
modules. No authentication UI, Header integration, protected routes or payment
authorization is implemented in this phase.

### State and lifecycle

Auth State is memory-only and exposes `getSnapshot()` and immediate `subscribe()`.
Its four statuses are `unknown`, `anonymous`, `authenticated` and `unavailable`.
Only a validated credentialed session response establishes identity. Initial
restoration 401 confirms anonymous state; transport/backend failures are unavailable.
Uncertain session-writing outcomes require verification and carry an explicit
operation failure, never an invented successful logout or guest result.

The controller exports `createAuthController`, the lazy shared `getAuthController`,
`connectAuthLifecycle` and `initializeAuthentication`. Controller methods cover
initialization/restoration, registration, login, explicit rotation, logout, forgot
and reset, suspend/resume and disposal. Registration and forgot-password return
generic acknowledgements without establishing a session.

Lazy initialization is non-blocking. Repeated initialization shares its promise;
concurrent restoration shares its request. Document listeners have one owner and
idempotent cleanup. Pagehide suspends requests without logging out; persisted
pageshow restores verification. Foreground checks have a 30-second minimum interval,
except suspended/unknown verification, and obey operation-specific `Retry-After`.
Expiry schedules verification-required state without background polling.

Generation guards retire stale responses. Logout reserves the transition, waits
behind a pending mutation, rejects its obsolete identity result, then revokes and
confirms logout. Login/rotation verify cookie-backed restoration before succeeding.
Session changes caused by another document are explicit conflicts. Coordination is
document-local, not a guarantee of cross-tab serialization or response ordering.
Automatic Remember Me renewal remains a required lifecycle decision before release;
GET restoration does not rewrite the durable cookie.

### Transport and named events

Auth Service uses only the configured local backend at `http://localhost:3003`,
15-second request deadlines, 16 KiB response limits, credentialed requests, no redirects,
no cache and no referrer. Every mutation obtains a fresh private CSRF challenge.
There is no automatic mutation replay. Password policy remains backend-owned; this
foundation validates request structure and exact response contracts, not a second
form engine.

Auth State publishes these registered facts after actual commits:

| Event | Exact payload |
| --- | --- |
| `auth.state.changed` | `{revision, status, reason}` |
| `auth.operation.changed` | `{revision, operation, phase}` |

Unchanged identity/metadata and operation records emit nothing. Subscribers read the
current immutable snapshot; events are not replay or a second store. No customer
identity, passwords, reset/session/CSRF tokens, raw errors or full snapshots enter
events. Authentication data is never written to localStorage, sessionStorage,
checkout drafts, analytics or logs.

Existing cart/source persistence, payment `credentials: 'omit'`, checkout workflows,
baseline identities and Phase 7 regression trackers remain unchanged.

### Run all three local services

Use three separate PowerShell terminals. Do not start a duplicate process when the
port is already occupied; do not terminate another process by name.

Frontend:

```powershell
Set-Location 'C:\Users\mahala\EDS-block\EDS-block-product'
npx.cmd aem up --port 3000
```

Existing configured mock payment backend:

```powershell
Set-Location 'C:\Users\mahala\EDS-block\EDS-payment-backend'
$env:PAYMENT_MODE = 'mock'
$env:PORT = '3002'
$env:HOST = '127.0.0.1'
$env:ALLOWED_HOSTS = 'localhost:3002,127.0.0.1:3002'
$env:ALLOWED_ORIGINS = 'http://localhost:3000,http://localhost:4191'
$env:CONTENT_ORIGIN = 'http://localhost:3000'
$env:MOCKAPI_BASE_URL = 'https://api.mockapi.com'
node --env-file="$env:USERPROFILE\.eds-payment-private\backend.env" src\server.mjs
```

This reuses the existing private environment file; do not print/copy its values.
The ordinary payment runtime retains its existing local database and behavior.

Isolated synthetic authentication backend:

```powershell
Set-Location 'C:\Users\mahala\EDS-block\EDS-payment-backend'
npm.cmd run start:auth-local
```

Authentication ignores private payment configuration, binds loopback 3003, applies
accepted customer migrations only to a new temporary database and removes it on
graceful shutdown. Separate starts do not retain synthetic accounts. Reset delivery
is private memory-only test-process access; no browser/public reset inbox exists.

Open `http://localhost:3000/`. Check both backends without submitting payments:

```powershell
curl.exe --silent --show-error http://localhost:3002/health
curl.exe --silent --show-error http://localhost:3003/health
```

### Local browser evidence and limits

API-only synthetic browser validation used VS Code's integrated Chromium
150.0.7871.250 / Electron 43.8.13, not normal Chrome or Edge.
Secure, HttpOnly, SameSite=None, Partitioned cookies were stored with path
`/v1/customer/` and the actual partition key `http://localhost` (no cross-site
ancestor). Remember Me persistence was present. Credentialed restoration returned
200; omitted credentials returned 401. Full navigation restored authentication with
one request despite repeated initialization. Explicit rotation/logout succeeded;
missing CSRF returned 403 without invalidating the session. Synthetic cookies were
removed through logout and confirmed absent.

The same session authenticated from localhost:3000 and localhost:4191 with the same
partition key: ports are not cookie isolation boundaries. The ordinary payment
boundary rejected credentialed CORS; payment requests remain credential-omitting.
Only synthetic temporary databases and a provider-disabled payment fixture were
used during browser validation. The already-running frontend was not stopped.

This verifies the integrated browser's localhost exception, not general HTTP cookie
safety, normal Edge/Chrome acceptance or hosted cross-site behavior. Cookie attributes
were not weakened. No TLS tooling, deployment or production migration was performed.
The integrated browser tooling also emitted `net::ERR_ABORTED` diagnostics for
fulfilled 200/202/204 requests whose observed request signals were not aborted.
These diagnostics are recorded as a tooling/network-trace limitation, not hidden
or treated as clean trace evidence; the API outcomes and cookie observations passed.

### Validation and release gates

Focused authentication tests cover contracts, streamed limits, cancellation,
uncertainty, generic acknowledgements, stale transitions, operation cooldowns,
BFCache listener ownership and a complete private synthetic reset over real HTTP.
All new runtime implementations and negative contracts are enrolled in the existing
strict profiles; no baseline weakening or dependency additions are used.

Final checks:

| Check | Result |
| --- | --- |
| Focused authentication, private HTTP integration and Event Bus suite | 47 passed, 0 failed |
| Complete frontend native suite after coupon fixture correction | 1314 passed, 0 failed, 6 skipped (1320 total) |
| Combined backend authentication/payment/deployment regressions | 184 passed, 0 failed |
| Existing frontend strict profiles and integrity safeguards | Passed, zero diagnostics |
| Backend strict contracts | Passed |
| Scoped JavaScript lint and both worktree whitespace checks | Passed |

The nine former complete-suite failures were confirmed to be outdated
[Order Summary coupon fixture](./test/order-summary-coupon.test.mjs) failures.
All nine reproduced the missing `subscribeView` error. Changing only the mock
method name from `subscribe` to the accepted `subscribeView` contract made the
complete native suite pass in 39.20 seconds, with no assertion or production
Order Summary changes. The fixture still has three existing lint diagnostics
(`no-plusplus` and two `object-curly-newline` findings), also reproduced against
its unchanged HEAD version; they were not expanded into unrelated formatting fixes.
Whitespace validation passed. The six skipped tests and Phase 7 trackers/baseline
identities were not changed.

Retain release blockers: Docker/frontend-pin incompatibility; outstanding Edge,
full-process restart and hosted expiry acceptance; Railway resource/proxy and public
abuse review; cross-document concurrency; automatic Remember Me renewal; Phase 8E
secure manual reset delivery; and later payment authorization/cookie-path design.
The `/v1/customer/` cookie deliberately does not authorize existing `/v1/orders`.

## Local startup

```bat
cd /d C:\Users\mahala\EDS-block\EDS-block-product
npx.cmd aem up --port 3000

cd /d C:\Users\mahala\EDS-block\EDS-payment-backend
set PAYMENT_MODE=mock
set PORT=3002
set MOCKAPI_BASE_URL=https://api.mockapi.com
"C:\Program Files\nodejs\node.exe" --env-file="%USERPROFILE%\.eds-payment-private\backend.env" src\server.mjs
```

The browser preview may use `node test/order-summary-preview.mjs 4191 --production`.

## Verification

- Frontend native suite: `node --experimental-vm-modules --test test/*.test.mjs`
- Product-discovery strict types: `npm run typecheck:product-discovery`
- Forms strict types: `npm run typecheck:forms`
- All existing strict profiles and coverage safeguards: `npm run typecheck`
- Full-application migration assessment: `npm run typecheck:assess` (currently fails)
- JavaScript lint: `npm run lint:js`
- CSS lint: `npm run lint:css`

The scoped strict checker includes the actual JavaScript implementations of
[checkout persistence](scripts/services/checkout-persistence-service.js),
[coupon validation](scripts/services/coupon-service.js) and
[order calculations](scripts/selectors/order-selectors.js), not adjacent declaration
substitutes. Their temporary declarations have been removed; reusable result contracts
live in the existing [service](scripts/models/services.d.ts) and
[order](scripts/models/order.d.ts) models. JSDoc references add no runtime dependencies
or build step. Backend-pinned financial implementations retain their operational behavior.

Portable domain contracts live in the [currency](scripts/models/currency.d.ts),
[product](scripts/models/product.d.ts), [commerce](scripts/models/commerce.d.ts) and
[order](scripts/models/order.d.ts) models. The [API model](scripts/models/api.d.ts)
owns payment submission requests/results, API errors and QR responses. Successful
submissions require a completed order; other statuses forbid one. Completed lines
require an image value and paired variant label/SKU metadata, including default variants.
[Checkout](scripts/models/checkout.d.ts), [Product Discovery](scripts/models/product-discovery.d.ts)
and [Payment](scripts/models/payment.d.ts) retain frontend forms, state and lifecycle
contracts. Portable models must not transitively import those frontend models or DOM types.
Coupon eligibility excludes frontend fingerprint ownership; shared selectors accept
only merchandise, pricing and persistence capabilities they actually read.

The sibling backend's `npm run typecheck:contracts` checks these same candidate
declarations with Node 24 types and no DOM library. It is a contract-fixture gate,
not backend implementation coverage. Active producer JSDoc references these contracts;
producer/validator regression tests separately exercise backend results through the
frontend payment client. The immutable deployed runtime pin is unchanged. For independent
CI, explicitly check out the intended frontend contract revision alongside the backend;
do not silently use `main` or assume the older runtime pin contains these declarations.
Future API changes need producer/consumer tests against both candidate and pinned
consumers; matching declarations alone do not prove deployed wire compatibility.
Core implementation checking now includes product adapters/normalization, currency
and pricing services, Product/Related/Payment Selectors and the canonical
[App State](scripts/state/app-state.js). Passing coverage is 67/102 implementations
(65.7%), retaining all 66 previously protected implementations and adding the Commerce
subscription coordinator. Result Count and Filter Summary remain covered. App State uses the existing readonly snapshot contract,
typed publication/subscription boundaries and pending requests; its single snapshot,
55 public exports and command-factory ownership remain unchanged.

### Centralized Event Bus foundation (Phase 7B)

[The generic factory](scripts/events/event-bus.js) has no application imports.
[Its types](scripts/events/event-bus.types.d.ts) describe the public API.
[Application events](scripts/events/application-events.js) own the shared
`applicationEvents` instance, `APPLICATION_EVENTS` names and
`applicationEventValidators`; [payload types](scripts/events/application-events.types.d.ts)
reuse existing source, filter, shipping and payment contracts.

An independent application can use the factory without TechStore:

```js
import createEventBus from './scripts/events/event-bus.js';

const notices = createEventBus({
  validators: { 'notice.received': (value) => typeof value === 'string' },
});
const receive = (message) => console.info(message);
const controller = new AbortController();
const stop = notices.subscribe('notice.received', receive, { signal: controller.signal });
notices.publish('notice.received', 'Ready');
stop(); // Alternatively: notices.unsubscribe('notice.received', receive).
controller.abort();
```

Event names are registered ASCII identifiers: a letter followed by letters, digits,
`.`, `_`, `:` or `-`, at most 128 characters. Validators are synchronous, pure type
guards and must return exactly `true` to accept a payload. Payloads are detached,
recursively frozen plain records, dense arrays and primitive data (`null`,
`undefined`, booleans, strings and finite numbers). Symbols, functions, accessors,
cyclic structures, sparse arrays and mutable built-ins such as Date/Map/Set are
rejected. Cloning does not freeze or retain caller-owned input objects.

| Event | Exact allowlisted payload |
| --- | --- |
| `discovery.filter.requested` | `{ scopeId, action: 'open', triggerId }` or `{ scopeId, action: 'status' }` |
| `discovery.comparison.requested` | `{ scopeId, triggerId }` |
| `discovery.filter.status.changed` | `{ scopeId, count, available, dialogId }` |
| `discovery.filters.changed` | `{ source, changedKeys }` |
| `cart.changed` | `{ source }` |
| `checkout.shipping.changed` | `{ source, methodId }` |
| `payment.state.changed` | `{ source, status }` |

Identifiers are 1-128 ASCII letters/digits/`_.:-`, starting with a letter or digit.
Scope IDs identify a section/group registration, not just an authored group name.
Counts are nonnegative safe integers; availability is boolean.
Sources are exactly `local`/`dummyjson`. Changed keys are a nonempty, unique list of
`searchQuery`, `selectedCategories`, `selectedBrands`, `selectedAvailability`,
`minPrice` or `maxPrice`. Shipping IDs come from existing shipping configuration.
Payment statuses are `idle`, `processing`, `successful`, `failed`, `timed_out` and
`unknown`. Extra properties are rejected. No DOM nodes, callbacks, snapshots,
credentials or customer details belong in these payloads.

Delivery and failure semantics:

- No replay, persistent storage or event history. Separate factory instances are isolated.
- Listeners run synchronously in registration order. Subscribe returns idempotent
  cleanup; explicit unsubscribe has the same effect. Abort removes its owned
  listener and abort handler. Already-aborted signals return no-op cleanup.
- Duplicate active `(name, listener)` registration throws `TypeError`; it neither
  transfers ownership nor attaches a second signal. Old cleanup cannot remove a
  later registration. An already-aborted subscription never acquires ownership.
- Removing a listener before its turn skips it, even if it is re-registered.
  Added listeners do not join an already-started delivery.
- Nested publications are FIFO queued until the current delivery finishes.
  Listeners receive readonly `{ eventName, eventId, rootEventId, publish }` context.
  Use `context.publish(name, payload)` for causal follow-ups, including after awaits.
  Synchronous `bus.publish` inside delivery also inherits the current ancestry.
- Revisiting a name within one causal ancestry throws `RangeError`; sibling and
  independent repeated publications remain valid. Fresh `bus.publish` after an
  await starts a new root: arbitrary asynchronous cycles are not universally detected.
- Invalid names/payloads throw `TypeError`; payload or processing limits throw
  `RangeError`. Rejections consume no event budget and discard only that attempted
  publication, not accepted queued work. Subsequent independent roots remain usable.
- Subscriber exceptions and returned Promise rejections go to `onError`, never
  interrupting other subscribers. Reporter throws/rejections use an isolated console
  fallback; even a broken console cannot stop delivery. Default diagnostics include
  only event name/ID. Custom reporters receive the thrown value, not the payload,
  and must avoid logging sensitive data. Publication does not await async effects.
  Unsubscribe does not cancel already-running async work; consumers retain their
  existing signal/generation checks before applying late results.

`limits` accepts positive safe integers, with these defaults:

| Limit | Default | Scope |
| --- | --- | --- |
| `maxEventsPerChain` | 100 | Accepted root plus all descendants, including async siblings |
| `maxEventsPerDispatch` | 100 | Accepted events across one uninterrupted synchronous queue drain |
| `maxQueuedEvents` | 100 | Pending deliveries, excluding the current delivery |
| `maxPayloadDepth` | 16 | Root at depth zero |
| `maxPayloadNodes` | 1000 | Values visited while copying one payload |

The dispatch limit also bounds work that switches between previously retained
causal roots, which individually remain below their chain/queue limits. Admission
rejects excess work without dropping accepted queued siblings. The dispatch budget
resets after the drain; independent later publications remain supported. These limits
bound accepted event counts, not subscriber execution time or unrelated async roots.

Only active queue, subscription and causal-context metadata is retained; there is
no durable exactly-once guarantee. Business idempotency and recovery stay with their
existing owners. Discovery uses selected named coordination/rendering subscriptions,
retaining snapshot-based initial rendering and unrelated subscriptions.
Never render the same concern through both channels or infer a new
order from successful payment state/historical order loading. Full navigation
recreates the bus; existing persistence/recovery restores state. Preserve BFCache
lifecycle ownership without resubscribing an already-active instance.

Focused native verification:

```powershell
node --test --test-concurrency=1 test/event-bus.test.mjs test/application-events.test.mjs
```

### Discovery named-event integration (Phase 7D)

Discovery Context assigns an opaque, unique `scopeId` to each current section/group
composition. Membership changes, moves and redecoration retire the old scope.
Listing publishes `discovery.filter.requested` and
`discovery.comparison.requested` using that scope and its unique button ID.
Filter and Comparison own their subscriptions and resolve/check the trigger within
their paired Listing before opening a dialog. Filter publishes
`discovery.filter.status.changed`; Listing subscribes before registration and requests
current status when paired. Reverse decoration therefore needs no replay or DOM payloads.
The former `discovery-filter-request`, `discovery-comparison-request` and
`discovery-filter-status` CustomEvents are removed. The local modal-close DOM event
remains a presentation-only dialog utility, not one of these communication paths.

App State validates criteria, determines exact changed keys and resolves the source
before committing. Every actual criteria mutation schedules exactly one
`discovery.filters.changed` fact after commit, including atomic changes and Clear All.
Unchanged, rejected and unrelated changes schedule none. Facts publish in microtasks,
outside an active bus causal chain: a listener's new committed mutation can publish
its own fact without rejecting a repeated name. Reads always return current committed
state, not historical per-event snapshots. Multiple synchronous mutations still produce
one fact each, while views may coalesce them into one latest-state render. Async feedback
loops are not universally detected; listeners must not reflect criteria back into State.
Publication failures use guarded value-free diagnostics.

[subscribeDiscoveryView](scripts/controllers/discovery-subscriptions.js) creates one
independently owned named subscription per consumer and one initial/non-filter snapshot
subscription. Listing, its Result Count and Filter's applied summary register separately.
Filter-only snapshots do not render those consumers. Explicit non-filter dependency
lists preserve catalogue/status, sorting and commerce updates; full input-reference
guards suppress delivery already handled through a mixed snapshot update. Pricing
remains independently subscribed. Pagination/responsive actions update the inline count
directly because the visible range is local view state.

[Result Count](components/result-count/result-count.js) and
[Filter Summary](components/filter-summary/filter-summary.js) are UI-only factories,
with colocated `.types.d.ts` contracts and styles. They accept prepared presentation
values/callbacks, never stores or services. Summary retains keyed controls, focus and
idempotent listener cleanup; removals and Clear All invoke the existing validated State
commands in the consuming view. Components can be composed outside discovery blocks:

```js
const count = createResultCount({ document });
const off = subscribeDiscoveryView((snapshot) => count.update({
  status: snapshot.status,
  total: selectProducts(snapshot).length,
}), ['products', 'status']);
// On teardown: off(); remove the owned element.
```

Load component CSS plus shared `styles/tokens.css` and `styles/components.css` for
design-system typography/buttons. Parent blocks retain placement, spacing and mobile
visibility rules. No standalone EDS wrappers or DA.live authoring changes are required
for the existing inline UI; standalone composition uses the same view/subscription APIs,
not duplicated filtering logic or another state store.

Focused browser contracts run at
`/test/advanced-search-filter.html?only=Event%20Bus&source=local` and
`/test/product-comparison.html?only=Event%20Bus&source=local`; repeat with `source=dummyjson`.
They include independent rendering, standalone styling, reverse decoration, scoped mobile
requests, focus restoration and redecoration cleanup.
Programmatic tests await the committed-fact microtask before asserting filter-driven DOM.

### Commerce named-event integration (Phase 7E)

App State publishes the existing validated contracts after authoritative commit and
persistence handling: `cart.changed {source}`, `checkout.shipping.changed
{source, methodId}` and `payment.state.changed {source, status}`. Events contain no
cart/customer snapshots, credentials, financial totals or payment instructions.

Cart facts cover additions, quantity changes, removal, Save for Later/restoration,
saved-item removal, price acknowledgement and purchased-cart reconciliation, including
variant/SKU identities. Entry-value comparison suppresses semantically unchanged hydration.
Initial commerce hydration supplies snapshots, not mutation facts; later `resumeCommerce`
publishes only actual changes. Initial shipping-preference restoration likewise uses
snapshots; later method changes publish facts. Payment facts describe status transitions,
including recovery and historical order loading, never order creation.

Each fact is queued in its own microtask after commit. Ordinary commerce persistence
failures retain the existing in-memory state and diagnostics; they do not roll it back.
Purchased-cart reconciliation retains its stricter durable-write/journal protocol.
Named delivery is never a prerequisite for persistence, totals, inventory, checkout
eligibility, payment authorization or generation/idempotency checks.

| Consumer | Named rendering concern | Retained snapshot dependencies |
| --- | --- | --- |
| Header | Cart quantity | Initial/catalogue status; PDP route/detail availability |
| Shopping Cart | Cart and saved-item presentation | Catalogue, inventory/refresh, persistence diagnostics; separate pricing |
| Order Summary | Cart and shipping through `OrderContext.subscribeView` | Initial projection, pricing, coupon, customer validation, workflow and persistence |
| Shipping Method | Selected method | Initial/status/preferences diagnostics; separate pricing |
| Payment | Cart, shipping and payment status through `OrderContext.subscribeView` | Initial projection, QR updates, entry/billing validation, recovery and workflow |

[subscribeCommerceView](scripts/controllers/commerce-subscriptions.js) owns one independent
named subscription per selected event plus initial/non-event state dependencies. It is
commerce-specific, not a generalized Discovery observer framework. Reference/value
guards suppress rendering already handled by a mixed snapshot update. Each
`OrderContext.subscribeView` call independently subscribes to named events and reads the
existing live Order Context projection; no second totals implementation or forwarded
event stream is introduced. Its original `subscribe` and workflow operations stay synchronous.

Views may coalesce several synchronous mutations into one latest-state render while
every actual mutation retains its fact. Quantity steppers read the authoritative cart
on every click, not the last rendered row. Cart removal/Save focus restoration also
runs after queued rendering, with lifecycle and user-focus guards. Repeated decoration,
independent cleanup, source isolation and BFCache ownership remain unchanged.

No event subscriber submits payments, creates orders or removes purchased items.
Events have no replay, persistence or cross-tab delivery. A full navigation creates new
subscriptions; existing persistence/recovery restores state. Arbitrary asynchronous
feedback cycles are not universally detected. Unsubscribe cannot cancel already-started
async work; existing generation/signal safeguards remain authoritative.

Focused browser checks: `/test/commerce-events.html?source=local` and `source=dummyjson`.
Use `only=PDP` for the PDP Header/BFCache check. Native Commerce contracts are in
`test/app-state.test.mjs` and `test/order-context.test.mjs`; existing payment UI/workflow,
cart/checkout selectors and recovery suites retain financial and lifecycle coverage.

### Discovery browser regression tracker (Phase 7E)

The following carried-forward assertions are reproduced for both `local` and `dummyjson`.
This is not an all-green browser gate. Read-only `git show HEAD:<path>` comparisons
found identical Comparison CSS, Product Card CSS, design tokens, commerce persistence
implementation, the Filter footer rule and shared medium-weight button rules.
HEAD also contains Listing's v2/v1-only storage assertion despite the v3 implementation.
These are static comparisons, not an isolated pre-migration browser run: runtime
origin remains unproven where noted; do not label every failure pre-existing.

| Suite / exact failing test name | Observed assertion failure (both sources) | Proposed corrective action / evidence |
| --- | --- | --- |
| Filter: applied filters stay below desktop controls and retain nodes through mobile transitions | `Expected "600", received "500"` | Reconcile the approved button-weight contract and cascade; footer and medium-weight rules match HEAD. Do not merely lower the assertion. |
| Filter: desktop View all opens every option immediately and preserves selections | `Expected 1, received 2` | Scope category/brand catalogue expectations separately from Availability's two fixed choices, retaining explicit Availability checks. Runtime baseline not executed. |
| Listing: shared button variants preserve metrics, selected, disabled and busy states | `Expected "600", received "500"` | Verify the approved shared-button weight; shared medium-weight rules match HEAD. |
| Listing: native sort wrapper reserves desktop arrow spacing and preserves mobile hit area | `Expected "40px", received "36px"` | Reconcile native wrapper versus command-height requirements; scoped sort rule matches HEAD. |
| Listing: currency changes before and during initialization survive failed persistence | Expected v2/v1 read keys; received v3/v2/v1 | Assert the current v3-first migration contract while retaining fallback/error behavior; persistence implementation and outdated assertion both exist in HEAD. Exact keys are `product-discovery.commerce.vN.local` and `product-discovery.commerce.vN.dummyjson`, for the indicated ordered versions. |
| Listing: keyed intro text uses shared purple tokens and wraps on narrow screens | `Expected "20px", received "24px"` | Verify the approved heading token and responsive cascade; design tokens match HEAD. |
| Listing: six cards use explicit responsive rows without overflow with and without a sidebar | `Expected "16px", received "18px"` | Reconcile accepted Card typography versus collection geometry without weakening overflow checks; Card CSS matches HEAD. |
| Listing: discovery blocks share accessible purple tokens and responsive layouts | `Expected "20px", received "24px"` | Resolve the same heading-token discrepancy; preserve accessibility/layout assertions. |
| Listing: renders product information and preserves authored nodes | `Assertion failed` | Diagnose the exact card-text assertion, including visible versus accessible rating wording; retain authored-node preservation. No isolated runtime baseline established. |
| Comparison: heading typography and spacing match discovery components at all widths | `Expected "24px", received "0px"` | Check responsive sheet/container padding and actual heading references before changing styles or expectations; Comparison CSS matches HEAD. |
| Comparison: comparison removal uses the shared outline command conventions | `Expected "1px", received "0.833333px"` | Check browser/device-scale rounding against the CSS one-pixel border contract; unchanged Comparison CSS, runtime baseline unproven. |
| Comparison: one product-column table retains focus and associations through responsive scrolling | `Assertion failed` | Isolate the failing width/assertion and test the mobile sheet's explicit open/focus lifecycle while retaining table associations and overflow checks. Comparison CSS and focus assertion exist in HEAD; no isolated runtime baseline established. |

The migration-introduced rapid-stepper defect was corrected by live state reads;
the original 30-click/quantity-32 assertion is retained and passes. Cart DOM assertions
now await committed notifications. Two image-fixture races were also corrected without
changing image rendering: a failed image may already be removed before eager-loading
setup, and the relative-URL case now uses the existing `../icons/store.svg` asset rather
than a missing photo. Final alt-text, fallback, resolved-URL and inert-text assertions remain.

### Shared Product Card (Phase 5A)

[Product Card](components/product-card/product-card.js) renders the normalized Product
contract with bounded `full`, `summary` and `recommendation` presets, used by Product
Listing, Related Products and AI Recommendations respectively. Shared field builders
own media, title/navigation, rating, price text and optional action controls.
The [UI contract](components/product-card/product-card.types.d.ts) accepts the owning document,
source, formatted `priceText`, heading/layout/loading options and optional `onAdd`
and `onCompare` callbacks. Its handle exposes `element`, `link`, `update`, `connect`
and `disconnect`; updates retain existing title/control nodes.

Parents retain collection layouts, keyed reconciliation, subscriptions, pricing
services and fallback decisions, eligibility, business actions, feedback and carousel
behavior. The component neither imports App State nor creates pricing services.
Recommendation cards remain plain, without new links or actions.
Each consuming block imports [shared card CSS](components/product-card/product-card.css) from its
own stylesheet, so Related/AI cards do not depend on Listing being present. Rendered
cards need no individual EDS decoration.

For standalone use, load [design tokens](styles/tokens.css),
[design-system controls and ratings](styles/components.css), and the component CSS,
then import the component ES module. No Product Listing CSS or global page stylesheet
is required. Supply an `article` root outside a list. The component owns internal
layout and media dimensions; the parent owns collection layout and spacing.
Full grid cards have their own nine tracks by default. Listing alone opts into
cross-card row alignment with `--product-card-rows: subgrid` and a nine-row placement;
neither is required by standalone consumers. Recommendation typography and responsive
image bounds are explicit, matching the existing shared design-system defaults.
Open [the isolated fixture](test/product-card.html) for all presets, 280/768/1120px
viewports, callbacks, focused updates, image fallback and lifecycle checks.

Focused native checks:
`node --experimental-vm-modules --test --test-concurrency=1 test/product-card.test.mjs test/product-listing-progressive.test.mjs test/ai-product-recommendation.test.mjs test/related-product-selectors.test.mjs`.
The standalone authorable Product Card block and Phase 5B presentation-configuration
improvements remain pending; neither changes existing DA.live authoring in this phase.

### Shared Swatches (Phase 6A)

[Swatches](components/swatch/swatch.js) render one named group of native radios.
The [UI-only contract](components/swatch/swatch.types.d.ts) supports text, hexadecimal color
and HTTP(S) image presentations, visible text fallback, selected/disabled/unavailable
states and `onSelect(groupId, optionId)`. `createSwatchGroup(group, options)` returns
`element`, `update`, `connect` and `disconnect`. Updates preserve control nodes;
unavailable presentation alone does not disable selection. The parent owns selection,
eligibility and business behavior.

Phase 6A connected Product Information to Detail Context while preserving the original
single RAM group; Phase 6C below extends that wiring to all supplied groups. No stock,
persistence or payment contracts change. [Swatch CSS](components/swatch/swatch.css) owns all internal presentation,
including typography and focus, with token fallbacks for isolated consumers.
Product Information imports it; other consumers can load the stylesheet directly.
Swatches retain standalone token fallbacks and need no global stylesheet.
Both reusable views now live under `components/<name>/` with their CSS and UI types.
The `.types.d.ts` suffix deliberately avoids shadowing each JavaScript implementation;
strict baseline identities move with the implementations, without checker exceptions.

Run `node --experimental-vm-modules --test --test-concurrency=1 test/swatch.test.mjs`
for component cases.
Open `/test/swatch.html` for CSS independence (no Product Information or global styles),
broken-image and native keyboard verification. Existing PDP integration remains in
`/test/pdp-blocks.html?only=stage4`. Multi-group resolution/purchasing, inventory changes
and later Phase 6 batches require separate approval.

### Canonical SKU foundation (Phase 6B)

[Portable contracts](scripts/models/product.d.ts) now distinguish product identity,
group/option identity, internal SKU identity and merchant SKU codes. Trusted input
uses `variants: { groups, skus, defaultSkuId, inventory }`; each SKU supplies exactly
one option for every group. New-format limits are four groups, 50 options per group
and 200 explicit SKUs. Missing combinations are never synthesized.

Synthetic example (not production catalogue data; product-level price is 20):

```js
const variants = {
  groups: [
    { id: 'color', label: 'Color', options: [
      { id: 'red', label: 'Red', presentation: { kind: 'color', value: '#f00' } },
      { id: 'blue', label: 'Blue' },
    ] },
    { id: 'size', label: 'Size', options: [
      { id: 'small', label: 'S' }, { id: 'large', label: 'L' },
    ] },
  ],
  skus: [
    { id: 'red-small', sku: 'SHIRT-R-S',
      selections: { color: 'red', size: 'small' }, overrides: {} },
    { id: 'red-large', sku: 'SHIRT-R-L',
      selections: { color: 'red', size: 'large' }, overrides: { price: 24 } },
    { id: 'blue-small', sku: 'SHIRT-B-S',
      selections: { color: 'blue', size: 'small' }, overrides: { availability: false } },
  ],
  defaultSkuId: 'red-small',
  inventory: 'shared',
};
```

The existing [normalizer](scripts/services/product-normalizer.js) accepts either
this definition or legacy `variantGroups`, never both. Legacy options become explicit
SKUs with their original option IDs, merchant codes, defaults and shared inventory.
Normalized `variants` captures a detached, frozen product-level `base`; every resolution
starts there. `variantGroups` remains a derived, frozen compatibility view for legacy
consumers, not a second editable definition. Its reference stays stable across selections.
Products without variants are unchanged.

[Pure variant functions](scripts/selectors/product-variant-selectors.js):

- `productVariantError(groups, product)` retains legacy validation and field errors.
- `variantDefinitionError(input, product, base?)` validates new trusted definitions.
- `normalizeProductVariants(product, input, legacy, base?)` establishes canonical data.
- `resolveDefaultVariantSelections(product)` returns the default SKU's selections.
- `findMatchingSkus(product, selections)` matches partial selections.
- `updateVariantSelections(product, selections, groupId, optionId)` preserves the new
  choice and retains compatible prior choices in configured group order, clearing conflicts.
- `selectCompatibleVariantOptions(product, selections)` reports compatibility and availability
  separately, ignoring the current value of the group being evaluated.
- `resolveSelectedSku(product, selections)` returns one complete SKU or `null` for partial
  or nonexistent combinations. Sold-out combinations still resolve.
- `resolveEffectiveProduct(product, skuId)` applies one SKU to the captured base.
- `selectSkuAvailability(product, skuId)` reads inventory without materializing another Product.
- `variantSelectionSummary(product, selections)` uses configured group order and labels.
- `resolveProductVariant(product, selections)` preserves the default-filled public API.

Unknown groups/options fail explicitly in the new selection functions. The legacy wrapper
retains its existing handling of extra selection keys. Availability is not checkout
eligibility: existing cart verification still requires trusted stock and current pricing.
`shared` inventory prohibits stock overrides in new definitions; `sku` requires explicit
nonnegative integer stock on every SKU. Historical legacy stock overrides remain supported.
Inventory fields with no SKU overrides remain owned by the current product snapshot.

Overrides retain existing price/discount, text, specification and availability policies.
Optional `media: { image?, images?, media360? }` replaces the whole media bundle and requires
an image or nonempty image list; absent media restores product-level fallback. Relative
references resolve at the catalogue/enrichment boundary. Credentials and unsafe schemes
are rejected. Swatch images require HTTP(S); SKU media preserves the existing trusted
Local file-base allowance. Text and three/six-digit hexadecimal color presentations
remain compatible with the separate Swatch UI contract.

Focused synthetic coverage is in [SKU tests](test/product-skus.test.mjs). No production
catalogue, enrichment, PDP selection, cart identity/persistence, checkout, payment,
backend runtime or revision pin changes are part of this foundation batch. Phase 6C
adds PDP selection below; new-format commerce integration remains deferred.

### Generic PDP selection and Pub/Sub (Phase 6C)

[Detail Context](scripts/controllers/product-detail-context.js) remains the sole PDP
selection owner, using shared selectors and the existing App State/Pricing subscriptions.
It initializes a complete default selection map, or restores an explicit trusted SKU,
and publishes coherent frozen snapshots. Cleared groups have no selected key: consumers
must not substitute defaults. The pure conflict-clearing helper preserves the newly
chosen option, then retains compatible earlier choices in configured group order.
It never selects replacements, so disconnected combinations remain reachable.

Ready snapshots now expose `catalogueProduct`, `variantGroups`, `variantSelections`,
`variantOptions`, `variantStatus`, `selectedSkuId`, `selectionSummary`,
`defaultVariantSelected` and `canPurchase`, alongside effective `product` and the existing
shared snapshots. Variant status distinguishes `none`, `resolved`, `sold-out`,
`incomplete` and `nonexistent`. `configuration-required` has `product: null`: Information
retains the title and all Swatches, shows an explicit unavailable price and hides SKU
content. Gallery clears its previous image; Tabs and Actions hide their effective content.
An unknown entry SKU produces `invalid-configuration`, never a default substitute.

Information keys shared Swatch instances by group and presentation, preserving controls
and focus through selection changes, price publications and unchanged catalogue refreshes.
Unavailable options remain selectable, with an explanation that conflicting choices
may be cleared. Swatch internals/CSS remain independent. Blocks still communicate
through Detail Context, not sibling DOM access. Resolved products reuse the shared
pricing service's `formatAmount`/`formatComparisonAmounts` and current quote; no new
conversion or price calculation is introduced. Effective Product references are cached
when the catalogue Product and SKU identity have not changed.

On refresh, valid choices are retained without filling added groups. Removing the
selected SKU clears selections for explicit reconfirmation, rather than choosing a
replacement SKU. Removing a selected variant definition cannot silently become a plain
product purchase.

`buildProductUrl(productId, source, skuId?)` optionally adds `skuId`, the canonical
internal SKU ID (not the merchant code). Grammar, bounds and reserved identifiers are
validated by the navigation helper; Detail Context validates membership against the
trusted product. Example: `/product?productId=P001&source=local&skuId=blue-large`.
Existing ID/source-only URLs and source locking are unchanged. Phase 6D below adds cart links.

New-format purchasing is deliberately blocked by the code-controlled Phase 6D boundary,
including Actions, direct App State commands and checkout admission.
Unsupported stored lines remain visible/ineligible without changing persistence formats
or dropping quantities. Legacy and nonvariant products retain their purchasing path.
Frontend commerce support is described below; backend SKU integration remains deferred.

Synthetic native/browser coverage shares [one fixture](test/pdp-variant-fixture.js).
Open `/test/pdp-blocks.html?only=sku` for focused propagation, restoration, refresh,
purchase-blocking and cleanup checks, or `?variant-preview` for real keyboard verification.
The existing `?only=stage4` fixture verifies preserved Local/DummyJSON PDP behavior.
No production catalogue/enrichment, DA.live, financial formulas, backend or pins change.

### Frontend SKU commerce and pricing (Phase 6D)

The commerce v3 envelope and `CartEntry` shape are unchanged. For new-format products,
`variantId` is the explicit canonical SKU ID, **including the default SKU**. Omitted,
unknown and option-only tokens are invalid; they never select a replacement/default.
Legacy defaults remain omitted and legacy alternate option IDs remain unchanged.
`cartIdentity(productId, variantId)` continues to use a JSON tuple for cart, saved
entries, payment items and purchased-cart journals.

[Cart selectors](scripts/selectors/cart-selectors.js) own the shared boundary:

- `normalizeCartVariantId` validates identity without granting purchase permission.
- `resolveCartSku` and `resolveCartProduct` resolve only supplied trusted combinations.
- `cartSelectionSummary` supplies all group labels to Cart and Order Summary.
- `selectInventoryCartQuantity` aggregates by product for legacy/shared inventory and
  by exact product/SKU tuple for new-format `sku` inventory.
- `selectAddCapacity(snapshot, product, variantId?)` uses that same inventory scope.
  Additions, quantity increases and saved restoration share the state stock checks;
  checkout uses the same quantity selector. Unknown stock permits additions but
  blocks checkout. Invalid/removed entries remain visible, reducible and removable.
- `selectCartLines(snapshot, pricing)` exposes the frozen merchandise lines, shared
  inventory checks and Money derivation without frontend release admission. Backend
  SKU quotes reuse it with independent default-closed admission; frontend `selectCart`
  retains its existing purchase gate and saved-entry projection.
- `canPurchaseProduct` is the release admission check, separate from data resolution.

[Shared pricing](scripts/services/product-pricing-service.js) prices each explicit SKU
with the existing USD quote, conversion, rounding and comparison policies.
Product-level `amounts`/`comparisons` retain their opaque product-ID API. Separate frozen
`configurationAmounts`/`configurationComparisons` use tuple keys from `cartPriceKey`;
even a product ID equal to a configuration key cannot collide across those maps.
`selectCartUnitPrice` centralizes line lookup; legacy flat pricing inputs remain
supported when no configuration map is supplied. Optional third arguments extend
`formatPrice(productId, locale?, variantId?)` and `formatComparison` without changing
product-level calls. Do not pass synthetic pricing keys as product IDs to formatters.
Order totals, coupons, tax, shipping and payable formulas are unchanged.

Cart and saved links restore the exact trusted SKU using `skuId`. Unknown or removed
SKUs have no replacement link or stale unit price. Existing v1/v2 migrations, v3
restoration, source separation and pending-payment recovery remain intact. Missing
new-format tokens are retained as invalid, not silently migrated. Historical completed
orders are not rewritten; purchased quantities still reconcile by the original tuple.

**Production activation remains false:** the named `skuCommerceEnabled` export in
[checkout configuration](scripts/config/checkout.js) is code-controlled, immutable at
runtime and not configurable through URL, metadata, catalogue data or storage. It
guards direct cart additions/increases, saved restoration, PDP admission, checkout
eligibility and configuration-aware payment submissions before dispatch. Unknown
SKU-bearing products are rejected too; already-dispatched idempotent requests retain
their original promise. Reductions,
removal and completed-order recovery remain available while activation is blocked.
It is a release interlock, not a substitute for backend validation.

Native tests replace that module export only in isolated VM graphs. The fixed import
map in `/test/sku-commerce.html` uses a test-only configuration module; existing
`.hlxignore` excludes `test/*` from deployment. The fixture checks PDP/Cart/Saved/Summary
integration without backend requests. `/test/pdp-blocks.html?only=sku` retains the
production-disabled path. There is no separate Buy Now implementation in this codebase;
no new action is introduced.

Phase 6E must independently acquire/admit trusted definitions, validate explicit SKU
identity, aggregate shared versus SKU stock, quote canonical prices and snapshot all
selected groups/merchant SKU values. It requires a coordinated backend/runtime revision
pin review, while retaining payment formats, historical snapshots and idempotency.
Only approved Phase 6F release validation may authorize changing the frontend interlock.

The [commerce persistence writer](scripts/services/commerce-persistence-service.js)
accepts `unknown`, matching its existing runtime validation boundary. It validates the
complete envelope and entries before accessing storage. Recovered cart-removal journal
contents remain untrusted until a successful validated write; array shape alone does
not establish a trusted cart. Runtime validation, storage formats and write ordering
are unchanged.

The Phase 3E.4/3E.5A full assessment reported 1,339 diagnostics (1,236 owned, 103 vendored). Correcting
canonical snapshot inference resolves the previously exposed Order Context
`orderId`/`never` diagnostic without changing that controller or its ownership checks.
Discovery and Order controllers remain outside passing coverage, with 19 and 119
diagnostics respectively at that assessment. Controller-wide and exhaustive UI remediation
remain deferred.

The [development checker](test/typecheck.mjs) discovers runtime JavaScript recursively
under `blocks/`, `scripts/` and future `components/`, including untracked local files.
Only vendored `scripts/aem.js` is excluded from the runtime inventory. The passing
aggregate checks all three existing profiles with unchanged compiler options sequentially, reports actual
transitive coverage and uncovered files, and protects the implementation identities
in the [coverage baseline](test/typecheck-baseline.json). It rejects declaration
shadowing, production compiler suppressions and weakened checking options. Negative
contract-test assertions and legitimate model declarations remain allowed.

Coverage means enrollment in the existing scoped strict profiles, not participation
in the full assessment or simply having no diagnostics. New uncovered files are
reported, not automatically enrolled or rejected. When deliberately expanding passing
coverage, add the reviewed implementation paths to the baseline; never regenerate it
to conceal losses. `npm run typecheck:assess` uses the existing compiler options in
memory to check every discovered implementation and reports diagnostics by file,
layer and code, with vendor diagnostics separate. It exits nonzero while errors
remain and is intentionally excluded from the passing aggregate and CI. Neither
command emits files, changes application behavior or adds a build step.

Application-wide remediation remains incremental. Do not mask owned implementations
with declarations. Any future vendor typing boundary must describe only the exact
vendored EDS API accurately. Backend TypeScript/Node 24 development tooling and its
environment boundary remain separately scoped; no backend tooling or pin changes
are introduced here.

### Retained legacy payment test skips

The six existing skips in [App State tests](test/app-state.test.mjs) exercise the
retired session/quote/attempt architecture, not the current submission-based POC.
They remain historical tests; do not enable them by restoring the old lifecycle.
Applicable safeguards are exercised by the current tests below, rather than by
one-to-one replacements for obsolete session, binding or version projections.

| Retired skipped contract | Current applicable safeguard and coverage |
| --- | --- |
| Historical payment recovery projection | Duplicate current submissions coalesce in [App State tests](test/app-state.test.mjs); uncertain submissions recover using the same ID in [Payment UI tests](test/payment-ui.test.mjs). |
| Attempt-based UPI projection | Card/UPI requests contain only simulation inputs, not credentials, in [Payment service tests](test/payment-service.test.mjs); method-specific validation remains in [Payment UI tests](test/payment-ui.test.mjs). |
| Session and successor-checkout recovery | Current uncertainty retains the submission ID in [App State tests](test/app-state.test.mjs) and [Payment UI tests](test/payment-ui.test.mjs); there is no session or successor-checkout projection. |
| Checkout replacement and historical attempt binding | Source selection stays locked in [source-selection tests](test/product-source-selection.test.mjs); completed-order cart removal is quantity-specific and repeat-safe in [App State tests](test/app-state.test.mjs). |
| Quote review and attempt reconciliation | Payment validates checkout fields before submission and preserves uncertain requests for lookup in [Payment UI tests](test/payment-ui.test.mjs). |
| Payment-authorization version handling | [Payment service tests](test/payment-service.test.mjs) validate submission statuses, identifiers and completed-order snapshots; legacy authorization-version merging no longer applies. |

## POC limitations

Mock Card/UPI success is simulation evidence, not provider verification. COD is unpaid acceptance. QuickChart and estimated delivery are demonstrations. Email/receipt delivery is not implemented. The original Razorpay mode and private Razorpay database remain separate and untouched.

---

## Historical implementation notes


## Environments
- Preview: https://main--EDS-block-product--Manaswini-Mahala.aem.page/
- Live: https://main--EDS-block-product--Manaswini-Mahala.aem.live/

## Documentation

Before using the aem-boilerplate, we recommend you to go through the documentation on https://www.aem.live/docs/ and more specifically:
1. [Developer Tutorial](https://www.aem.live/developer/tutorial)
2. [The Anatomy of a Project](https://www.aem.live/developer/anatomy-of-a-project)
3. [Web Performance](https://www.aem.live/developer/keeping-it-100)
4. [Markup, Sections, Blocks, and Auto Blocking](https://www.aem.live/developer/markup-sections-blocks)

## Installation

```sh
npm i
```

## Linting

```sh
npm run lint
```

## Local development

1. Create a new repository based on the `aem-boilerplate` template
1. Add the [AEM Code Sync GitHub App](https://github.com/apps/aem-code-sync) to the repository
1. Install the [AEM CLI](https://github.com/adobe/helix-cli): `npm install -g @adobe/aem-cli`
1. Start AEM Proxy: `aem up` (opens your browser at `http://localhost:3000`)
1. Open the `EDS-block-product` directory in your favorite IDE and start coding :)

## Payment (Block 13.1, Acceptance Pending)

Source-matched Checkout can now proceed through final validation to independent
Payment. Cards hand off to hosted Standard Checkout; UPI/COD cannot submit.
The shared four-step Progress and read-only Summary retain validated completion
and existing Money. See the [Payment contract](blocks/payment/README.md) for exact
DA tables/full-page composition, APIs, previews, lifecycle limits and the approved
11-created + 24-modified manifest. Only fictional transport/SDK tests are permitted
here; no backend, DA, publishing, actual SDK or provider-payment work was performed.
Stop at 13.1 acceptance. Billing, Confirmation and 13.2 remain outside this change.

## Payment Foundation (Block 13.0, Gate 3, Historical)

The local-only, explicitly activated frontend payment foundation is implemented.
It extends existing App State and Order Context; it adds no Payment UI, SDK,
payment-method behavior or production Payment navigation. Cart and customer drafts
are never cleared by payment outcomes. See the [API, exact eighteen-file manifest,
security and fictional-test contract](scripts/checkout/README.md#block-130-gate-3-payment-foundation).
Backend Gate 2 remains unchanged. The approved 13.1 contract above supersedes this
historical foundation's UI/navigation exclusions.

## Checkout (Block 12.5, Historical Baseline)

Production Listing -> PDP -> Add to Cart -> Cart -> Checkout is implemented for
Local and DummyJSON using existing persisted commerce/preferences. See the current
[Checkout contract, authoring, privacy, verification and exact manifest](scripts/checkout/README.md).
Cart performs a guarded final verification; changed merchandise prices or displayed
payable Money stop for customer review before an eligible fresh retry. Checkout
composes independent Contact, Address, Shipping and Summary blocks, with live
Progress, combined validation freshness and accessible responsive layout. Summary
is sticky only when fully visible below the header.

Customer recovery is a positive ID/type-allowlisted, source-specific session draft,
with a fixed thirty-minute lifetime from the first customer edit. Storage is plaintext,
origin-readable, and may be cloned by tab duplication/browser restore. Clear checkout
details removes only customer branches/draft. It never clears Cart or preferences.
No customer data is copied into localStorage, URLs or network submissions.

Run `node test/order-summary-preview.mjs 4191 --production`; start at
http://localhost:4191/local/ or http://localhost:4191/. Direct Checkout routes require
matching authored source metadata. `4190` retains legacy test-preview aliases.
The browser journey uses existing Playwright, synthetic inputs and mocked catalogue/FX
boundaries without State seeding. Native: 879 tests; both strict gates pass. Current
production journey: 93 assertions / 24 layouts / 8 screenshots across both sources.

The manifest is 5 created + 27 modified = 32 files, including the separately approved
selector VM dependency-list addition. Historical Block 11/12.1-12.4 exclusions below
are superseded by this current contract. No DA edits, publishing or deployment occurred.
Fresh read-only checks find both public Checkout routes present and Contact spans
already correct. Remaining manual authoring issues are the Hero's missing H1 and
invalid `about:error` image, and `/local/checkout`'s custom source value: change
`dummyjson` to `local`. Published Summary still lacks the new validation control;
deployment remains unverified. Delivered-main previews with local code are available
at http://localhost:4192/checkout and http://localhost:4192/local/checkout; their
fixture head/navigation are not evidence that the published Local head is valid.
These are historical 12.5 verification/manifest counts. The approved 13.1 contract
above now enables guarded Payment navigation; Billing and Confirmation remain
unimplemented, with no backend/publishing changes or real provider operations.

## Shopping Cart (Block 10)

Shopping Cart, Listing Add to Cart, Saved for Later and optional Local stock are
implemented. See [Shopping Cart authoring and contracts](blocks/shopping-cart/README.md)
for the exact DA.live tables, metadata, persistence/recovery rules and validation commands.
That current contract supersedes the historical PDP Foundation gates below where
they describe v1 writes, dropping invalid cart lines, or a blank Cart destination.
Block 11 and the current Block 12.5 contract extend this; Blocks 13-14 and deployment remain absent.

## Order Summary And Checkout Progress (Block 11)

The reactive financial summary and non-navigating progress indicator are implemented.
See [Block 11 authoring, rounding, persistence and validation](blocks/order-summary/README.md)
for exact DA.live tables and section boundaries. Compose one unchanged authored
Hero, a separate Progress section, then Shopping Cart and Order Summary in the
same section. No DA.live document was changed or published.

TECH10 and uncapped COUPON use validated rules from `data/coupons.json`, not product
records or duplicated JS rules. FLAT10 demonstrates a fixed USD10 discount; SAVE15
demonstrates 15%, a USD100 merchandise minimum, USD50 cap and UTC expiry. EXPIRED10
demonstrates an expired coupon. The shared service checks eligibility against canonical
pre-discount merchandise; frontend and backend reuse the same calculator. One
lifecycle-managed expiry timer per Order Context removes expired applications without
cart edits. Invalid attempts never replace an existing valid applied
coupon or its saved preference. Desktop Progress uses inline circles/labels with
centered connectors between groups. Mock shipping/tax, preferences and Money use
shared App State and the existing document quote. The approved display policy
reconciles displayed components without changing Cart/PDP line prices or canonical
USD totals. Block 12.5 now enables eligible Cart-to-Checkout navigation as described above.
Run `node test/order-summary-preview.mjs 4174` for a local-only integrated preview.

## Header and cart indicator

The Header retains the `nav` metadata override and `/nav.plain.html` default.
Author three ordered sections: brand, navigation list, and tools. Brand text,
images and link destinations remain authored. Nested navigation lists become
keyboard-operable disclosure buttons. Optional icon links and a formatted Sign In
link are styled, not supplied with new search, account or wishlist functionality.
The local `store`, `search`, `heart`, `user` and `cart` icons are available for authors.
The synthetic test nav uses TechStore; production branding is not hardcoded.

Desktop uses the compact white header and shared design tokens. Below 900px the
existing hamburger pattern remains, with brand and cart accessible while collapsed
and secondary tools in the expanded menu. Escape, focus leaving navigation and
desktop resizing close it; closing/removal restores the previous body scroll style.
Every document must load tokens, global styles and shared components in that order.

The cart link targets `/cart` for DummyJSON and `/local/cart` for Local, using the
locked document source. Its badge is the sum of existing shared-State
cart quantities, not the number of product lines. Zero appears only after successful
catalogue loading/hydration; pending or unavailable quantities hide the badge.
Totals above 99 display `99+` while the accessible name retains the exact total.
Quantity changes are announced without moving focus. The Header does not own a
commerce store, read storage directly, or fetch a second catalogue. It uses the
existing validated document context on `/product`, otherwise the locked source or
valid explicit metadata. It never independently selects an absent-metadata fallback.
Concurrent `initialize()` calls reuse the existing in-flight promise; repeated
decoration does not duplicate markup, handlers or subscriptions. Removal disconnects
observers/subscriptions and late completion cannot update detached navigation.

### Cart document setup

Create `/cart` for DummyJSON and `/local/cart` for Local with the normal page shell
and a Shopping Cart block. Each document requires exactly one explicit custom metadata
key/value pair. DummyJSON uses:

```html
<meta name="custom-meta-key" content="product-source">
<meta name="custom-meta-value" content="dummyjson">
```

The Local document uses the same key with value `local`. Do not derive the source
from query parameters, overlapping product IDs or a fallback. Missing, duplicate,
blank, padded, differently cased or route-mismatched metadata fails closed without
hydrating another source. See the [complete Cart table setup](blocks/shopping-cart/README.md).
No DA.live content has been created or published by this implementation.

### Header validation

`test/header.html` exercises the production loader; `test/header-journey.mjs`
supplies a synthetic authored nav and mocks only network boundaries in standalone
Edge. It covers shared loading, exact quantities, real-storage reload, source
isolation, failures, lifecycle, native keyboard input and six responsive widths.
Screenshots are written to the OS temporary directory. With an existing Playwright
installation, run from the repository:

```sh
node test/header-journey.mjs <path-to-existing-playwright>
```

The existing `test/pdp-journey.mjs` also checks live shared-State header updates and
PDP-to-cart navigation into an explicitly configured blank DummyJSON document.
These synthetic fixtures do not prove unpublished DA.live nav/cart authoring.

## CSS foundation

Every document loads `styles/tokens.css`, `styles/styles.css`, then
`styles/components.css` through ordinary eager stylesheet links. Use the same order
in standalone fixtures. There is no CSS `@import`, compilation or loader change.

- `tokens.css` owns reusable values and all existing site/`--product-*` aliases.
- `styles.css` owns global EDS typography, authored `.button` variants, section
	containers and the existing PDP section layout. Stage 1 standardises typography;
	section composition, containers and layout breakpoints are unchanged.
- `components.css` provides opt-in `.ds-*` classes. Existing blocks are not migrated.
- `fonts.css` retains the existing font-loading path; `lazy-styles.css` remains for
	genuinely nonessential additions, not tokens or essential controls.

### Token inventory

New tokens use `--ds-<category>-<role>`. The following suffixes are the exact public
inventory; prepend the category shown in the first column.

| Prefix | Suffixes |
| --- | --- |
| `--ds-color-` | `background`, `surface`, `surface-subtle`, `text`, `muted`, `link`, `link-hover` |
| `--ds-color-` | `action-primary`, `action-primary-hover`, `action-secondary`, `action-secondary-hover`, `on-action`, `commerce-text`, `commerce-muted` |
| `--ds-color-` | `border`, `divider`, `surface-soft`, `selected`, `error`, `success`, `warning`, `focus`, `disabled-background`, `disabled-text`, `disabled-border` |
| `--ds-font-family-` | `body`, `heading` |
| `--ds-font-size-` | `body-m`, `body-s`, `body-xs`, `heading-xxl`, `heading-xl`, `heading-l`, `heading-m`, `heading-s`, `heading-xs` |
| `--ds-font-size-` | `product`, `product-title`, `product-title-compact`, `product-description`, `pdp-title`, `price-card`, `price-detail`, `supporting`, `caption` |
| `--ds-font-weight-` | `normal`, `medium`, `semibold`, `bold` |
| `--ds-line-height-` | `body`, `heading`, `control`, `detail`, `title`, `price` |
| `--ds-space-` | `0`, `1`, `2`, `3`, `4`, `5`, `6`, `8`, `10` (0/4/8/12/16/20/24/32/40px) |
| `--ds-radius-` | `control`, `card`, `pill`, `authored-button` |
| `--ds-shadow-` | `none`, `selected` (existing thumbnail inset treatment, not new elevation) |
| `--ds-container-` | `content`, `pdp` (1200px content width, 1264px PDP border-box width) |
| `--ds-gutter-` | `mobile`, `desktop` (24px/32px) |
| `--ds-focus-` | `width`, `offset`, `offset-compact`, `ring` |
| `--ds-opacity-` | `disabled`, `gallery-disabled` |
| Other | `--ds-letter-spacing`, `--ds-control-height`, `--ds-command-height`, `--ds-checkbox-size`, `--ds-icon-size`, `--ds-nav-height`, `--ds-authored-button-padding` |

Site links stay blue; commerce primary actions stay purple; secondary shared
actions use the existing neutral site colours. Success is green `#15803d`,
error is `#93362c`, and warning is amber `#92400e`: always provide text,
not colour alone. Site/commerce text and surfaces remain separate semantic roles.
Authored buttons retain their 2.4em pill radius; shared controls use 6px/44px, while
48px command height remains available. PDP title/price typography is intentionally
different from card typography. Both existing 2px and 3px focus offsets are retained.

Application text and headings use supplied Roboto weights 400, 500 and 700.
The legacy `semibold` token aliases 700; shared buttons and labels use 500.
Roboto Condensed remains available only for intentionally authored editorial use.
General body is 16px, commerce/controls 14px, supporting text 13px and captions 12px.
Page/PDP titles use `pdp-title` (28px, then 32px at 900px); section headings use
`heading-s` (20px, then 24px). The legacy product-title role remains 20px;
Listing scopes its Grid titles to 18px. Compact titles are 16px, card prices 22px
and detail prices 30px. Legacy heading-size tokens remain available:
`heading-xxl`/`heading-l` map to page titles, `heading-xl`/`heading-m` to section
headings and `heading-xs` to compact titles. Global h1/h2 use page/section roles;
h3 through h6 use 20px/16px/14px/13px without changing semantic heading levels.
Blocks with literal font sizes or weights require a later scoped migration.

Line heights are unitless: `heading` 1.25, product `title` 1.3, `body` 1.5,
`control` 1.4 and `price` 1.2. The retained `detail` token aliases `body`.
Supporting text, captions and ratings reuse `control`; no duplicate role tokens
are needed. Icon/navigation geometry may intentionally keep a line height of 1.

Responsive conventions remain literal
480px (compact details), 600px (intermediate layouts), 900px (desktop interactions)
and 1100px (wide recommendation layout). Do not use `var()` in media thresholds;
keep matching CSS/JavaScript queries consistent within each component. Product
Listing and Filter discovery interactions use 1065px; other layout thresholds
remain unchanged. Do not unify content-specific thresholds without validating the owning block.

### Shared classes

```html
<button type="button" class="ds-button ds-button-primary">Save</button>
<label class="ds-label" for="query">Search</label>
<input class="ds-control" id="query" type="search" placeholder="Search products">
<label><input class="ds-checkbox" type="checkbox"> Available</label>
```

Use `.ds-button` with one colour variant: `.ds-button-primary`,
`.ds-button-secondary`, `.ds-button-outline` or `.ds-button-quiet`. Add
`.ds-button-icon` for a stable square icon control and supply an accessible name.
`.ds-button-command` supplies a 48px minimum height with 8px/16px padding. Standard
buttons use 44px minimum height, 8px/12px padding, a 1px border, 6px radius,
14px/500 typography and an 8px icon gap. Scoped compatibility selectors apply this
same base to existing Product Discovery controls without changing handlers or
turning ordinary content links into buttons. Primary, outline, quiet, selected
and chip variants remain distinct; segmented corners, 44px steppers/navigation
icons, 56px stacked mobile filter groups and 72px gallery thumbnails retain their
intentional geometry. Hero keeps
its contrasting white focus ring; the AI action remains focusable but unavailable.
Use native buttons for commands and anchors for navigation; do not combine shared
classes with legacy `.button` styling. Hover, active, pressed/current, focus,
disabled and busy presentation are provided without adding behaviour.

Use `.ds-control` on inputs, selects and textareas, `.ds-checkbox` on native
checkboxes or radios and `.ds-label` on associated labels. Native choice controls
retain their browser semantics and use a 20px indicator; the generic form choice
row supplies the 44px minimum target. Selects share a chevron with room for its
text, and restore the native arrow in forced colours. Apply `aria-invalid="true"` with
an associated error message. Prefer native `disabled`; `aria-disabled` and
`aria-busy` only style/announce state and do not prevent activation. Consumers must
guard their handlers and provide loading/status feedback without removing labels.
`.ds-focus` adds the shared focus ring; `.ds-visually-hidden` keeps noninteractive
supporting text accessible. Do not use it to conceal focusable controls. Shared
controls respect reduced motion and provide forced-colour focus indicators.

`.ds-panel` provides an opt-in flat panel: surface background, divider border,
8px radius and 16px padding (24px from 900px). It adds no grid, margin or shadow;
existing blocks are not opted in during Stage 1. Reuse `.generic-form-help`,
`.generic-form-error` and the existing error-summary markup inside `.generic-form`
for supporting and validation text; CSS never changes when validation is revealed.
Existing spacing, shape, focus and elevation tokens are retained. Overlay-shadow
consolidation is deferred until the owning overlay styles are migrated.

Keep media dimensions, grids, dropdown/dialog placement, tables, selected-group
visibility, section composition and block lifecycle rules in the owning block.
Existing block overrides still use legacy aliases such as `--product-accent`;
new shared components consume `--ds-*` tokens directly. Aliases declared at the
root do not automatically recompute for a canonical token overridden only below it.
Before introducing a token, identify its reusable semantic purpose, reuse an
existing role where suitable, and document its value, consumers and compatibility
checks here. Do not copy arbitrary block values into global styles or migrate a
block merely because a token now exists. Local `--ds-button-*` properties are
component implementation details, not additional global design tokens.

## Product Discovery foundation (Phase 1)

### Stage 2 visual consistency

Header and Footer align to the shared 1200px content container and 24px/32px
responsive gutters. Hero preserves its gradient and responsive media, using the
page-title, body, radius and spacing tokens. Listing, Filter and Comparison use
Roboto 400/500/700, shared section-heading roles and existing control geometry.
Listing sorting and Filter text/select/checkbox controls reuse `.ds-control`,
`.ds-label` and `.ds-checkbox` rather than duplicate their base presentation.

Listing ratings display only the original numeric value beside an `aria-hidden`
purple star. The containing `role="img"` has one complete `aria-label`, for example
`Rating: 3.53 out of 5`. Reuse `.ds-rating` with `.ds-rating-star` for compact
ratings: inline-flex centring, a 4px gap, medium-weight 13px purple text and a
nonshrinking 14px purple star in both Grid and List.
The decorative star reuses the existing Information/Related star polygon,
without importing another block or adding a JavaScript utility. Grid cards use
row subgrids to align titles, prices, Compare and Add controls across each row,
including wrapping names and optional metadata. List remains a compact layout;
the existing 450px, 900px and 1065px presentation/loading boundaries are unchanged.
Grid product names use 18px and prices 22px; compact List uses 16px. Success feedback
uses the semantic green token; button timing, labels and toast behaviour are unchanged.

The shared toast uses top-aligned grid items, a 24px status/title line and a
top-aligned 24px close glyph inside a minimum 44px target. Its 16px padding, 8px
column gap, 4px title/message gap and control line height keep long messages
within the flexible copy column without stretching the close control. Dismissal,
auto-dismiss, hover/focus handling and action links retain their existing behaviour.

Filter anchored popups, prefix search, alphabetical columns and full-screen mobile
dialog retain their existing mechanisms. Comparison keeps text-only ratings, table
semantics, local scrolling, sticky bar and bottom sheet. Component-specific image
ratios, popup dimensions, navigation glyph geometry and breakpoint values stay local.
No PDP, purchasing flow, data/service/state or authoring migration is included.

### Stage 3 PDP visual consistency

The five PDP blocks now consume the same Roboto weights, unitless line heights,
spacing, colours and control geometry as Listing. Information uses the responsive
28px/32px PDP title and 30px price roles; Information and Related reuse `.ds-rating`
and `.ds-rating-star`, preserving accessible names and meaningful review counts.
Tabs keeps five-star fractional ratings and native star radios, now primary purple,
and adopts `.ds-label`, `.ds-control` and the shared primary review-submit button.
Actions reuses the shared quantity field, label and existing primary/outline
commands; no Buy Now control is currently implemented or introduced.

Gallery and Related navigation use `.ds-button-icon`; Related reuses the existing
arrow SVG. Related cards retain their horizontal carousel and compact 16px titles
and prices, with natural-height title rows above aligned rating/price rows.
Gallery proportions, 72px thumbnails and focus gutters, viewer geometry, local tab
scrolling and the 480px/600px/900px/1100px responsive boundaries remain intentional.
The existing page containers/gutters, selection/pricing pipeline and commerce
actions are unchanged. Stage 4 below refines title placement and variant presentation.

Focused browser checks: `/test/pdp-blocks.html?only=stage4` (`stage3` remains an alias)
run isolated Local and
DummyJSON fixtures sequentially, including long content, typography, breakpoint
boundaries, compact/fractional ratings, review controls, gallery navigation/viewer,
related-card alignment and variant-driven content/price updates. Commerce checks use
isolated fixture storage, not the live cart.

### Stage 4 presentation and responsive PDP

Listing overrides the existing product-title role locally to 18px, leaving legacy
20px consumers in Header and purchasing blocks untouched. Card descriptions use
the 14px commerce role at a 1.5 line height. Grid subgrid gaps are 8px; prices,
Compare and Add remain aligned without fixed title heights or truncation.

Local laptop descriptions come from `data/products.json`, including default and
alternate variant overrides. Those authored strings are now concise, with simple
RAM subtitles/highlights. DummyJSON descriptions come from the provider: description
overrides were removed from the five laptop entries in `data/product-enrichment.json`
so neither default normalization nor later RAM resolution replaces provider copy.
Placeholder/sample merchandising wording was removed; provenance, prices, IDs,
SKUs, stock and specification values are retained. The API-first normalizer and
variant resolver are unchanged.

`watchProductDetail` in the existing shared lifecycle utility coordinates the
presentation only. Below 900px (the actual full-width-gallery boundary), a unique
same-section Information/Gallery pair moves its single title node into a wrapper
immediately before Gallery. A comment anchor restores it on desktop, loading,
unpairing or disconnect. One document media listener shares the existing observer;
no CSS-only reading-order change, duplicate heading, block import or authoring edit
is involved. Standalone blocks and ambiguous pairs are not rearranged.

The same registry selects one demonstration disclosure per section, preferring
Information and retaining Tabs/Actions fallbacks when used independently.
Demonstration provenance remains in the data. Missing-data examples in Q&A/Support
remain explicitly labelled. Specification labels are formatted for display only,
including RAM/SKU; original keys and values are unchanged.

Information uses an 8px stack, 16px commerce/content group spacing and a 24px
description separation. Optional hidden elements contribute no gap. Generic variant
groups render native 44px text swatches with a selected-value legend; no option
prices are rendered, and the main price still uses the existing pricing pipeline.
Reviews use shared form controls/buttons without an outer panel. The summary and
form headings use compact 16px/500 typography beneath Product Details, with a subtle
neutral divider. The form's DOM/tab order is rating stars, name, review text and
Submit. Field labels and the rating legend use `ds-visually-hidden`; placeholders
do not replace accessible names. Inputs/placeholders use 14px/400 text and neutral
borders; field groups use 12px gaps and major groups/button spacing use 16px.
The resizable textarea starts at 96px. Purple 20px stars are centred in native 44px
radio targets; selected/hovered values use cumulative fills without backgrounds
or underlines, and keyboard focus retains its ring. While Reviews is active, the
existing scrolling viewport uses a rounded 4px neutral scrollbar in Chromium and
a native thin scrollbar in Firefox, without changing panel height or scroll input
handling. Validation, submission and rating calculations are unchanged.
Submitted reviews use 14px/500 author names, 14px/400 neutral secondary body text,
and five compact purple 16px rating stars, with the numeric value available only
in the accessible rating description. The overall product summary retains its
visible numeric value without `out of 5`; its accessible description remains complete.
Name/rating and rating/body gaps
are 4px and 8px; neutral separators divide reviews and separate a populated list
from the form. Related cards retain 16px content padding, titles and bold prices,
with 14px purple ratings and 8px grid gaps that preserve wrapped-title alignment.

The thumbnail strip retains 72px images, mobile horizontal swiping and desktop
vertical scrolling. Additional thumbnail arrow controls and their overflow state
were removed. Scrollbars are hidden with the standard `scrollbar-width` property
and a WebKit fallback; native overflow scrolling remains enabled. No custom wheel,
trackpad or touch handling is added.
Arrow/Home/End selection and native focus reveal the selected thumbnail using local
scrolling, without jumping the page; resize observers/listeners clean up on
disconnect. The existing 84px desktop column, main-image proportions, main-image
arrows, dots and enlarged-image behaviour are unchanged.

Focused Listing checks:
`/test/product-listing.html?only=stage4&source=local` and
`/test/product-listing.html?only=stage4&source=dummyjson`. These check 18/14/22px
Grid typography, natural wrapping, aligned prices/Compare/Add controls and compact
List typography without running the remaining Listing suite.

Phase 1 established configuration and contracts without activating the API migration.
Phase 3 Gate 2 now connects normalized services to App State as described below;
blocks, currency formatting, and DA.live authoring retain their existing behavior.

- `scripts/config/product-discovery.js` exports a frozen default configuration:
	the unparameterized DummyJSON endpoint, source USD, Listing default 3, and search
	debounce 300ms. It has no side effects and is not wired into the live blocks.
- `scripts/models/product.d.ts` distinguishes the current nullable-optional
	`CatalogueProduct` from the normalized `Product` with source currency,
	and describes the allowlisted DummyJSON product/envelope fields.
- `scripts/models/currency.d.ts` declares future currency, quote, minor-unit money,
	and discriminated pricing snapshots. Currency codes are USD, INR, EUR, and GBP.
	`CurrencyDefinition` extends `Currency` with readonly display name and symbol.
	Quote `asOf` is a provider observation date;
	`fetchedAt` and `expiresAt` are epoch milliseconds. These declarations implement
	no conversion, fetching, rounding, or caching policy.
- `PricingSnapshot.targetCurrency` identifies the requested display currency in
	every status. It is provider-independent; `ExchangeRate.base` and `.target`
	continue to identify the quoted pair. A ready snapshot requires a quote, while
	non-ready snapshots expose no quote. Pair/target agreement requires future
	runtime validation, not a provider-specific type.
- `scripts/models/product-discovery.d.ts` declares configuration and the intended
	application-state contract using normalized `Product` records. Application
	consumers should not depend on a local or external provider's data format.
	The live store now receives normalized `Product` records from the selected
	adapter. This does not introduce pricing state or expand the Phase 1 checker.
- `scripts/models/services.d.ts` describes current and future product accessors,
	currency-service signatures, and structured failures. `loadProducts()` is the
	canonical catalogue-loading method; `getProductById()` remains the lookup.
	The existing `getAllProducts()` export is retained as a compatibility alias
	delegating to `loadProducts()`, with the same cached data and retry behavior.
	Abstract implementations need not supply that alias. The default service
	contract still returns `CatalogueProduct`; selected adapters implement the
	`NormalizedProductServiceContract` specialization returning `Product`.

TypeScript 5.9.3 is a development-only dependency. The scoped configuration checks
the new configuration and existing Product Service JavaScript through JSDoc,
alongside declarations and `test/product-contracts.ts`. Strict mode,
`allowJs`, `checkJs`, `exactOptionalPropertyTypes`, and `noEmit` provide checking without generating JavaScript,
changing module configuration, or adding a build step. State/block implementations
and vendored EDS scripts are not included in this initial checking scope.
The root `tsconfig.json` extends `tsconfig.product-discovery.json` so editors
automatically discover the same compiler settings and scoped file list as the CLI.
Negative type fixtures use `@ts-expect-error` so weakened contracts fail checking.
Types describe structure; runtime currency, numeric-range, date, and URL validation
is still required when the relevant services are implemented.

Run the type check and complete native Product Discovery suite:

```sh
npm run typecheck:product-discovery
node --experimental-vm-modules --test test/product-discovery-foundation.test.mjs test/product-foundation.test.mjs test/app-state.test.mjs test/product-selectors.test.mjs test/product-normalizer.test.mjs test/product-service-adapters.test.mjs test/product-source-selection.test.mjs test/frankfurter-rate-provider.test.mjs test/currency-rate-cache.test.mjs test/currency-preference-service.test.mjs test/currency-service.test.mjs
```

The new native tests cover immutable defaults and request-free imports. Continue
running all five browser suites documented below and repository lint. Development
declarations, the checker configurations, and test fixtures are excluded from EDS
delivery through `.hlxignore`; declaration references are JSDoc-only, never browser
imports. The labels sheet location remains pending approval. The standalone Frankfurter
provider below defines its own rate endpoint and request timeout.

## Currency Foundation (Gate 1)

`scripts/config/currency.js` exports `supportedCurrencies` and a default frozen configuration.
The supported definitions are USD (US Dollar), INR (Indian Rupee), EUR (Euro), and GBP
(Pound Sterling), each with its display symbol and two fraction digits. Each definition,
the containing array, and the configuration are frozen. USD is both `canonicalCurrency`
and `fallbackCurrency`; `rateCacheDurationMs` is 86400000 (24 hours).

These are configuration values only. Gate 1 adds no Currency Service, cache, conversion,
visitor preference, currency state, or UI. The unchanged Phase 1 checker
also checks this configuration through its import in the existing type fixture.

### Frankfurter Rate Provider (Gate 2)

`scripts/services/frankfurter-rate-provider.js` default-exports
`createFrankfurterRateProvider({ fetchImpl = fetch, now = Date.now } = {})`.
The returned `loadRates()` method requests `https://api.frankfurter.dev/v2/rates` with
base USD and all configured non-USD targets in one request (`quotes=INR,EUR,GBP`).
Each request includes `date=YYYY-MM-DD` derived from the injected clock's current UTC
day, including forced refreshes. Valid earlier observations remain accepted on weekends
and holidays; future observations are still rejected. The backend's trusted adapter
allows the same dated request without broadening its permitted hosts or paths.
Import and construction are request-free. Every call makes a fresh request; concurrent
calls are not deduplicated. USD identity rates are neither requested nor synthesized.

The result is a frozen array of detached frozen `ExchangeRate` records in configured
target order. API `quote` maps to `target`, and `date` maps to `asOf`. The provider validates
complete target coverage, exact currencies, uniqueness, finite positive numeric rates,
and real UTC calendar dates that are not future dates relative to the injected clock.
Each currency retains its own observation date; dates need not agree across the batch.
`provider: 'frankfurter'` identifies the API service, whose default rates are blended from
multiple underlying providers, not rates attributed to ECB or any single central bank.

All records share one `fetchedAt` clock reading after body processing. Their `expiresAt`
is `fetchedAt + rateCacheDurationMs`; the cache wrapper below consumes this metadata,
while the provider itself remains uncached.
The ten-second AbortController timeout covers fetch and body reading and always clears.
Failures reuse `ProductServiceError`: NETWORK_ERROR for transport/timeout, HTTP_ERROR
with HTTP status, INVALID_JSON for JSON reading failures, and INVALID_DATA for malformed,
incomplete, duplicate, unsupported, or invalid rate/date data. No partial batch is returned.
The provider adds no Currency Service, caching, conversion, retries, preferences, state, or UI.

Run `node --test test/frankfurter-rate-provider.test.mjs` for deterministic injected-fetch,
clock, and timer coverage alongside the complete native suite. The Phase 1 checker
configuration remains unchanged; this provider is also checked separately with strict JSDoc.

### In-Memory Rate Cache (Gate 3)

`scripts/services/currency-rate-cache.js` default-exports
`createCurrencyRateCache({ provider, now = Date.now } = {})`, returning `loadRates()`.
Without an injected provider it constructs the Frankfurter provider using the same clock.
The named `currencyRateCache` export is one shared instance for future consumers;
factory-created instances are independent. Imports and construction do not fetch or read time.

The wrapper validates normalized ExchangeRate batches before storing and reusing them:
complete unique configured targets, USD base, Frankfurter service attribution, positive
finite rates, real observation dates, valid timestamps, and the configured 24-hour lifetime.
Future fetchedAt values and already expired records are rejected. Each record retains its
base, target, observation date, and original timestamps. The earliest record expiration
controls batch expiration; `now >= expiresAt` expires it. Reads never extend expiration,
and a calendar-day change alone does not expire a valid batch.

Valid reads reuse the same detached frozen array and records. On a miss or expiration,
concurrent callers receive the exact same in-flight promise. Provider invocation is deferred
until that promise is assigned, so reentrant callers also share it. Failed requests clear
pending state, never populate the cache, and allow a subsequent explicit call to try again.
Malformed newly loaded batches reject with ProductServiceError / INVALID_DATA. Provider
failures pass through unchanged. Invalid retained data is discarded and fetched again;
there is no automatic retry or stale-on-error fallback. Clock rollback or invalid clock
readings invalidate retained data; validation runs again when a pending request settles.

Storage is in-memory only: no localStorage or sessionStorage, persistence, conversion,
formatting, visitor preferences, App State, selectors, or UI integration. Full-page navigation
and reload discard the cache; tabs do not share it. Same-document consumers share only when
they use the same instance. Run `node --test test/currency-rate-cache.test.mjs` for focused
injected-clock/provider coverage alongside the complete native and strict checks.

### Visitor Currency Preference (Gate 4)

`scripts/services/currency-preference-service.js` default-exports
`createCurrencyPreferenceService({ readDefault, getStorage } = {})`, exposing
`getCurrency()`, `setCurrency(code)`, and `clearPreference()`, each returning a CurrencyCode.
Supported codes come exclusively from the existing currency configuration. Imports and
construction do not access metadata or storage, and no product or rate request is made.

Initial selection resolves lazily once per instance: a valid raw code saved under
`product-discovery.currency` in localStorage wins; otherwise exactly one supported
`default-currency` custom metadata value wins; otherwise use `fallbackCurrency` (USD).
The default reader uses `readCustomMetadata('default-currency')`; the storage accessor
lazily accesses `window.localStorage`. Both are injectable for tests.

DA.live custom metadata uses the positional key/value representation, for example:

```html
<meta name="custom-meta-key" content="default-currency">
<meta name="custom-meta-value" content="INR">
```

Codes are exact: no trimming, case conversion, or JSON decoding. Missing, blank,
duplicate, and unsupported metadata fall back; invalid saved values are ignored without
automatic rewriting. Metadata access failures also fall back. Unsupported explicit
selections throw ProductServiceError / INVALID_DATA before any state or storage changes.

Selection is retained in memory. Storage access/read failures behave as no saved preference;
failed writes still select the requested currency for the current session. Clearing resolves
the configured page default once, reuses it thereafter, removes only the owned key, and retains it in memory
even if removal fails. Failed persistence cannot guarantee the choice after reload; an old
saved value may return if removal failed. There is no cross-tab synchronization.

App State owns one instance. Application consumers use `getState().selectedCurrency`,
`setCurrency(code)`, and `clearCurrencyPreference()`, with both commands returning the
frozen state snapshot. The idle snapshot uses the configured fallback without browser reads;
first initialization resolves the preference in the existing loading publication after
assigning the shared promise. Commands also work before initialization, and choices made
before or during loading survive completion, errors, and retries. Same-currency commands
do not publish unnecessary notifications, though persistence is still attempted.

Storage failures never enter the product-loading error state. Filters, sorting, comparison,
product identity, and initialization guarantees are unchanged. No price conversion,
formatting, rate-cache integration, or currency UI is added; authored block formatting
remains unchanged. Run `node --test test/currency-preference-service.test.mjs`, the complete
native suite, the unchanged Phase 1 checker, and a separate strict JSDoc service check.
Listing browser fixtures isolate storage in each iframe without modifying real preferences.

`getSource()` reports `visitor`, `default`, or `fallback`. App State publishes this as
readonly `currencySource`, distinguishing an explicit USD choice from automatic USD fallback.
A provenance change notifies consumers even when the currency code stays the same.

### Currency Service (Gate 5)

`scripts/services/currency-service.js` default-exports
`createCurrencyService({ rateCache = currencyRateCache, now = Date.now } = {})`.
It implements the existing `getRate(base, target)` and `convertAmount(amount, quote)`
contract and adds `formatMoney(money, locale?)`. Imports and construction do not fetch,
read time, metadata, or storage. Tests can inject the existing cache interface and clock.

Only normalized USD major-unit prices are supported as source amounts; USD, INR, EUR,
and GBP targets and fraction digits come from currency configuration. Unsupported codes
and non-USD bases reject with ProductServiceError / INVALID_DATA before any rate request.
No inverse or cross-currency rates are synthesized. The service reuses the shared cache's
validation, deduplication, expiration, and explicit retry policy rather than caching again.

USD requests create a frozen identity quote without contacting the cache. Missing,
malformed, expired, or failed target-rate loads also return a USD identity quote:
`base: 'USD'`, `target: 'USD'`, `rate: 1`, and `provider: 'identity'`. The injected clock
supplies its UTC observation date and fetchedAt; expiry uses the configured duration.
The returned target makes fallback explicit. Do not label fallback values with the
originally requested currency or mutate the visitor's saved preference.

`convertAmount()` accepts a finite nonnegative USD price and a valid, unexpired USD-based
quote, returning separate frozen `Money` with currency, integer minorUnits, and configured
fractionDigits. Original prices and quotes are not mutated. Conversion multiplies the
inputs' shortest decimal representations exactly with BigInt coefficients, then rounds
once to target minor units using decimal half-up rounding. Source USD is not rounded
first. This handles half-cent boundaries such as USD 1.005 becoming 101 USD minor units.
Invalid direct quotes, nonnumeric/negative/nonfinite prices, and results beyond safe
integer minor units throw INVALID_DATA rather than silently producing an amount.

`formatMoney()` validates Money and uses Intl.NumberFormat currency symbols, grouping,
decimal separators, and locale-specific digits. It formats integer BigInt parts plus
the exact fractional remainder, preserving cents even at Number.MAX_SAFE_INTEGER minor
units. The optional locale is an explicit string; omission uses the runtime locale.
Formatting does not fetch or convert again. Invalid Money or locales throw INVALID_DATA.

Example standalone sequence, with caller-provided values:

```js
const currency = createCurrencyService();
const quote = await currency.getRate('USD', selectedCurrency);
const displayAmount = currency.convertAmount(originalUsdPrice, quote);
const displayText = currency.formatMoney(displayAmount, locale);
```

Half-up rounding for nonnegative prices, runtime-default locale, and USD-only bases are
explicit Gate 5 implementation decisions. Gate 6 will supply the selected currency and
page locale and decide how to present fallback. No product integration, App State changes,
preference changes, block edits, or pricing snapshot orchestration are introduced here.
Run `node --test test/currency-service.test.mjs`, all native suites, the unchanged Phase 1
checker, standalone strict JSDoc checking, and scoped lint. Tests use injected rates/time,
plus the real cache wrapper; no live network is required.

### Product Discovery Pricing (Gate 6)

`scripts/services/product-pricing-service.js` default-exports
`createProductPricingService({ store, currencyService, now })`. The discovery context
owns one coordinator per section/group; matching Listing and Comparison consume the
same immutable `ProductPricingSnapshot`, never retrieve rates or convert independently.
App State retains normalized source USD products and currency preference/provenance only.

The coordinator exposes `subscribe(listener)` (immediate delivery and unsubscribe),
`getSnapshot()`, `setAuthoredCurrency(codeOrNull)`, `formatPrice(id, locale?)`, and
`formatUsd(amount, locale?)`. The last two return formatted text or null when unavailable.
The `ProductPricingServiceContract` declares the API consumed by all three blocks.

Every pricing registration owns its subscription independently, including identical
callbacks. Initial and subsequent deliveries isolate synchronous exceptions and returned
Promise rejections with guarded, value-free diagnostics. A failed initial callback still
receives an accessible cleanup handle; first/last-consumer resource ownership is unchanged.

Explicit visitor preferences, including saved or explicitly selected USD, take precedence.
A valid page `default-currency` is next. When neither exists, the unique matching Listing's
supported authored `Currency` is the group default. Missing, invalid, unsupported, or
ambiguous authored defaults use USD. Clearing a preference restores the cached page
default, or the authored group default when page metadata falls back.

Each update obtains one quote through Gate 5 and converts the full catalogue into a
separate frozen ID-to-Money map. Original USD prices and references are never mutated.
The requested currency is `targetCurrency`; the actual display currency is `quote.target`.
Unavailable rates produce one consistent all-USD snapshot without rewriting preference.
Loading clears old amounts and displays `Loading price...`; conversion errors clear the
whole map and display `Price unavailable`, never a partially converted catalogue.

Filtering and price sorting always use canonical USD prices. Minimum/maximum inputs,
the authored price legend, and active threshold chips explicitly say USD. Threshold
formatting uses the coordinator's USD identity quote, never the selected display currency.
Changing display currency does not reset pagination, filters, ordering, or comparison IDs.

Revision checks discard stale asynchronous responses. Last-consumer unsubscribe disconnects
the store and invalidates pending work; redecoration reconnects to current state. There is
no background refresh timer: an expired snapshot refreshes on the next relevant store update.
Conversion, rounding, currency formatting, cache, and rate fallback remain owned by Gate 5
and its existing cache/provider. No currency selector UI or Gate 7 behavior is added.

Validation from the repository root:

```sh
node --experimental-vm-modules --test test/product-pricing-service.test.mjs test/product-selectors.test.mjs test/app-state.test.mjs test/currency-preference-service.test.mjs
node --experimental-vm-modules --test test/*.test.mjs
npm run typecheck:product-discovery
npx --no-install tsc --allowJs --checkJs --noEmit --strict --exactOptionalPropertyTypes --target ES2022 --module ESNext --moduleResolution Bundler --lib ES2022,DOM scripts/services/product-pricing-service.js scripts/services/currency-preference-service.js scripts/services/currency-service.js
```

Run all six source-specific Product Discovery browser URLs below, plus Hero and AI
Recommendation. Comparison uses one native table at every width, with product-only
columns and horizontal scrolling confined to its named region. Verify spanning section
and specification labels, retained DOM/focus through resizing, and no page overflow.
Keep responsive assertions;
use a standalone browser when a hidden integrated-browser page suspends iframe animation
frames/media-query events. Fixtures mock both product and Frankfurter responses, not
conversion or pricing behavior. Live provider availability, published media, and EDS
CSP/CORS still require deployment verification.

### PDP Foundation: Contracts and Navigation (Gate 1)

`scripts/models/commerce.d.ts` defines readonly `CartEntry`, `CommerceState`, and
`PersistedCommerce`. Cart lines contain only product IDs and quantities; wishlist
entries are IDs. The persistence contract adds literal version 1 and source `local`
or `dummyjson`, never product objects, prices, browser/storage types, or UI state.
These are declarations only; runtime quantity validation and persistence are deferred.

`scripts/models/product-detail.d.ts` defines discriminated `ProductRouteSelection`
and `ProductDetailSnapshot`, reusing normalized Product, ProductDiscoveryState,
ProductPricingSnapshot, and ServiceFailure. Ready snapshots require a selected route
and product; loading, missing-id, invalid-id, not-found, and loading-error states expose no product.
`ProductDetailContext` declares snapshot access, subscription/unsubscribe, and async
retry; no context implementation or App State extension is introduced in this gate.

`scripts/utils/product-navigation.js` now exports `buildProductUrl(productId, source)`
and `readProductRoute(url)`. Gate 4 source review replaces the original ID-only contract:
the builder returns `/product?productId=...&source=local` or `source=dummyjson` using
URL APIs and throws TypeError for invalid IDs or sources. IDs remain exact opaque strings, including
leading zeros and encoded special characters. Parsing accepts HTTP(S) URL objects,
absolute HTTP(S) strings, and root-relative URLs. Frozen results are `{ status:
'selected', productId, source }`, `{ status: 'missing', productId: null }`, or `{ status:
'invalid', productId: null }`. Empty/padded/duplicate IDs, malformed inputs, wrong
paths, unsupported protocols, missing/invalid/duplicate source on selected routes,
and extra query parameters are invalid. Legacy ID-only selected routes are invalid. Fragments
do not affect selection. The utility never reads browser globals, fetches, or navigates.

Run `node --test test/product-navigation.test.mjs`, the existing strict Product
Discovery checker (including new assertions in `test/product-contracts.ts`), standalone
strict JSDoc checking, scoped lint, and `git diff --check`. App State, Listing links,
persistence, the authored `/product` document, and all five PDP blocks were deferred in Gate 1.

### PDP Foundation: Commerce Persistence (Gate 2)

`scripts/services/commerce-persistence-service.js` default-exports
`createCommercePersistenceService({ getStorage } = {})`. Construction/import never
access browser storage or fetch. The default accessor lazily reads `window.localStorage`;
tests inject only `getItem`/`setItem`. No commerce state or catalogue is held by the service.

The synchronous `CommercePersistenceServiceContract` exposes `read(source)` and
`write(source, persistedCommerce)`. Sources are exact `local` or `dummyjson`, using only
`product-discovery.commerce.v1.local` or `product-discovery.commerce.v1.dummyjson` respectively.
The write argument is the complete Gate 1 version-1, source-scoped payload, not bare state.

Read results are frozen `{ status: 'success', data: PersistedCommerce }`,
`{ status: 'empty', data: null }` for a missing key, or `{ status, data: null }` for
`invalid-data`, `storage-unavailable`, or `storage-error`. A stored valid empty payload
is success, not missing. Write results are frozen `{ status }` with success or the same
three failure statuses. Unavailable storage includes accessor exceptions/null/undefined;
getItem/setItem exceptions are storage-error. Parsing, validation, and serialization
failures are invalid-data. No storage exception or stored content is logged or propagated.

Validate exact fields, version 1, matching source, dense cart/wishlist arrays, exact
nonempty unpadded string IDs, positive safe-integer quantities, and uniqueness within
each array. Reject unsupported fields rather than discarding them; never clamp quantities.
Serialize a validated detached payload; successful reads return deeply frozen detached
data. Supplied objects stay untouched. Every read consults storage; no successful/failed
read or write creates an in-memory commerce cache. Reads never write or repair data,
including unsupported versions. Catalogue membership, stock, and reconciliation remain
App State responsibilities for a later gate; App State and blocks are unchanged here.

Run `node --test test/commerce-persistence-service.test.mjs`, the existing strict checker
with persistence contract assertions, scoped lint, and `git diff --check`.

### PDP Foundation: App State Commerce (Gate 3)

The existing `scripts/state/app-state.js` is the only commerce state owner.
Every frozen snapshot includes initially empty readonly `cart` and `wishlistIds`,
reusing `CommerceState` and `CartEntry`. Cart entries and both collections are frozen.
There is no second store, product catalogue, subscription API or persistence integration.
Gate 6 Stage A adds persistence integration below without changing these command contracts.

All commands return the resulting frozen App State snapshot:

- `addToCart(productId, quantity)` adds a line or merges into its existing quantity.
- `setCartQuantity(productId, quantity)` updates an existing line; absent lines reject.
- `removeFromCart(productId)` explicitly removes a line; absent known IDs are no-ops.
- `clearCart()` empties only the cart.
- `setWishlistSelected(productId, selected)` adds/removes a known ID without duplicates.
- `clearWishlist()` empties only the wishlist.

Product commands require a ready catalogue and exact known unpadded string IDs.
Quantities must be positive safe integers, including safe merged totals; zero is not
removal. Validation throws existing-style TypeError, RangeError or readiness Error
without publishing partial changes. No-op commands preserve snapshot identity and
do not notify. Clears work without readiness, matching `clearComparison()`.

Known normalized numeric stock limits apply to additions, merged totals and updates;
explicitly unavailable products reject. When stock is undefined, positive safe-integer
quantities and safe merged totals are allowed if the product is not explicitly unavailable.
Unknown stock means no numeric constraint is available to enforce, not confirmed unlimited
inventory. Wishlist and explicit removal/clearing do not need stock. No limits are fabricated
or clamped, and descriptive minimum-order specifications are not interpreted as purchase rules.

Filters, sorting, comparison and currency updates preserve commerce state. The resolver
locks the catalogue source per page lifecycle; ready `initialize()` calls return current
state without reloading or switching sources. Failed initial loads retry the same selected
service and cannot accept product commands before readiness. No runtime catalogue-switch
or reconciliation API is added; a new page lifecycle starts empty. Browser storage
restoration/writes, Listing/PDP UI and navigation integration remain deferred.

Run `node --experimental-vm-modules --test --test-name-pattern=commerce test/app-state.test.mjs`,
the complete App State and native suites, the unchanged strict checker with commerce
snapshot assertions, scoped ESLint, diagnostics and `git diff --check`.

### App State Commerce Persistence (Gate 6 Stage A)

App State owns one lazy instance of the existing commerce persistence service. After
the selected catalogue loads, it reads only the locked resolver source's version-1
key and reconciles IDs against that complete normalized catalogue. Catalogue readiness,
cart, wishlist and read diagnostics publish together in one coherent frozen snapshot.
Repeated/concurrent initialization does not repeat hydration or add subscriptions.

Structurally invalid, unsupported or wrong-source payloads restore neither collection.
For valid payloads, unknown cart/wishlist IDs are removed; unavailable, zero-stock and
over-stock cart lines are dropped without clamping. Valid quantities and opaque IDs are
preserved. Unknown stock does not mean zero; known unavailable products remain eligible
for wishlist restoration. Reading/reconciliation alone does not rewrite stored data.

Explicit cart/wishlist clears before hydration record intent for their own collection,
even when the initial empty snapshot makes the command a no-op. Loading, synchronous
storage reads and failed catalogue loads/retries cannot undo that intent. If restoration
would revive explicitly cleared entries, the reconciled cleared snapshot is written once.
Other product commands retain their existing readiness requirement.

All six commerce commands automatically persist successful changed snapshots, using
only version, source, cart IDs/quantities and wishlist IDs. No-op/invalid commands and
unrelated State updates do not write. Writes happen before subscriber notification, so
reentrant commands cannot be followed by a stale outer write. Command return values
and immutable snapshots are unchanged; no independent commerce subscriptions/cache exist.

`getState().commercePersistence` is frozen diagnostics with separate `readStatus` and
`writeStatus`. Both start at `idle`; read retains `success`, `empty`, `invalid-data`,
`storage-unavailable` or `storage-error`. Write retains `idle` until an attempted save,
then the existing write result. Failed writes preserve successful in-memory changes and
do not affect catalogue `status`/`error`; the next changed commerce command retries saving.
No-op commands do not retry. Unreadable/invalid data is not automatically repaired or
rehydrated in that lifecycle. Failed saves can leave older data to reappear after reload.

No cross-tab synchronization, migration, source switching, server persistence, variants
or Product Actions UI are introduced. Gallery, Information, navigation and DA.live are
unchanged. Stage B remains a separate approval.

Run the App State, selector and persistence-service native suites, strict product contract
check, scoped ESLint and existing native/browser regressions. State VM fixtures inject
isolated storage through the real existing persistence service; tests cover fresh page
lifecycles without using visitor storage.

### PDP Foundation: Detail Context and Listing Links (Gate 4)

`scripts/controllers/product-detail-context.js` default-exports
`createProductDetailContext({ store, pricing, readSource, url })`. Supply existing App State
(including `getProductSourceSelection()` and `resolveProductSourceSelection()`),
Product Pricing Service, and a synchronous
metadata reader; the factory never creates services or catalogues. The shared owner
supplies `readSource: () => readProductSource(doc)` from the existing metadata layer.
The URL defaults to the current location and is parsed once with `readProductRoute()`.

Application consumers obtain the shared context through `getProductDetailContext()`
from `scripts/controllers/product-discovery-context.js`. That existing owner caches one
context per document and supplies its existing document/default-group pricing service.
`getDiscoveryPricing(section = document, group = 'default')` exposes the same existing
section/group coordinator when a consumer needs its pricing API. PDP consumers must
share the document context, not create a context or pricing service per block.
Document/default PDP pricing is independent of Listing section/group pricing; it does
not automatically inherit a Listing instance's authored default or coordinator identity.

The context exposes `getSnapshot()`, `subscribe(listener)` returning unsubscribe,
and `retry()` returning a snapshot promise. Construction/getSnapshot do not initialize
or connect underlying subscriptions. Before connecting, the first selected-route subscriber
calls `resolveProductSourceSelection()` on the existing State resolver without loading products,
and requires its explicit locked source to match the URL token. A mismatch or selection
failure yields `loading-error` before subscriptions, `initialize()`, or any product request.
Metadata changes between context creation and subscription cannot start a different catalogue
request. The first valid subscriber connects once to App State
and pricing and initializes only an idle selected catalogue with valid source metadata.
Additional consumers share
those subscriptions. The last unsubscribe releases both; reconnection uses current
snapshots and ready catalogues without refetching. Subscriber exceptions are isolated,
unchanged reference snapshots are suppressed, and reentrant mutations do not deliver
stale snapshots. The existing pricing coordinator retains its own shared State subscription
while active; the detail context does not replace that established lifecycle.

Missing/invalid routes produce `missing-id`/`invalid-id` without product loading.
Selected routes produce `loading` for idle/loading State, `loading-error` with the existing
State ServiceFailure after failure, or `ready`/`not-found` after exact normalized ID lookup.
Before lookup, selected routes require exactly one explicit `product-source` value matching
the URL token and the resolver's locked explicit source. Missing, invalid, duplicate,
mismatched metadata, implicit local fallback, or a ready store without recorded source
yield `loading-error` with `INVALID_DATA` and no product. Known-invalid metadata prevents
subscriptions and initialization. Metadata is read once; configuration correction requires
a fresh page lifecycle. Retry cannot bypass source validation or select another catalogue.
Ready products are catalogue references, not copies. Every frozen snapshot contains
the current App State and the existing pricing snapshot; pricing status remains separate
from product readiness. No price calculation or product mutation occurs in the context.
`retry()` establishes and validates the same locked source before delegating to existing
`initialize()`, exposing failures through snapshots;
it adds no retry API, ready-catalogue refresh or automatic error retry.

Listing product headings now contain ordinary anchors generated exclusively with
`buildProductUrl(product.id, getProductSourceSelection().source)`, using only the resolver's
recorded identity, not rereading Listing metadata. Layout, heading text, focus styling and separate comparison
controls remain intact; no navigation interception or router is introduced. No related
product-card implementation exists yet. Gate 4 added no PDP blocks and changed no DA.live documents.

A blank `/product` page can consume this lazy API without blocks; no eager page bootstrap
was added. Obtain `getProductDetailContext()` and subscribe to start existing App State
initialization; a truly blank page with no consumer remains idle. Full-page navigation
creates a new App State/source lock. The source token is a consistency assertion, never
a catalogue selector or fallback. Generated Listing links fail closed against a different
PDP source even when IDs overlap. It is not authenticated provenance: a manually edited
token is checked against the configured catalogue, not a historical navigation origin.

Run native detail-context/navigation tests, the full native suite, the unchanged strict
checker with live-factory contract assertions, standalone strict context checking, scoped
JavaScript/CSS lint, diagnostics and diff hygiene. Run Listing/Filter/Comparison browser
suites with both sources. Click/direct-load/reload checks can use a mocked block-free local
document; these do not verify published DA.live metadata, code deployment or content.

### PDP Blocks: Gallery and Information (Gate 5)

The independently placeable `product-image-gallery` and `product-information` blocks
consume the approved shared document detail context. Neither creates a catalogue,
resolver, State store or pricing service. No eager page bootstrap, router, authentication,
backend or DA.live content changes are introduced. Product Details Tabs, Product Action
and Related Products remain deferred; commerce persistence and commands are unchanged.

Author separate one-column tables with these headers. A blank data row is sufficient:

```markdown
| Product Image Gallery |
| --- |
| |

| Product Information |
| --- |
| |
```

Optional introduction rows retain their existing headings, rich text, links and other
nodes. There are no required data/configuration rows, ID rows, duplicate catalogue data,
authored price/currency rows or supported variants. Unknown rows remain introduction
content rather than being silently consumed. Information uses an `h1` for the product
name without an authored heading, or the next heading level after its introduction
(capped at `h6`). The page's normal section/layout authoring controls block placement;
neither production block rearranges the other.

The page URL must satisfy Gate 4's `/product?productId=...&source=local` or
`source=dummyjson` contract, with one explicit matching `product-source` custom metadata
value. A selected valid consumer lazily initializes the existing State; both blocks
share the same product reference, request and document/default pricing coordinator.
Source tokens never switch catalogues. Missing, invalid, not-found, loading and
loading-error states are announced without fabricated product content. Loading errors
offer explicit delegated retry; invalid source configuration still requires a new page
lifecycle, not repeated retries.

- Gallery uses normalized `image` followed by `images`, removing duplicate URLs and
	blanks locally. Local products currently supply at most one image; API products may
	supply several. Images are contained in a stable 4:3 area, capped at 720px wide.
	PDP Redesign Gate 2 places thumbnails vertically beside the image from 900px and
	in a locally scrolling horizontal strip below it on smaller screens. Overlaid
	previous/next controls, thumbnails and selectable position dots appear only for
	multiple images; arrows stop at the first/last image. Thumbnail buttons support
	native activation plus Left/Right/Up/Down/Home/End keys, visible focus and selected
	state. Image selection remains instance-local across State/pricing updates.
	Missing/broken media has a fallback without another product request. Expand is
	enabled only for a loaded image and opens an accessible native modal dialog with
	a named Close control and Escape support. Native modal behavior contains focus;
	closing returns focus to Expand when still connected and restores prior scrolling.
	Removal/redecoration closes the viewer and aborts its listeners and image callbacks;
	reattached blocks reconnect without resetting selection or fetching products again.
	No zoom, pan, 360 viewer or decorative 360 control is implemented. The current
	data has no real 360 frame assets; a future frame viewer requires separate approval.
- Information displays the normalized name, optional brand/category/description,
	and supplied positive discount percentage. Purchase availability belongs exclusively
	to Product Actions. PDP Redesign Gate 3 adds
	optional badge/subtitle, supplied rating and explicit review count (including zero),
	at most four summaries supplied by optional `specificationHighlights` (with legacy
	`specificationHighlightKeys` fallback), and
	at most three supplied `highlights` bullets, preserving supplied order. Absent groups
	stay hidden; neither descriptions nor arbitrary specifications become highlights.
	The visual refinement places an icon-led summary band directly after the price group,
	followed by green-checked feature bullets. Structured entries render their authored
	key, icon identifier, label and value verbatim; no specifications or labels are generated.
	Decorative inline SVGs cover processor/CPU,
	RAM/memory, storage, display, convertible form and hinge keys; other configured keys
	use a neutral information icon. Legacy keys still resolve supplied values and retain
	the original key as label. Structured entries also support battery and shield-check icons.
	The local container width selects four/two/one equal columns with subtle separators,
	without changing PDP composition. Icons are purple and features use green check circles.
	The **Write a Review** button now opens the matching Product Tabs review form on-page.
	If no matching connected Tabs instance exists, it reports that the form is unavailable.
	Sample review-array lengths never become genuine review counts. Demonstration
	merchandising is visibly disclosed and its supplied count explicitly labeled as demo.
	Because provenance is aggregate rather than field-level, demonstration provenance
	conservatively excludes all original/savings comparisons.
	Current prices still come only from shared `formatPrice()`, independently
	loading/unavailable with a truthful currency-fallback notice. Genuine supplied
	`originalPrice` can appear struck through with savings only when current pricing is
	available, the actual display quote is USD, and shared `formatUsd()` can format both
	amounts. Other currencies, unavailable pricing, equal originals and rounded-zero savings
	hide comparisons. Discount percentages never reconstruct originals; source prices,
	visitor/page currency precedence and shared service ownership are unchanged.
- `scripts/utils/product-detail-block.js` exports `watchProductDetail(block, render)`.
	It returns idempotent `connect()`/`disconnect()` and delegated `retry()`. One shared
	removal observer per document unsubscribes detached consumers and stops after the
	last one. Reattaching and redecorating reconnects without refetching a ready catalogue.
	`productDetailMessage(snapshot)` supplies safe common non-ready status text.

Run `/test/pdp-blocks.html` over local HTTP for isolated, boundary-mocked browser tests
using the real adapters, resolver, State and pricing. They cover each block alone and
both together, both sources, all detail statuses, optional data, safe text, media failure,
keyboard/focus, currency loading/error/fallback, one request, redecoration and cleanup.
The keyboard case deliberately uses a visible iframe so native focus is possible.
Use `/test/pdp-blocks.html?only=product-image-gallery` for focused gallery coverage
across both sources, including dots, native dialog keys/focus, independent instances,
failure states, removal/redecoration and overflow at 320, 360, 768, 900, 1100, 1280
and 1440px. Native keyboard cases require the existing Playwright `pressPDPKey`
binding; manual runs explicitly report unavailable keyboard checks as skipped.
Use `/test/pdp-blocks.html?only=product-information` for focused Information checks:
supplied/missing/zero values, demo disclosure, limited summaries/features, safe long text,
USD-only comparisons and fallback, stable nodes/focus, independent instances and
retry-listener cleanup/reconnection. The native keyboard binding also checks the
unavailable review affordance. Journey assertions retain all Gallery/commerce checks
and verify truthful Information content and desktop/mobile overflow/overlap.
Use `/test/pdp-blocks.html?only=product-actions` for focused quantity/cart/wishlist,
exclusive stock ownership, supplied-policy precedence, unavailable states and native keys.
Continue the full native suite, unchanged strict checker, scoped JS/CSS lint, diagnostics
and existing browser regressions. Check actual media, screenshots, long text and overflow
at mobile/tablet/desktop sizes before publishing.

For a local review against the real API, open
`/test/pdp-blocks.html?preview&source=dummyjson` (optional `&productId=...`). The review
fixture uses EDS-shaped wrappers and the production section-layout CSS, while isolating
preference storage. Pricing rules are unchanged. `source=local` previews the
local catalogue; its sample product media is not bundled locally. This fixture and its
temporary test-route simulation do not verify DA.live authoring, deployed code or live
page metadata. The fixture does not change published content.

### PDP Block: Product Actions (Gate 6 Stage B)

Author an independently placeable one-column table; a blank data row is sufficient:

```markdown
| Product Actions |
| --- |
| |
```

Optional introduction rows preserve their existing nodes. No product IDs, prices,
currencies, variants or configuration rows are authored in the block. The normal EDS
block loader loads `blocks/product-actions/product-actions.js` and its scoped CSS;
no bootstrap or registration changes are required. Use the existing explicit matching
PDP route/source metadata contract. The block does not alter other blocks' placement.

Quantity starts at one and remains instance-local until Add to Cart. Native numeric
input and decrease/increase buttons require positive safe integers. Known stock is
checked against the quantity already in the shared cart, not just the current draft;
unknown stock permits safe quantities without inventing inventory. Drafts are never
silently clamped after shared updates. Zero/unavailable stock disables cart controls,
not wishlist. Missing pricing does not introduce a new purchase restriction.

Actions is the sole owner of purchase availability, immediately below quantity and near
Add to Cart. Numeric inventory is shown only when supplied; a cart reaching its remaining
capacity does not change the product to out of stock. Unknown availability is explicit.
Supplied `delivery.text`, `warranty` and `returnPolicy` render below the commands, with
missing rows omitted and wording unchanged. Truck, shield and return icons accompany values;
category labels are visually hidden semantic `dt` elements, not visible headings.
These are qualified supplied/demo information,
not independently verified store promises. No delivery dates are calculated and no policy
or inventory is manufactured. Information no longer renders an availability row.

Add to Cart calls existing `addToCart(id, quantity)` with merge semantics. Wishlist
calls existing `setWishlistSelected(id, selected)` and reflects membership with button
text and `aria-pressed`. Shared snapshots update cart counts, membership and capacity
without replacing controls or resetting another instance's draft. Blocks share the
existing document context, pricing and catalogue; they do not calculate/store prices,
access storage directly or introduce a commerce store. Stage A persists commands.

Success feedback uses an atomic polite status region; quantity/command errors use an
alert region linked to the input. Controls have accessible names, visible focus and
44px minimum targets. Native Enter/Space and numeric arrow keys work; keyboard stepper
boundaries retain focus on the input, and cart-capacity exhaustion moves focused action
controls to the still-available wishlist button. Other PDP statuses disable/hide the
form and announce safe status text, with delegated explicit loading-error retry.

Storage failure does not turn in-memory success into an action error. A brief session-only
notice accompanies failed saves without exposing diagnostic codes. Decoration is
idempotent; removal releases the instance's subscription and redecoration reconnects
current State without another catalogue request. Native keyboard tests require the
Playwright `pressPDPKey` binding; ordinary browser runs explicitly report those skips.

The existing `/test/pdp-blocks.html` browser runner includes Actions coverage. The local
API preview shows all five blocks using production section-layout CSS and fixture-only
isolated storage. Check desktop/tablet/mobile screenshots and the existing native,
contract, JS/CSS lint and browser regressions. This does not verify published DA.live
content. Buy Now and variants are not introduced.

### PDP Block: Product Tabs / Details (Gate 7)

Author an independently placeable one-column block; a blank row is sufficient:

```markdown
| Product Tabs |
| --- |
| |
```

Optional introduction rows preserve their headings, rich text and links. Do not
author product IDs, prices, specification records or configuration rows. Use the
existing matching PDP route and explicit source metadata. Normal EDS block loading
requires no registration or bootstrap changes; DA.live content is not changed here.

The five always-visible tabs are Overview, Specifications, Reviews, Q&A and Support.
Overview is initially selected. Arrow Left/Right and Home/End move focus without
selection; native Enter/Space activate. Each instance has unique tab/panel IDs,
roving tabindex and independent selection. Tab moves into the active panel and its
controls. Navigation stays outside a single bounded scroll viewport (at most 36rem
or 60dvh including padding); tab activation resets scroll, without trapping wheel,
touch or keyboard input at scroll boundaries.

Overview reuses description/brand/category. Specifications retains the supplied
definition list, never merges the illustrative highlight band. Missing Overview or
specifications use clearly labelled Demo data. Reviews omit demonstration-marked entries
and generated examples. Aggregate demonstration provenance also excludes supplied review
entries conservatively. Eligible supplied and locally saved entries share a presentation:
bold name, stars and review text, without provenance labels or separate counts. An empty
list says exactly "No reviews yet." The unchanged product rating appears as stars and
its numerical value, followed immediately by the form and then the review list.
Q&A uses supplied entries or
Example Q&A and marks unanswered questions honestly. Support reuses supplied policies,
text and validated links; each missing text group has Example support information
that explicitly is not a seller commitment. Aggregate demonstration provenance is
conservatively disclosed; provider origin is not independent verification.

Local arbitrary specification labels and values are displayed as supplied, skipping
blank keys or values. DummyJSON details use the adapter's existing mapped SKU,
warranty, shipping, return policy and minimum order quantity. They are descriptive
fields, not additional inventory or purchase rules. Product strings are rendered as
text, never interpreted as HTML. Long labels/values wrap; narrow screens stack each
term above its value using the existing product styling tokens.

The block uses the existing shared PDP snapshot and `watchProductDetail`, with no
additional product requests or commerce/pricing logic. Out-of-stock products retain
their details. Other PDP statuses use the shared messages and explicit delegated
retry. Unrelated cart, wishlist, pricing and persistence updates preserve the section
and detail nodes. Independent instances have unique heading IDs. The helper's optional
`onDisconnect` callback aborts the block's retry listener; explicit redecoration safely
rebinds one listener and reconnects the shared subscription.

The local review form requires a name (100 characters maximum), integer rating 1–5
and review text (5000 characters maximum). Five named native radio stars support click,
tap, arrow keys and Space, with visible selection/focus and no initial rating selection.
Only successful browser persistence clears the draft and adds a review. Failures retain
all draft fields, including the selected star. Feedback distinguishes the 200-review limit,
invalid saved data and unavailable/blocked storage; corrupt data is never overwritten.
Up to 200 local reviews are retained
per source/product, without changing normalized ratings, reviewCount or commerce.
Storage is browser/origin-local, not authenticated, synchronized or sent to a backend.
Concurrent writes from separate browser tabs are not transactional.

`scripts/services/product-review-storage.js` lazily reads/writes localStorage key
`product-discovery.reviews.v1.<source>.<encodeURIComponent(productId)>`, with payload:

```json
{"version":1,"source":"local","productId":"P001","reviews":[{"name":"Example author","rating":4,"text":"Example local review"}]}
```

Reads/submissions validate the exact envelope and entry shapes, scope, lengths and rating.
Stored/submitted text always uses textContent. Reviews are separate from cart/wishlist.
`scripts/utils/product-review-navigation.js` registers connected instance callbacks, not
product/review state. Write a Review matches source and product ID, preferring the same
EDS section and choosing the first match in DOM order, including for the outside-section
fallback. Removal/reconnection/redecoration does not change this ordering. It activates Reviews, scrolls the form
into view and focuses its heading. Successful submissions refresh matching instances;
storage events refresh other open documents. Teardown unregisters callbacks/listeners.

The existing PDP runner includes both-source Details coverage and passes representative
raw DummyJSON fields through the real adapter/normalizer. Focused runs use
`/test/pdp-blocks.html?only=product-tabs&source=local` or `source=dummyjson`. Native retry
Enter/Space and native radio-key tests require the existing `pressPDPKey` binding. Responsive checks cover
320/360/768/900/1100/1280/1440px, long text, and 2x CSS zoom; browser-toolbar zoom remains a
separate manual check. Local fixtures and API previews do not verify DA.live publishing.
Run `node --test test/product-review-storage.test.mjs` for review persistence and navigation
scope checks. The production-loader journey also saves/restores reviews across reload,
checks product isolation, and exercises native manual tab activation and form focus.

### PDP Block: Related Products (Gate 8)

Author an independently placeable one-column block; a blank row is sufficient:

```markdown
| Related Products |
| --- |
| |
```

Optional headings, rich introduction text and links retain their nodes. Without an
authored heading the block supplies "You May Also Like". No count, currency, product
ID or data rows are configured. The block explicitly requests up to six products;
the shared selector's default remains three. Standard EDS loading
requires no bootstrap changes and no DA.live document has been modified.

The pure `selectRelatedProducts(product, catalogue, limit = 3)` helper in
`scripts/selectors/related-product-selectors.js` compares trimmed, case-insensitive
exact categories, excludes the current exact ID, and preserves catalogue order and
original references. Missing categories produce no matches; fewer matches are shown
without unrelated backfill. Brand, price and availability do not affect matching.
Invalid product/catalogue arguments or nonnumeric limits throw TypeError; negative,
fractional or unsafe limits throw RangeError. A zero limit returns an empty array.

Cards display supplied images with missing/broken-media fallbacks, linked names,
supplied numeric ratings (including zero), and shared formatted prices. Missing
ratings are omitted; review counts are not displayed or inferred from sample reviews.
Unavailable products remain eligible, including when the current product is out of
stock. Text is never interpreted as HTML. Media retains its stable 4:3 aspect ratio.

The scroll-snap carousel shows two cards at tablet/desktop widths (600px and above)
and one below 600px. Labelled previous/next buttons beside the heading advance by
two or one respectively, disable at the ends, and hide when all matches fit. Mobile
supports native touch scrolling. There is no autoplay, wrapping or unrelated backfill.
Odd final pages retain the normal card width. Offscreen cards are inert and their
links leave the tab order; a polite status announces the visible product range.
Native buttons support Enter/Space and visible focus, have 44px touch targets, and
respect reduced-motion preferences. There are no comparison controls, filters or sorting.

Links use only `buildProductUrl(candidate.id, source)` and the locked source identity:
`/product?productId=<encoded-id>&source=local|dummyjson`. Opaque IDs, including internal
spaces and reserved characters, round-trip without numeric coercion. No `id` alias
or navigation interception is introduced.

The existing PDP snapshot provides both current product and full catalogue. Matching
only recomputes when either reference changes, independently of Listing filters.
Prices use the existing document/default coordinator; currency updates change price
text and truthful fallback notices without replacing cards, focused links or carousel
position. Product/catalogue changes reset the carousel; resizing reconciles its page
and keeps a focused product visible. Shared
messages handle non-ready states with delegated explicit retry. Empty matches show
"No related products found." The existing disconnect hook aborts block-owned retry
and media/scroll/resize listeners, its resize observer and pending scroll timer.
Explicit redecoration reconnects once and reconciles images that
finished loading while detached, without another catalogue request.

Run `node --test test/related-product-selectors.test.mjs` for pure selector coverage.
The existing PDP browser runner covers both actual normalization paths, optional/safe
content, correct source-specific links, pricing, media, statuses, multiple instances,
cleanup, native keys, paging, odd/fewer matches, standalone/combined layouts,
responsive sizes, reduced motion, native touch and retained nodes/focus. Focused URLs use
`/test/pdp-blocks.html?only=related-products&source=local` or `source=dummyjson`.
Native keyboard tests require the existing `pressPDPKey` binding; native touch tests
require `swipePDPCarousel`, which dispatches a real touch drag over the visible fixture
track. The runner reports explicit skips when either binding is absent. Verify 320/768/1280px screenshots,
long text and zoom alongside the existing native, contract, lint and browser regressions.
The API preview now shows all five PDP blocks; mock/preview evidence does not establish
DA.live publishing or live page metadata.

### Production-Loader Local Journeys (Integration Step 3A)

`test/pdp-journey.mjs` exports `runPDPJourney(browser, { origin })` and can run
directly using an existing Playwright installation and installed Microsoft Edge:

```sh
node test/pdp-journey.mjs /absolute/path/to/existing/node_modules/playwright
```

Serve this repository at `http://localhost:4173` first. The exported driver also
accepts a different HTTP origin. No dependency installation or package changes
are needed. The CLI reports source results, document checks, request counts and
browser errors; the exported function also returns each document's status/count.

The two `test/pdp-journey-*.html` fixtures contain undecorated EDS rows and load
the unchanged `/scripts/scripts.js` entry point. The driver fulfills authored HTML
responses for the Listing document and canonical `/product` URL, with fixed source
metadata independent of the URL token. Production section/block discovery, dynamic
JS/CSS loading, route parsing, resolver, adapters, State and PDP consumers then run
normally. No decorator is mounted by the driver and no PDP snapshot is injected.

HTTP-boundary fixtures provide deterministic Local and raw DummyJSON catalogue
payloads, navigation/footer content and telemetry acknowledgements. Catalogue
examples derive from the repository data, with an opaque Local ID, overlapping
cross-source IDs, multiple API images and unavailable matches. These are not live
DummyJSON availability checks or proof that DA.live serves those documents.

The complete source journeys cover native Listing/Related links, direct entry and
reload, exact product identity across five blocks, one catalogue request per loaded
document, real same-origin cart/wishlist persistence, overlapping-ID isolation,
unavailable destinations and the existing invalid-route statuses. They check
320/768/900/1099/1100/1280/1440px geometry, unchanged block order, contained main media, aligned Related
cards, overflow, overlapping controls, focus and native Enter/Space.
Storage is never mocked: a new browser context isolates the run, created commerce
keys are removed in cleanup, and the context is closed even when assertions fail.
Existing native and block/browser regression coverage is retained.

Step 3B must verify actual DA.live authoring and section layout, explicit matching
Listing/PDP metadata, deployed modules/assets, real provider responses, published
navigation/direct-load/reload behavior and storage on the deployed origin. These
local checks do not verify authenticated authoring, publishing, the deployed
responsive composition, live media/CDN delivery or actual browser-toolbar zoom.

### PDP Presentation Layout

Keep Gallery, Information and Actions together in their existing order within an EDS
section. The generated section container/wrapper classes activate scoped composition
in `styles/styles.css`; no block moves or decorates another block. Phase 1 uses these
responsive layouts:

- Below 900px, the authored order stacks naturally.
- From 900px through 1099px, Gallery spans the left column and Information/Actions
	stack at the top of the right column. Details and Related Products remain full-width below.
- At 1100px and above, Gallery, Information and Actions form a top-aligned row using
	proportional 5/4/3 tracks of a twelve-column grid. When both Details and Related
	Products are present in the same section, they form an 8/4 lower row. Related cards
	use two columns within that narrower region, retaining all three matches.

Either lower block remains full-width when its partner is absent. A section without
all three main blocks, or an independently authored block, keeps normal EDS layout.
Introductory authored content remains above the composition. Existing content width,
gutters, spacing and control tokens are reused, without fixed heights or DOM reordering.

The block/browser runner adds 22 composition cases across Local and DummyJSON,
including complete, missing-block and independently authored sections at all seven
journey widths. Run `test/pdp-blocks.html?only=layout` for this focused coverage.

Gallery retains its contained 4:3 stage and missing-media fallbacks. Its thumbnail
rail is vertical from 900px and locally scrolling horizontally below 900px; arrows
overlay the stage, dots select images and Expand opens a native enlarged-image dialog.
These changes remain block-local and do not alter the section composition.
Information has a compact title/price hierarchy; Actions keeps visible
focus, feedback and touch-sized controls. Specifications remains a semantic definition
list with alternating neutral rows, not placeholder tabs. Related cards use contained
media, equal-height row stretching and flexible content spacing. No routes, data,
pricing, State, persistence, new actions or authoring models are changed.

## Standalone Product Service adapters

Phase 2 adds factory modules: `scripts/services/local-product-adapter.js`
default-exports `createLocalProductService()`, and `scripts/services/dummyjson-product-service.js`
default-exports `createDummyJSONProductService()`. Both return the existing normalized service
contract with `loadProducts()` and `getProductById(id)` over immutable USD products.
Imports and factory construction do not fetch. Successful catalogues are cached per instance;
failed promises clear for a subsequent explicit retry. Local adapters reuse the unchanged
local loader. DummyJSON loads the complete catalogue with `limit=0&skip=0`, validates completeness,
and uses a ten-second AbortController timeout through body reading. Timeout failures use
`NETWORK_ERROR`; no automatic retries, detail requests, or local fallback are performed.

App State now obtains its selected adapter through the resolver. The original local loader
is unchanged and is used only through the local adapter in this flow. No server-side
pagination or currency conversion is added. Phase 1 checker configuration is unchanged.
Run the isolated adapter tests alongside the existing native regression suites:

```sh
node --experimental-vm-modules --test test/product-service-adapters.test.mjs
```

### DummyJSON Product Enrichment (PDP Redesign Gate 1)

Authored enrichment lives in `data/product-enrichment.json`, using exact source-keyed
maps: `{ "local": {}, "dummyjson": { "1": { ... } } }`. The Local map must remain empty.
The existing Local catalogue at `data/products.json`, its loader and its adapter are
unchanged. Never match entries by product name, SKU, approximate IDs or another source's IDs.

Only the DummyJSON adapter calls the lazy default `loadProductEnrichment()` export from
`scripts/config/product-enrichment.js`. Importing that module, constructing adapters or
loading Local products never requests enrichment. The resource URL is resolved with
`new URL('../../data/product-enrichment.json', import.meta.url)`, independently of page
paths/query strings. `enrichmentBaseUrl` is now the JSON resource URL, not the module URL.

The API request and handled enrichment read start together. Existing API failures reject
promptly with their original errors. API success waits for enrichment or its approved
fallback before the adapter passes the `dummyjson` map and JSON base URL to the unchanged
normalizer. Enrichment precedes deep freezing, adapter caching and App State publication;
Listing, Comparison and PDP reuse the same normalized products. There is one separate
same-origin enrichment read, not another catalogue, store, detail request or source fallback.
Existing two-argument normalizer calls still use an empty enrichment map.

Concurrent enrichment calls share one module-scoped promise. Successful parsed data and
unavailable-resource fallback remain cached for the module lifecycle. Separate adapter
factories still have their own API catalogue requests/caches. Both resource requests have
independent ten-second abort timeouts through body reading, with timer cleanup; waiting for
enrichment never extends or resets the API timeout. No background retry or refresh is added.

| Enrichment condition | Behavior |
| --- | --- |
| Valid JSON/source envelope | Validate, deeply freeze, cache and apply missing fields. |
| Missing file, HTTP/network failure or timeout | Cache empty source maps; use API-only products and warn developers once. |
| Malformed JSON | Reject with `ProductServiceError` / `INVALID_JSON`; clear rejected loader promise. |
| Invalid source envelope | Reject with `ProductServiceError` / `INVALID_DATA`; clear rejected loader promise. |
| Invalid matched authored fields | Retain normalizer `INVALID_DATA`; invalidate that configuration and failed adapter cache. |
| Unknown ID or no matching entry | Ignore enrichment; never create a product or use fuzzy matching. |

Explicit invocation after rejected loads may retry. Identity-guarded
`invalidateProductEnrichment(configuration)` prevents a stale failure from discarding a newer
configuration. Valid configuration survives API validation failures. Availability fallback
and successful catalogue/configuration changes require a fresh document to reload. Warnings
contain only a safe failure category/status, never private errors, and do not change shopper UI.

Matched entries are validated independently, including losing values. Approved optional
fields fill only absent normalized properties; null/undefined enrichment is omitted.
Provider zero values, empty strings and arrays, including explicitly empty media/review
arrays, win without replacement or concatenation. Nonempty invalid provider media/review
arrays retain the existing invalid-entry omission rules. Canonical identity, name, brand,
description, primary image, current price, rating, stock, availability, source currency
and discount percentage cannot be supplied by enrichment. Price/discount relationships
are validated against the effective API-first result, never a losing authored value.
API specification values and order are preserved; only missing supplementary keys are added.

Provenance kind must be the actual string `demonstration` or `provider`, without coercion.
Unknown enrichment IDs do not create products. Related IDs use exact, unique, unpadded
strings, reject self-references and are reconciled against the same catalogue; unresolved
related IDs and specification-highlight keys are pruned. Media/support URLs are validated
and resolved against the enrichment JSON URL. Nested content is detached and deeply frozen;
neither provider responses nor shared configuration are mutated. Invalid matched authored
entries reject the catalogue with `ProductServiceError` / `INVALID_DATA`.

The existing ID `"1"` entry now contains demonstration provenance only; its placeholder
subtitle, badge and highlight were removed in Stage 4. DummyJSON sample reviews carry
`demonstration: true`; reviewer emails and
raw metadata are not retained. Review counts are not inferred from review samples, and
original prices are not calculated from percentages. Demonstration reviews, counts,
discounts, delivery guarantees, warranties and return promises are not verified facts.
Provider-origin content describes what the service supplied, not independent verification.
These optional contracts do not implement additional PDP presentation or commerce behavior.

The approved visual refinement additionally supplies demonstration entries for exact API
IDs `78` (MacBook Pro 14), `79` (Asus Zenbook dual screen), `80` (Huawei Matebook X Pro),
`81` (Lenovo Yoga 920) and `82` (Dell XPS 13 9300). Their specifications and concise feature
phrases are curated from those exact DummyJSON descriptions reviewed on 2026-12-07:
M1 Pro/Retina, dual screens, high-resolution touchscreen, convertible form/flexible hinge,
and InfinityEdge respectively. Provenance remains demonstration and records the source ID
and review date; provider origin is not independent verification. This refinement adds four
explicit `specificationHighlights` cells and two authored feature strings per laptop
after the Stage 4 removal of placeholder sample-feature copy.
RAM/storage and other illustrative values are demonstration configuration, not manufacturer
specifications; existing genuine `specifications` remain unchanged. The visible disclosure
states that configuration/features are not verified product claims or manufacturer specifications.
Provenance explicitly records description plus illustrative sample hardware/features.
No price, count, stock or policy promise is authored. Yoga 920 is not ThinkPad E14.
Entry `"1"`, the empty Local enrichment map and Local catalogue remain unchanged. Local
products without either configured highlight field continue to omit the summary band.

Optional structured highlights use this JSON shape:

```json
{"key":"processor","icon":"cpu","label":"Processor","value":"Intel Core i7"}
```

The array accepts zero to four entries, each with exactly those four nonblank string fields.
Keys must be unpadded and unique. Supported icon identifiers are `cpu`, `memory`, `hard-drive`,
`monitor`, `laptop`, `battery`, `shield-check` and neutral `information`; raw SVG is rejected.
Malformed matched authored fields reject even when API values would win. Valid API own
properties take precedence; an explicit empty array stays empty and suppresses the legacy
fallback. Missing/null fields are omitted. Normalization detaches entries and deeply freezes
them without mutating provider/configuration inputs or injecting sample cells into genuine
specifications. Existing legacy references are still reconciled normally. Rendering never
derives labels, hardware, features or placeholder cells from descriptions.

Native `response.json()`/`JSON.parse()` does not reject duplicate object keys. Before publishing
authored enrichment, run the publication safeguard in the existing adapter test file:

```sh
node --experimental-vm-modules --test --test-name-pattern="authored enrichment JSON" test/product-service-adapters.test.mjs
```

It first validates JSON grammar, then uses the already-installed development-only
`@babel/eslint-parser` to reject duplicate decoded keys throughout nested objects/arrays,
including escaped-key collisions. The full native suite includes this check. No parser or
dependency is added to browser delivery. Runtime duplicate detection is intentionally not
claimed; bypassing the pre-publication check leaves the native parser's duplicate-key limitation.
Gate 1 migrates only the existing demonstration text and provenance; visible demo labels,
additional facts/media and all PDP visual or interactive work require later approval.

## Product Source Selection (Phase 3 Gates 1 and 2)

App State owns one module-scoped resolver per page lifecycle. It resolves source metadata
at the first argument-free `initialize()` or `resolveProductSourceSelection()` call,
whichever occurs first. Missing `product-source` metadata selects local for existing State
consumers, but PDP requires explicit selection. To opt into DummyJSON, publish this EDS page
metadata before first source resolution:

```html
<meta name="custom-meta-key" content="product-source">
<meta name="custom-meta-value" content="dummyjson">
```

One exact `local` value explicitly selects local. Blank, whitespace-modified, differently
cased, unknown, or duplicate values are invalid; they never fall back to local.

`scripts/config/product-source.js` default-exports `readProductSource(doc = document)`.
It delegates to `readCustomMetadata('product-source', doc)` from
`scripts/utils/custom-metadata.js`. The helper accepts any metadata key and pairs
`custom-meta-key` and `custom-meta-value` elements in the document head by position.
It returns `{ count, value }` for keys exactly matching `product-source`, preserving exact
values and the duplicate count. A missing corresponding value is blank. Importing it does
not read metadata.

`scripts/services/product-service-resolver.js` default-exports
`createProductServiceResolver(readSource)`, accepting a synchronous reader of that shape.
Construction neither reads metadata nor creates adapters. Its first `getService()` call
selects local only when the key is absent or its single value is exactly `local`;
exactly `dummyjson` selects the API adapter. Present blank values, whitespace, different
casing, unknown values, and duplicate tags throw the existing `ProductServiceError`
with `INVALID_DATA`. Explicit values are never trimmed or normalized.

Each resolver retains its selected normalized service or its resolution error. Later
metadata changes cannot switch its source or clear a selection failure. Selection does
not fetch; the selected service's loading methods retain the existing adapter cache and
explicit retry behavior. No automatic retry, fallback, or runtime switching is added.
Phase 1 checker configuration remains unchanged.

Gate 4 adds `getSourceSelection()`, returning null until successful service selection,
then the same frozen `{ source: 'local' | 'dummyjson', explicit: boolean }` record.
`explicit` distinguishes absent-metadata local fallback from one exact supported value.
The getter never selects, rereads metadata, constructs an adapter, fetches or throws a
retained resolution failure. App State exposes it as `getProductSourceSelection()` without
adding snapshot fields. Listing uses the locked source for links; PDP requires explicit
matching metadata and selection even though non-PDP initialization retains local fallback.

`resolveSourceSelection()` deliberately calls the same resolver's `getService()` and returns
its frozen source record without invoking `loadProducts()`. It constructs only the selected
adapter on first resolution, locks selection or failure, and propagates retained resolution
errors. State exposes it as argument-free `resolveProductSourceSelection()`, using the same
private resolver that `initialize()` uses. It does not change State status or products,
read currency preferences, fetch, or accept an expected-source override. Construction,
passive getters and context snapshot access remain lazy; PDP resolves only for a selected
valid consumer subscription or explicit retry. Later initialization uses that locked service.

App State receives the selected service's cached immutable `readonly Product[]`: required
source USD, omitted nullable optional fields, absolute media URLs, and detached product
objects. State/selector identity is relative to this normalized catalogue, not the raw
loader array. Display conversion uses the separate Gate 6 pricing snapshot, not App State prices.

Initialization starts loading synchronously and assigns its shared promise before notifying
loading subscribers. Concurrent and reentrant calls share that promise. Synchronous source
or loading failures enter the same loading/error lifecycle as rejected requests. Unexpected
exceptions receive a generic `INVALID_DATA` error snapshot with null status; initialization
still rejects with the original exception. Invalid selection creates zero product requests.

Failed product requests clear initialization and adapter request caches. Explicitly call
`initialize()` again or use Listing Retry to retry the same selected service. A retained
selection error cannot be corrected by changing metadata after resolution: reload the page.
There is no runtime switching, automatic retry, or local fallback after API failure.

Browser fixtures install metadata in each iframe before importing state, use source-specific
IDs/fields and complete API envelopes, and track every product endpoint. Run these URLs over
local HTTP; also run the unchanged Hero and AI Recommendation runners documented below:

```text
/test/product-listing.html?source=local
/test/product-listing.html?source=dummyjson
/test/advanced-search-filter.html?source=local
/test/advanced-search-filter.html?source=dummyjson
/test/product-comparison.html?source=local
/test/product-comparison.html?source=dummyjson
```

```sh
node --experimental-vm-modules --test test/product-source-selection.test.mjs
```

## Product Listing block

Author a DA.live table named **Product Listing**. The block works without content.
Put optional headings and introductory paragraphs in content cells. These original
nodes are retained above the listing, including their links and formatting.
Existing two-cell rows can supply the heading, description, currency, and page size:

| Setting | Value |
| --- | --- |
| Currency | INR |
| Heading | Featured Products |
| Description | Explore our collection of products |
| Products per page | 6 |

`Heading` and `Description` are optional and use the existing key/value authoring
structure. Nonempty trimmed values render as an `h2` and a `p` above the controls
and product cards, using shared purple-theme typography, color, and spacing.
Missing or whitespace-only values render no corresponding element or fallback.
Keys are case-insensitive, and the last matching two-cell row wins. Values are
plain text, not executable HTML. These recognized rows are consumed; separately
authored rich content remains intact after the keyed introduction. No DA.live
table changes are required.

Use a supported code: USD, INR, EUR, or GBP. Authored codes retain existing trimming,
case-insensitivity, and last-row-wins behavior. The row is consumed; other authored
rows remain. It supplies a group default only when no explicit visitor preference or
valid page default exists. Missing, empty, malformed, or unsupported values use USD.
Prices are converted from source USD through the shared Gate 6 coordinator and formatted
with the document language. The original source prices remain unchanged.

`Products per page` accepts a positive safe integer and defaults to **6**.
Setting names are case-insensitive; values are trimmed. Zero, negative, fractional,
empty, nonnumeric, and unsafe integer values use 6. The last matching two-cell row
wins, including an invalid value reverting to the default. Configuration rows are
consumed; unknown or malformed rows remain authored content.
Valid authored overrides remain supported, including an explicit value of 3;
changing the default does not rewrite DA.live content.

For example, the EDS-rendered block structure can be:

```html
<div class="product-listing">
	<div><div><h2>Featured products</h2><p>Our current selection.</p></div></div>
	<div><div>Currency</div><div>USD</div></div>
	<div><div>Products per page</div><div>6</div></div>
</div>
```

Products come exclusively from the shared catalogue through application state.
The sort control updates shared sorting; external search/filter changes update the
listing automatically. Grid/list mode, page number, and page size are local to each
instance; authored currency is a group default overridden by visitor/page preferences.
Comparison checkboxes share the store's three-product limit, retain selected
products when filtered out, and always allow deselection. There is no separate
catalogue fetch, filtering implementation, or comparison store in the block.

Both modes use explicit CSS Grid columns and row-based flow, not horizontal strips.
Below 450px Grid displays one card per row; from 450px through 1064px it displays
two. At 1065px and above Grid has three columns (six products form two rows).
List remains one column below 900px and two columns from 900px (six products form
three rows). Grid retains contained 4:3 media. List cards place a bounded
64-96px square thumbnail beside flexible product information, with a subtle neutral
background and object-fit contain. List uses 16px semibold names, 16px bold prices,
13px descriptions and 12px secondary labels, with 12px card padding and 4px detail
gaps. Comparison labels retain a 44px target and 20px checkbox; shared toolbar and
pagination controls are unchanged. Grid typography and spacing are unchanged.
Text wraps without truncation, and neither the
product list nor the page requires horizontal scrolling. Pagination follows the
complete rows. The labeled product list remains keyboard-focusable. Neither mode
changes the current page or comparison selection. A uniquely paired mobile Listing has a bottom-sticky Sort/Filter
bar, bounded by that Listing, with normal-flow clearance and safe-area padding.
Its Sort action uses the same native select moved from the desktop toolbar, not
another sorting interface. An unpaired Listing keeps its existing toolbar.

Below 1065px, each Listing initially renders eight matching products and appends
eight more when its sentinel approaches the viewport (400px bottom root margin).
Pagination is hidden; browsers without IntersectionObserver receive a native
Load more products button. A subtle end message appears after the final batch.
Search, category, brand, price and sort changes reset the visible count; comparison,
cart, wishlist and currency updates do not. Counters and observers belong to each
block and are cleaned up with the existing discovery lifecycle. The sticky
Sort/Filter bar retains normal-flow clearance. The first mobile row's images are
eager; subsequent images retain native lazy loading, existing URLs and dimensions.

Confirmed cart additions show a single floating toast with the product name and a
source-aware View Cart link, rather than a success message above the grid. The
clicked button displays a green checkmark and Added overlay for two seconds;
its original label remains in the layout so card dimensions and focus are preserved.
Further valid additions remain available, with independent timers for each button.
Persistence warnings remain in the toast when changes are session-only.

The reusable `scripts/utils/toast-notification.js` utility lazily loads
`styles/toast-notification.css` through the existing EDS CSS loader. It supports
success/error titles and messages, neutral removal feedback, an optional safe
action link, manual/automatic
dismissal, replacement, polite/assertive announcements, hover/focus pause, and
per-caller cleanup. It contains no commerce logic. Success expires after five
seconds; Listing errors retain existing validation text for eight seconds and can
be dismissed manually. Replacement clears old timers instead of stacking notices.
An optional caller-scoped key updates the current toast in place. Cart uses a
variant-specific quantity key, committed quantities and current product names.
Each update cancels the old timeout and resets the shared duration; one timeout
also handles the dismissal transition, with stale-callback guards. Synchronous
keyed updates coalesce polite atomic announcements through `aria-busy` and the
existing stylesheet-ready microtask, without a queue or additional timers.
Cart warnings and validation remain inline, but transient success feedback no
longer reserves layout space. Cart cleanup disposes its toast.
Listing supplies positioning below the desktop Header or above the mobile/tablet
Sort/Filter and comparison bars at the shared 1065px breakpoint. The fixed toast
does not occupy grid space; transitions respect reduced-motion preferences.
Discovery disconnection clears the notification and all temporary button timers.

On desktop, Previous, Next, and numbered buttons update only the visible selector slice, with
no API calls, URL changes, or reloads. The toolbar and polite result status report
the current range and filtered total, for example `1-6 of 8 products`. Filter
criteria changes (including clearing filters) and sort changes reset to page 1.
Comparison updates leave pagination alone; selected products remain selected on
other pages and the shared selection limit still applies. Multiple Listing
instances can be on different pages of the same filtered/sorted catalogue.

The named pagination navigation uses native keyboard-operable buttons,
`aria-current="page"` for the current number, and disabled boundary controls.
Larger catalogues show a bounded window of page numbers plus first/last pages
and non-interactive ellipses. Focus is retained on the corresponding control
after paging; when a boundary disables it, focus moves to the current page button.
When filtering removes navigation or a focused card, focus returns to Sort only
if focus was inside that removed content. Purple focus/selection states reuse
the shared theme, and scrolling introduces no animation or reduced-motion burden.

The listing provides loading, empty catalogue, no-match, and retryable error states.
Missing prices and images have explicit fallbacks; other missing optional fields
are omitted. Relative images resolve against the catalogue URL. The current sample
image is not included in this repository, so its availability depends on published
content. Removing a block releases its subscription; call its decorator again
after reinserting it to resume updates without rebuilding the authored content.

### Product Listing validation

Run the existing native test suite from the repository root:

```sh
node --experimental-vm-modules --test test/product-foundation.test.mjs test/app-state.test.mjs test/product-selectors.test.mjs
```

The browser suite uses native modules and isolated iframe fixtures, with no added
packages. Serve the repository root with a local static HTTP server, then open
`/test/product-listing.html`. Its title and `window.testResults` report completion
and failures. Each case loads the real block, state, selectors, and Product Service
in a fresh iframe and mocks only the catalogue network response. Deliberately
broken-image cases may produce expected 404 messages in the browser console.
Open `/test/product-listing.html?preview` to inspect the actual sample catalogue.
Test files are excluded from EDS delivery by `.hlxignore`; use a local static
server for this runner and a DA.live-authored page for the EDS integration check.

Targeted lint commands:

```sh
npx --no-install eslint blocks/product-listing/product-listing.js test/product-listing.browser.js
npx --no-install stylelint blocks/product-listing/product-listing.css
```

Also check desktop/mobile layouts, grid/list modes, keyboard focus, and an actual
DA.live-authored page through the local AEM proxy before publishing.
The browser suite includes default/custom/invalid page sizes, boundary navigation,
range counts, filter/sort resets, independent instances, cached card reuse,
comparison persistence/limits, bounded page controls, six-card row arrangements,
contained List images, and both product-list and page overflow. Layout checks cover
320, 375, 768, 900, 1024 and 1280px with and without the Filter sidebar, for both
catalogue sources. Legacy integration fixtures explicitly request a larger page size
where they need the complete small test catalogue on one page.

## Advanced Search and Filter block

Author an **Advanced Search Filter** table and a **Product Listing** table in the
same EDS section. Put optional headings and introductory rich text in content
cells; these nodes are preserved above the controls. Configure the filter with
optional two-cell rows:

| Setting | Default | Accepted values |
| --- | --- | --- |
| Search placeholder | Search products | Plain text |
| Category label | Categories | Plain text |
| Brand label | Brands | Plain text |
| Price label | Price range | Plain text |
| Visible filters | Category, Brand, Price | Comma-separated Category, Brand, Price; empty hides all three |
| Layout | Stacked | Sidebar; other values use stacked layout |
| Discovery group | default | Matching trimmed identifier on the listing |

Keys and the visibility/layout values are case-insensitive. The last recognized
configuration row wins. Unknown visibility tokens are ignored; unknown rows or
rows without exactly two cells remain authored content. Empty label/placeholder
values use their defaults. Search and Availability always remain available.
Availability follows Price on desktop and in mobile filter navigation, without
requiring an authoring update. `Visible filters` still controls only Category,
Brand and Price.

For example, the EDS-rendered filter can be:

```html
<div class="advanced-search-filter">
	<div><div><h2>Find products</h2><p>Our current catalogue.</p></div></div>
	<div><div>Layout</div><div>Sidebar</div></div>
	<div><div>Search placeholder</div><div>Search the catalogue</div></div>
	<div><div>Visible filters</div><div>Category, Brand, Price</div></div>
	<div><div>Discovery group</div><div>catalogue</div></div>
</div>
```

Add `Discovery group | catalogue` to the paired Product Listing in this example.
Omit that row on both blocks for the default group. Group identifiers are
case-sensitive. Pairing uses the nearest section and group, never sibling order.
Use one filter and one listing per section/group; duplicate roles show a warning
and disable ambiguous filter controls rather than choosing an arbitrary partner.
Groups coordinate presentation only: all blocks still share the same application
state, so they do not create independent catalogues or independent filter sets.

Sidebar layout places only the two dedicated EDS block wrappers in a shared
container. Unrelated section content remains outside that container. Wrappers
that also contain other authored elements are not moved. At 1065px and above the
filter is beside the listing; below 1065px the pair stacks and Filter opens a
full-screen native dialog. Search, active filters, and the page's Clear All remain
available outside the dialog when it is closed. Closing it preserves selections. Author-hiding a
group instead clears its shared criteria, disables it, and removes its active
filters; later external changes to those hidden criteria are also cleared.

Search applies through shared state after 300ms without further input, including
when the input is cleared. New typing cancels the previous timer; only the latest
draft is applied. Category, brand, and valid price changes remain immediate,
and preserve a pending search draft. The mobile Apply Filters action closes the
panel without a second commit or draft filter store. Invalid price drafts retain
the existing validation and keep Apply from closing until corrected or cleared.
Close/Escape can dismiss the panel without rolling back valid selections. Sorting and comparison
changes also leave that draft intact. Applied search changes reset Listing
pagination to page 1 through its existing subscription, not while typing.
Clear All and search-chip removal clear immediately and cancel pending search;
external search changes, disabled contexts, removal, and fresh decoration also
cancel pending timers. No extra requests or search implementation are added.
Search matches every whitespace-separated word only in the product title (normalized
as `name`), ignoring case. Brand, category, description, and type are not text-search fields.
Category/brand options come from the full shared catalogue, trimmed and
deduplicated ignoring case, and do not shrink with results. Selections use OR
within a group and AND across groups. Inclusive nonnegative price bounds allow
zero; invalid bounds show an inline error and leave the last valid state intact.
Each active criterion is individually removable. Clear All resets search and
filters but preserves sorting and comparison selections. The listing retains
ownership of sorting, result rendering, no-match messages, and catalogue retry.

Availability has two native checkboxes, **In stock** and **Out of stock**, with
complete-catalogue counts (including zero) and no View all action. Shared state
stores immutable `selectedAvailability` values of `in-stock` and `out-of-stock`.
One selection restricts results; neither or both shows all availability statuses.
The centralized selector reuses the existing add-capacity stock rule with an
empty cart: explicit unavailability or zero stock is unavailable, while unknown
stock remains available unless explicitly unavailable. Cart quantities do not
change this catalogue classification. Local JSON and DummyJSON use their existing
normalization contracts; no additional catalogue requests are made.

Availability combines with search, Category, Brand, Price and sorting, participates
in active chips and Clear All, and shares the same controls/state across desktop
and mobile. Effective availability changes reset desktop pagination and mobile
progressive loading; switching between both and neither does not reset them.
Comparison selections, display mode, currency and commerce state are preserved.
Focused UI scenarios are available at
`/test/advanced-search-filter.html?only=availability&source=local` and with
`source=dummyjson`.

Only the listing authors `Currency`, as the Gate 6 group default. Price filtering
always uses canonical USD, regardless of display currency. Inputs, legends, and
threshold chips explicitly label USD and use shared USD formatting when available.
Removing either block releases its subscriptions; redecorate it after reinsertion.
One shared mutation observer handles removal and section moves because EDS has no
teardown callback; it stops after the last discovery registration is disposed.
Discovery callbacks are individually isolated, including returned Promise rejections;
failure during initial delivery or disconnect cannot prevent other callbacks or final
observer cleanup. Callback receivers, immediate delivery and section/group layout
pairing are preserved.
No additional observer, catalogue request, dependency, or state store is introduced.

Desktop checkbox groups with at most three available options show all options and
no View all action. Larger groups always show the first three inline; View all opens
a wider, non-modal desktop dialog beside the corresponding section. Every option
appears immediately, including existing checked selections. Category and Brand
inputs in both views use the same selection handler and shared State updates; there
is no draft filter store or additional filtering logic. Closing or switching dialogs
never changes selections. Hidden inline options remain selected and removable through
chips; Clear All and external State changes also synchronize the dialog. Price inputs
do not use this dialog.

Applied-filter chips, the live announcement and the normal Clear All action share
one bottom region after the desktop filter controls. Chips wrap naturally without
fixed-height spacers or horizontal scrolling. Applying/removing chips preserves
the heading, search and control positions in document flow; normal focus scrolling
and scroll-range clamping can still occur when the page becomes shorter. Removing
the final chip focuses bottom Clear All instead of jumping to product search.
The same nodes retain their normal mobile-page position outside the modal.

Listing Sort By remains a native select with its original options and accessible
label. A presentation-only wrapper reserves 40px end padding for a decorative
desktop chevron. Below 1065px the wrapper uses display contents so the original
mobile select still covers its full intended action area. No dropdown state,
keyboard interception or additional sorting handler is introduced.

The desktop header contains only a group-specific search input and the X button;
there is no alphabet navigation strip. Search uses trimmed, case-insensitive
complete-label prefix matching (`startsWith`): `skin` matches `skin-care`, while
`kin` and `care` do not. It only hides existing options in the open popup; it never
changes global product search, selections or results. Clearing the query restores
all options and checked states. Closing, reopening or switching groups resets the
popup query, not selections. The existing no-match message remains available.

Accented Latin initials use their base letter for grouping; other initials appear
under `#`. Alphabetically ordered sections flow continuously through CSS columns,
top-to-bottom within each column, then left-to-right. Groups avoid column breaks
where possible and follow preceding groups with normal spacing, not grid-row gaps.
Large groups use labelled continued sections sized against available dialog height.
Individual checkbox labels remain intact. The auto-height column container sits
inside a vertically scrollable options region, avoiding sideways column overflow.
Native keyboard order follows the visual column order without positive tabindex
values or CSS reordering. The search/close header remains visible during scrolling.

Option counts are exact product totals from the complete loaded catalogue, using
the same trimmed, case-insensitive category/brand matching as filtering. They are
not stock quantities or counts within current results. Missing fields are excluded;
no additional catalogue request or state store is needed. The white, purple-accented
panel is viewport-clamped, normally 720–960px wide, with a stationary header and
independently scrolling options. These additions apply only at 1065px and above.

Only one desktop options dialog can be open across filter instances. Its labelled
heading, named X button and checkboxes remain keyboard accessible with visible focus.
Opening focuses a selected option or the first option. X, outside click and Escape
close it and restore focus to its View all control. The popup has a white surface,
subtle border/shadow and independently scrollable options; it does not lock page
scrolling or add a modal backdrop. Positioning flips/clamps within the viewport and
updates on scrolling, resizing and State-driven layout changes. Removal, disabled
contexts and transitions below 1065px close it and release its temporary listeners.

Mobile always exposes every option in the selected group. Category/Brand/Price
navigation and the options area scroll independently; header and footer actions
remain visible. Only the footer contains Clear All, beside Apply; both pending
search and invalid price drafts reset through the existing shared clearing handler.
The page Clear All remains available when the modal is closed. The same fieldsets
move into the dialog and back before the desktop bottom region on close, resize
or removal. Native modal behavior plus boundary-key handling contains focus;
Escape/Close/Apply restore focus, and root scrolling is locked only while open.

Pairing still uses the existing context's block references. Listing sends a scoped
`discovery-filter-request` with its identity and an `open` or status request; Filter
reports derived count/readiness through `discovery-filter-status`. These are UI
events only, not filter state. Counts match active criteria (including search and
each supplied price bound). Listeners rebind on pairing changes and disconnect on
removal. Duplicate roles retain their warning/disabled behavior; standalone Filters
have their own mobile opener. App State's filter and comparison contracts are unchanged.

### Filter validation

Serve the repository over local HTTP and open `/test/advanced-search-filter.html`.
The dependency-free suite loads the real blocks, state, service, and selectors in
isolated iframes, mocking only the catalogue response. Completion is reported in
the page title and `window.testResults`. Open
`/test/advanced-search-filter.html?preview&source=dummyjson` for the live API catalogue
or `?preview&source=local` for the local catalogue and sidebar, without network mocks.
The preview writes explicit fixture metadata before initialization; it does not
change source selection in production. The existing sample product image is not bundled;
the listing's image fallback is expected until that asset is published.

Responsive integration checks cover 320/375/768/900/1024/1280px, option-count boundaries,
uneven continuous columns, oversized continued groups, actual checkbox geometry
against native Tab/Shift+Tab order, prefix-only search, query clearing and hidden
selection retention, absence of alphabet navigation,
immediate desktop dialog application, retained selections, Category/Brand multi-select,
switching and single-popup ownership, outside/Escape dismissal and focus restoration,
long-list scrolling, viewport-edge placement, external State/chips/Clear All updates,
mobile control identity, native dialog keys, price errors, cleanup,
single-sort ownership, contained media and final-row clearance. Validation screenshots
are under `test/screenshots/advanced-search-filter/`: one Listing image per width and
an open-filter image for each mobile width. Screenshots are local verification
artifacts, not proof of deployed DA.live content or assets.

Run the native suite above and both browser suites after shared-context changes.
Targeted lint commands from the repository root:

```sh
npx --no-install eslint blocks/advanced-search-filter/advanced-search-filter.js blocks/product-listing/product-listing.js scripts/controllers/product-discovery-context.js test/advanced-search-filter.browser.js test/product-listing.browser.js
npx --no-install stylelint blocks/advanced-search-filter/advanced-search-filter.css blocks/product-listing/product-listing.css
```

Check mobile, tablet, desktop, zoom, keyboard operation, validation announcements,
and unrelated section content. A DA.live-authored page through the local AEM proxy
is still required before publishing; static fixtures do not validate the remote
authoring pipeline or published assets. This block does not change the EDS loader
or depend on Section Metadata processing.

## Product Comparison block

Author a **Product Comparison** table in the same EDS section as its Product
Listing. It works without content. Put optional headings and introductory rich
text in content cells; original nodes, links, and formatting are retained.
On desktop the block displays an `h2` titled **Product Comparison**, using the same
heading typography and colour as Product Listing and Advanced Search & Filter.
Its description updates directly from shared comparison selection:

- No selection: `Select products to compare their features and specifications.`
- One or more selected: `Select up to 3 products using Compare in the Product Listing.`

The generated heading and description precede retained authored content. The table
and its scroll region are hidden when selection is empty; removing the final
product restores the no-selection description and focuses it. Loading and retry
feedback remains separate from the selection description. Token-based top padding
and heading/description/table spacing apply only inside Comparison, without
changing adjacent blocks or global styles.

Below the shared 1065px discovery breakpoint, selected products appear in a purple
collapsed comparison bar above Sort/Filter instead of an inline table. Expand it
to open a native modal bottom sheet containing the same comparison table, selected
count, Remove controls and Clear Comparison action. The sheet scrolls vertically
within 85% of the viewport; wide tables scroll only inside their named region.
Closing the sheet returns to the bar without clearing selections. The collapsed
bar contains only the Compare count and upward chevron; its close control exists
only in the expanded sheet. The Listing toolbar's Compare button can also open
the sheet with all three slots selected.

Filter and Comparison share a small discovery-dialog helper for exclusive modal
ownership, focus boundaries, Escape, focus restoration and root scroll locking.
Resize to desktop or disconnect restores moved content and releases locks and
listeners. Selection remains in App State, resolved in order against the complete
catalogue; sheet expansion stays local. Currency, filters, sorting
and progressive batches do not clear selection. No additional
catalogue requests or comparison renderer are introduced.
If a group contains multiple Comparison blocks, its first registered instance owns
the mobile bar; all desktop tables remain available. Ownership transfers when that
instance disconnects, without clearing selections or overlapping mobile bars.

Focused native coverage, including both catalogue sources, is available with
`node --experimental-vm-modules --test --test-concurrency=1 test/product-listing-progressive.test.mjs`.
Manually verify 320px, tablet, and the 1064/1065px boundary, final-row clearance,
safe-area devices, keyboard controls and native modal behavior before publishing.

The only configuration row is optional:

| Setting | Default | Meaning |
| --- | --- | --- |
| Discovery group | default | Match the Listing's group in the same section |

For example:

```html
<div class="product-comparison">
	<div><div><h2>Compare products</h2><p>Your selected products.</p></div></div>
	<div><div>Discovery group</div><div>catalogue</div></div>
</div>
```

Use `Discovery group | catalogue` on the Listing (and Filter, if present) for
this example. Omit the row everywhere to use `default`. Keys are trimmed and
case-insensitive; group identifiers are trimmed and case-sensitive. Empty group
values use `default`, and the last recognized two-cell row wins. Other rows,
including malformed configuration rows, remain authored content.

Comparison reads `comparisonIds`, `comparisonLimit`, and the full catalogue from
shared App State. Products appear in selection order, independent of Listing
sorting or filtering. Removal uses `setComparisonSelected(id, false)` and updates
Listing checkboxes and all Comparison instances immediately, freeing a slot.
The existing three-product limit remains owned by App State. Empty and
single-product states invite selection through the Listing. Loading is shared;
Comparison starts initialization only from `idle` and never automatically retries
errors. Use the Listing's existing retry action for recovery.

One native semantic table is used at every width. Its header contains one column
per selected product, with image, name, brand, price, and Remove. There is no
separate Attribute column. Each section heading and specification label occupies
its own row spanning all selected product columns; each following value row has
one cell per product. Explicit header IDs associate values with their product,
section, and specification label. Products stay side by side on mobile, with
horizontal scrolling inside a named, keyboard-focusable Comparison region rather
than the page. Label text stays visible while scrolling, and resizing retains the
table and controls. Comparison remains outside the two-wrapper
Filter/Listing sidebar, so its layout does not affect unrelated section content.
Removal preserves useful keyboard focus, including the empty-state message after
the last removal. Other blocks' updates do not steal focus.

Summary contains supplied rating, availability, description, Spec Score, and
Release Date. Performance groups processor/CPU, RAM/memory, and storage; Display
groups display/screen and resolution. Unrecognized specification keys retain
their exact labels under Other Specifications. Group matching trims and ignores
case only for classification; the selected products' exact keys and values are
unchanged, with first-seen ordering within each group. Empty sections are omitted;
no specification names, units, scores, dates, or display data are invented.
Blank keys and entirely empty rows are omitted. Missing values use `Not available`;
zero prices/ratings and explicit out-of-stock values remain visible. Missing or
broken images use `Image unavailable`, and relative image URLs resolve against
the catalogue location. Product text and specification keys/values render as text,
not injected HTML.

### Shared discovery context

`scripts/controllers/product-discovery-context.js` exports:

- `createPriceFormatter(currency = '')`: returns a document-language
	`Intl.NumberFormat`. Empty/invalid currency uses decimal formatting, with no
	currency symbol. Retained for parsing legacy authored defaults; blocks do not
	use it to format converted prices or USD thresholds.
- `registerDiscovery(block, options)`: registers a block in its nearest section
	(or owner document if no section exists) and trimmed `group` (default `default`).
	Options include `role`, Listing `formatter`, Filter `sidebar`, `onContext`, and
	`onDisconnect`. It immediately supplies context and returns an idempotent disposer.
	Replacement registration disposes the previous one; its old disposer cannot
	remove the replacement. The existing shared observer handles removal and section
	moves, stopping when the last registration is disposed.

Comparison registers as the passive `comparison` role. `onContext` now includes
these additive fields:

| Field | Meaning |
| --- | --- |
| listingFormatter | The unique matching Listing's formatter; otherwise `null` |
| listingWarning | A warning when multiple matching Listings exist; otherwise an empty string |
| pricing | The shared Gate 6 coordinator for this section/group |
| comparisonListing | The unique matching Listing, including groups without a Filter; otherwise `null` |
| comparison | The first registered matching Comparison instance, used for mobile presentation; otherwise `null` |

These fields do not require a Filter. Without a valid unique authored default,
pricing uses visitor/page preference or USD fallback. Listing removal, replacement, and either decoration order update
Comparison automatically. Multiple Comparison instances are allowed and do not
create duplicate-role conflicts. Duplicate Listings show a warning but do not
disable Comparison removal.

Existing `formatter`, `listing`, `filter`, `sidebar`, and `warning` fields retain
their Filter/Listing pairing behavior. Groups scope currency and presentation only:
every group and section still shares the same catalogue and comparison IDs.
Pricing is derived separately; there is no parallel product store or additional observer.

### Comparison validation

Serve the repository root over local HTTP and open `/test/product-comparison.html`.
The browser suite reuses isolated Listing fixtures and mocks catalogue and rate
responses. Completion is reported by the page title and `window.testResults`.
Open `/test/product-comparison.html?preview` to try all three blocks against the
actual catalogue, with USD prices unless preferences or an authored default select another currency.
Select products using the Listing's Compare checkboxes. Existing sample images
are not bundled; image fallbacks are expected until the assets are published.

Run the native suite documented above plus `/test/product-listing.html`,
`/test/advanced-search-filter.html`, and `/test/product-comparison.html` after
context changes. Targeted lint commands:

```sh
npx --no-install eslint blocks/product-comparison/product-comparison.js scripts/controllers/product-discovery-context.js test/product-comparison.browser.js test/product-listing.browser.js
npx --no-install stylelint blocks/product-comparison/product-comparison.css
```

Before publishing, verify a real DA.live-authored page through the AEM proxy:
table naming and section/group association, authored rich text, either block load
order, currency configuration/fallback, published images, responsive layouts,
keyboard operation, and screen-reader announcements. Local fixtures do not prove
remote authoring or published asset delivery. Test files remain excluded by `.hlxignore`.

## Hero Banner block

Hero Banner is a generic static block: it has no Product Discovery imports,
catalogue requests, shared state, context registration, or dependencies.
Author a one-column DA.live table named **Hero Banner**:

| Hero Banner |
| --- |
| Insert the decorative image |
| Add a heading, followed by the description as a normal paragraph |

For example, the rendered EDS markup is:

```html
<div class="hero-banner">
	<div>
		<div><picture><img src="/media/laptop.webp" alt=""></picture></div>
	</div>
	<div>
		<div>
			<h1>Product Discovery</h1>
			<p>Find, compare, and get AI-powered recommendations for the right products.</p>
		</div>
	</div>
</div>
```

Use a heading level appropriate to the page; the decorator preserves it, paragraph
formatting, and text links. Title and description are always authored, never
hardcoded. Omit the image row for a gradient-only banner. There are no settings
for color, layout, height, currency, or Discovery group.

The first row's image is decorative: its `alt` is set to empty and its media layer
is hidden from assistive technology. Existing `<picture>`, `<source>`, and `<img>`
nodes are moved, not rebuilt; responsive sources, URLs, and authored dimensions
are preserved. A plain `<img>` also works. Use an unlinked decorative image, ideally
transparent product artwork with space around the object for the closest match to
the design. The visual uses `object-fit: contain`, preserving the image's aspect
ratio rather than stretching or cropping it. Missing/failed images leave the
gradient and accessible text intact. Extra authored text/cells are retained;
additional images in text content are not reclassified as decorative.

Purple gradients, diagonal background accents, white copy, and rounded corners
are built into block-scoped CSS. At 600px and above, text is left-aligned and the
visual is contained on the right, with a minimum banner height of 144px. At 900px
and above, horizontal padding increases. Below 600px, the decorative visual is
hidden, text gets the full width, and minimum height is 180px. Height grows with
longer copy; there is no line clamp or fixed-height clipping. Existing typography
and section wrapper sizing are reused, without changing global styles or other
blocks. Repeated decoration does not duplicate markup; no observers or subscriptions
are required.

### Hero Banner validation

Serve the repository root over local HTTP and open `/test/hero-banner.html`.
The dependency-free browser suite reports completion through the title and
`window.testResults`. It covers authored-node/source preservation, accessibility,
missing/failed and decoded images, irregular content, repeated decoration,
multiple instances, long-copy layouts, mobile image hiding, viewport overflow,
and white-text contrast against the built-in gradient colors.

Open `/test/hero-banner.html?preview` for a representative laptop-image example.
That remote image and the example copy belong only to the local test preview;
production banners always use authored content. Test files are excluded from EDS
delivery by `.hlxignore`.

Targeted lint commands from the repository root:

```sh
npx --no-install eslint blocks/hero-banner/hero-banner.js test/hero-banner.browser.js
npx --no-install stylelint blocks/hero-banner/hero-banner.css
```

Before publishing, verify a real DA.live-authored Hero Banner through the local
AEM proxy: the two-row markup, intended heading level, preserved responsive picture
sources, published artwork, desktop/mobile layout, contrast, and text/link accessibility.
Final visual matching depends on the authored artwork; the preview photo is not
the reference screenshot's transparent laptop asset. Local fixtures do not verify
the remote authoring pipeline or published image delivery.

## AI Product Recommendation block

The authored, responsive UI searches the existing normalized catalogue through
shared Product Discovery state and pricing. It does not call an AI provider or
fetch a separate catalogue. Heading, placeholder, button, label, and suggestion
content comes from DA.live; missing authored content has no fallback.

Author a single-column table named **AI Product Recommendation**:

| AI Product Recommendation |
| --- |
| Find the right product for you |
| Tell us what you're looking for... |
| Search |
| Try filters like |
| Under &#8377;10,000 |
| High performance |
| Best value for money |
| For students |

EDS consumes the table header as the block identifier; it is not a data row.
Body rows are positional: heading, placeholder, button label, suggestions label,
then one suggestion per remaining row. Preserve an empty row when omitting a
middle value so subsequent content does not shift. Blank suggestion rows are
omitted. Extra cells in an irregular row are joined with spaces as plain text.

An authored heading element and its level are preserved; a plain-text heading
uses `h2`. Placeholder, button label, suggestions label, and chips are interpreted
as text rather than HTML. Missing heading/button labels omit those elements.
Missing suggestion content omits that area. The input's accessible name comes
from the authored placeholder, or from the heading when the placeholder is empty;
if neither exists, the input is omitted rather than introducing an unnamed control
or invented copy.

Typing stays local and enables the `type="button"` action only for nonblank input.
Search or Enter initializes the shared catalogue on demand. Suggestions expose
keyboard-operable button roles; click, Enter or Space copies the authored query
into the input and searches. There is no form submission or navigation. Results
use reusable Product Cards and a polite live region, with loading, empty and
error states. Decorative sparkle/wand accents remain hidden from assistive technology.

The pure `selectRecommendedProducts` selector owns ranking; fixed limits, weights,
stop words and thresholds live in `PRODUCT_RECOMMENDATION_POLICY`. Existing
name/tag/category/search-text weights, rating tie-breaks and top-four behavior are
preserved. The existing integer budget syntax (`under $25`, `below 25`, or
`less than 25`) compares canonical USD catalogue prices, not converted display
prices. This is deterministic catalogue retrieval, not generative AI.
The block owns presentation and shared state/pricing subscriptions, avoids rebuilding
unchanged results, and releases subscriptions/cards on removal, replacement or
non-BFCache pagehide. Detached or superseded searches cannot publish results.

Block-scoped CSS supplies the lavender strip, dark heading, purple action/input
border, and pale pill suggestions. Below 600px, controls stack; at 600px and above,
the input and button sit alongside each other. At 1100px and above, suggestions
occupy the right side of the same row; narrower layouts place suggestions below.
Text and chips wrap, height grows with content, and controls use comfortable
44px minimum heights. Existing section sizing and typography are reused; global
styles and other blocks are unchanged. Repeated decoration retains an existing
input value and does not duplicate markup. Fresh authored markup is parsed anew.

### Recommendation validation

Serve the repository root over local HTTP and open
`/test/ai-product-recommendation.html`. The browser suite reports completion in
the title and `window.testResults`. It covers authored text, missing and irregular
rows, safe rendering, heading semantics, accessible names/focus, shared-catalogue
search and request reuse, multiple instances, many/long suggestions, responsive
layout, contrast, and overflow. Native tests in
`test/ai-product-recommendation.test.mjs` also cover ranking, pricing updates,
unchanged-DOM retention, error recovery, superseded requests and lifecycle cleanup.
Open `/test/ai-product-recommendation.html?preview` for the approved authored example.
Preview content is test-only; production copy is always authored.

Targeted lint commands:

```sh
npx --no-install eslint blocks/ai-product-recommendation/ai-product-recommendation.js test/ai-product-recommendation.browser.js
npx --no-install stylelint blocks/ai-product-recommendation/ai-product-recommendation.css
```

Before publishing, verify the real DA.live table header and body-row positions,
heading level, keyboard focus, unavailable-button announcement, and responsive
presentation through the local AEM proxy. Local fixtures do not verify remote
authoring or screen-reader behavior. Test files remain excluded by `.hlxignore`.
No AI provider, dependency, persistent recommendation state, or separate API is introduced.

## Product Discovery visual theme

Hero Banner and AI Product Recommendation establish the visual reference:
purple hero gradients (`#43039b`, `#6400bc`, `#9400df`), deep ink (`#21093d`),
bright purple actions (`#8500df`), lavender surfaces (`#ecd3ff`, `#dfd0ff`),
purple input boundaries (`#9950d6`), and pale dividers (`#d9baff`). Both inherit
the site's Roboto typography. The recommendation heading uses 20px bold type,
14px controls, 6px control radii, 8px outer radii, 44px controls, and 8/12/16/24px
spacing. Neither reference relies on shadows, animated transitions, or motion.

Shared `--product-*` aliases in `styles/tokens.css` expose these conventions
for Product Listing, Advanced Search & Filter, Product Comparison, and future
product blocks. Override tokens on a section or individual block to customize
that scope. Tokens are additive: global body/link/button defaults and reference
block styles are unchanged. Existing block-specific accent/border variables
alias the shared tokens. Content surfaces remain white; lavender identifies
media areas, comparison stripes, active filter chips, and interaction states.
Errors retain a contrasting semantic red, not a second decorative palette.

Use `--product-ink`, `--product-muted`, `--product-accent`,
`--product-accent-hover`, `--product-border`, `--product-divider`, and
`--product-surface*` for colors. Reuse `--product-font-size`,
`--product-title-size`, `--product-space-*`, `--product-radius`,
`--product-control-radius`, `--product-control-height`, and
`--product-focus-ring` for sizing and focus. Components remain block-scoped;
tokens do not impose a common layout. Listing retains grid/list modes, Filter
retains collapsible/mobile and sidebar layouts, and Comparison retains its
desktop table and mobile definition lists. Their JavaScript contracts are unchanged.

Active/pressed controls use solid purple with white text, secondary controls
use purple borders, hover uses lavender, and active pointer states use the
hero's darker purple. Keyboard focus uses an offset 3px purple outline.
Disabled controls use muted text and lavender without hover effects. Selection,
availability, and validation retain their native semantics and text labels;
color is not the only signal. No animation or transition is introduced, so the
theme has no motion to suppress under `prefers-reduced-motion`.

The existing `/test/product-listing.html` suite checks computed shared colors,
typography, radii, control sizing, contrast, token overrides, and containment at
320/768/1280px alongside its functional integration tests. Run the existing
Filter, Comparison, Hero Banner, and static recommendation browser runners too.
Open `/test/product-listing.html?theme-preview` for a combined preview using the
real catalogue; select Compare on products to populate the comparison area.
Verify real authored pages through the AEM proxy before publishing; local test
fixtures cannot verify remote authoring, published product media, or screen readers.

## Gate 9D: Saved Addresses and Checkout

Checkout contact prefill uses the shared Account Controller and verified Auth identity after
the owner-bound draft, contact schema and country options are ready. The first name is the
first word of the identity name; remaining words form the last name. Supported profile
mobile numbers use the existing country configuration and phone validation.
Restored fields (including blanks), edited or intentionally cleared fields and nonempty
values take precedence. Phone code and national number are populated together only when
both are pristine. Retired sessions/owners cannot apply delayed profile responses.
Profile failure leaves manual entry available with a status message. Automatic prefill
does not write profile data or additional browser storage; normal draft persistence is unchanged.

The [Saved Addresses block](blocks/saved-addresses/README.md) belongs on the separate
`/account/addresses` page. Profile remains on `/account/profile`. Enable the existing
Addresses row in `/data/account-navigation`; existing labels and ordering remain
author-controlled. Only Profile and Addresses are implemented account destinations.
Reuse the existing `account-layout, account-background` section metadata and account
page metadata. DA.live delivers these styles as section classes; no layout or Header
changes are required.

Cards use the Account Controller's current profile projection for mobile, never
address-record contact data. Address resources and editor drafts stay in memory.
Authoritative refresh follows mutations; confirmed success, rejection, uncertainty
and refresh failure remain distinct. An uncertain mutation is never automatically
replayed or identified through matching address content.

Checkout offers a default saved address only once per eligible activation after
owner-bound draft restoration. Existing and partial delivery drafts, manual editing
intent (including cleared fields), and newer edits take precedence. Explicit saved
selection confirms replacement and resolves names through the existing Location
Service before one atomic delivery commit. Enter Manually changes neither the address
book nor billing/contact fields. Existing customer draft storage is unchanged; saved
IDs, labels, lists and profile mobile are not added to it.

Future requirement only: profile mobile will be the source for backend-validated
mock COD OTP. OTP generation/verification and payment restrictions are not implemented
in Gate 9D.
