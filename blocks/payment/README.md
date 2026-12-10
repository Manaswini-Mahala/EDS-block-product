# Payment (Blocks 13.1-13.4)

Status: hosted Test Mode Cards and simulated INR UPI are implemented for the POC.
No live payments, DA changes, publishing or new dependencies are included.

## Block 13.4 Billing

Author exactly one existing Delivery Address block configured with `Address type | billing`
between Payment and Order Summary in their shared section, on both Payment pages.
It reuses the address sheet and renderer; it is not a new block. Missing, duplicate,
loading or invalid Billing blocks Card, UPI and COD through existing Order Context.
The single Payment-owned action area follows Billing in DOM/tab order; Summary is
right on desktop and follows the actions on mobile. Back to Checkout stays available.
No billing values enter payment requests, provider options or logs.

Focused fictional suite: `node test/payment-journey.mjs --billing`. Full regression
remains deferred to final integration. No backend changes or DA writes are included.

## Block 13.3 Cash on Delivery

COD reuses existing Checkout contact/mobile validation, fresh quotes, exact Money,
Order Context and App State. Place Order submits
`{kind:'cod-simulated',quoteId,expectedMoney,cod:{contactCheck:'pass'|'fail'}}` through
the existing keyed createAttempt route. The compact Test Mode check is fictional,
not mobile ownership verification; no contact data, SMS or external service is used.

Backend acceptance is internally Successful but always paymentVerified false,
without provider IDs, authorization or payment evidence. Its message is exactly
"Order accepted. Payment due on delivery." It is eligible for eventual Confirmation,
not collected payment. A confirmed simulated failure permits retry; acceptance
blocks duplicates and lost responses retain uncertainty. All quote currencies
are supported. Cart/details and unresolved-payment guards remain unchanged.
COD cannot use Razorpay verify/reconcile/resume.

The still-unapplied schema-4 kind CHECK now includes cod-simulated; no schema 5
is introduced. No private migration, backend restart or existing-record changes
are performed. An already-applied older schema 4 needs separate handling.

Manual fictional preview: `/test/payment.html?source=local&scenario=cod` or use
`source=dummyjson`. Choose COD, select Fail then Place Order, and retry with Pass.
Additional fixture scenarios: cod-loss, cod-card-blocked, cod-upi-blocked.
Focused browser suite: `node test/payment-journey.mjs --cod`; it uses fictional
local transports only. Full regression is deferred to final integration.

## Block 13.2 UPI

- The existing panel offers Scan QR Code and Enter UPI ID, with a compact
  Test Mode outcome selector. Pay submits Success, Failure or Timeout to the backend;
  displaying or scanning the QR never completes payment.
- IDs such as `demo@poc` receive format checks only, not bank/VPA ownership
  verification. IDs are transient request inputs, never database fields, browser
  persistence, logs or QuickChart parameters. The input clears after success and stays
  in the live control after confirmed failure/timeout so an authorized retry remains usable.
- `createAttempt` accepts `{kind:'upi-simulated',quoteId,expectedMoney,
  upi:{option:'qr'|'id',id:null|string,outcome:'success'|'failure'|'timeout'}}`.
  Existing quote review, exact Money, source, idempotency and uncertainty checks apply.
  Both ends require INR. Confirmed simulated failure/timeout permits a fresh quoted
  retry; lost HTTP responses remain uncertain and block new writes.
- `getUpiQr` with `{}` is an authenticated read through the existing payment service
  and Order Context. App State holds its PNG data URL in memory-only `payment.upiQr`.
  The backend fetches a bounded PNG from QuickChart using only the fixed text
  `EDS-UPI-DEMO-NOT-PAYABLE`. QR loading/failure offers retry or ID entry.
- Simulated attempts retain the six statuses but have `kind:'upi-simulated'`,
  `paymentVerified:false`, null provider/authorization/order status, and no provider
  evidence. Successful simulations have a local successfulAttemptId and make
  `canComplete` true for eventual POC Confirmation; this is not a verified charge,
  receipt or fulfillment. No Confirmation page is added here.
- Simulated records cannot use Razorpay verify/reconcile/resume. Status checks read
  local results. Genuine unresolved Card exposure still blocks UPI. Cart, checkout,
  historical records and the existing Card path are preserved.
- Schema 4 adds the local order kind, defaulting old rows to `razorpay-test`.
  Migration code is implemented; the private database has not been migrated and
  the running backend has not been restarted. Ordinary startup refuses older schemas.

### Isolated UPI Verification

Use the existing preview on port 4191; do not restart the private backend:

- `/test/payment.html?source=local&scenario=upi-id`
- `/test/payment.html?source=dummyjson&scenario=upi-qr`
- Additional scenarios: `upi-qr-error`, `upi-usd`, `upi-loss`, `upi-blocked`.

These are fictional fixtures with in-memory FX, a mock PNG and simulated backend
responses, not live QuickChart/provider evidence. Select UPI, choose an option,
enter `demo@poc` for ID, choose a Test Mode outcome and click Pay. Failure and
timeout allow retry; success is explicitly simulated. The production backend QR
fetch is covered with injected transport tests, not a live external request.

Focused browser runner: `node test/payment-journey.mjs --upi`. Existing Card
runner: `node test/payment-journey.mjs`. The sections below describe the historical
13.1 baseline; UPI availability and the nine-file runtime extension above supersede it.

## Authoring

Create `/payment` for DummyJSON and `/local/payment` for Local. Keep the existing
header/footer. Each page needs exactly one custom metadata pair:

| Metadata | |
| --- | --- |
| custom-meta-key | product-source |
| custom-meta-value | dummyjson |

Use `local` instead of `dummyjson` on `/local/payment`. A query parameter cannot
override production source metadata. Use actual DA Section breaks, not blank
paragraphs or Section Metadata tables:

```text
Section 1: existing Hero Banner with approved decorative image,
           semantic H1 "Payment", and description
           "Complete your payment securely to place your order."
SECTION BREAK
Section 2: Checkout Progress
SECTION BREAK
Section 3: Payment, Delivery Address configured as billing, Order Summary (no breaks)
```

Use the existing Hero Banner's image/heading/description authoring convention.
Do not add another Hero or change the shared Header/Hero implementation.

| Hero Banner |
| --- |
| Insert the approved decorative image |
| Payment |
| Complete your payment securely to place your order. |

Replace the image instruction with the actual approved image in DA. Format the
`Payment` cell as Heading 1, not a bold paragraph or literal Markdown `#` text.
The screenshot's surrounding composition is retained; card entry moves to the
hosted modal; annotations/sample prices are not authored. Billing uses the existing Address block.

| Checkout Progress |
| --- |
| |

Insert a Section break, then these three separate tables in the same section:

| Payment | |
| --- | --- |
| Heading | Payment Method |

| Delivery Address | |
| --- | --- |
| Address type | billing |
| Heading | Billing Address |
| Description | Enter your billing address. |
| Schema version | 1 |
| Fields | A real hyperlink to `/data/forms/address-fields.json` |

| Order Summary |
| --- |
| |

`Heading` is optional and defaults to `Payment Method`. Unknown/duplicate rows
fail closed. Do not author prices, currency, SDK URLs, keys, provider options or
customer schemas in Payment. Billing's schema belongs to its configured Address block.

The matching `/checkout` or `/local/checkout` must have matching source metadata
and exactly one Contact Information, Delivery Address and Shipping Method block.
Keep their existing schema-version/Fields/Methods tables and same-origin links:
`/data/forms/contact-fields.json`, `/data/forms/address-fields.json`, and
`/data/forms/shipping-presentation.json`. Payment reads that authored definition;
it does not duplicate it or insert fetched Checkout HTML into the page.

All commerce pages retain Cart, Checkout, Payment, Order Confirmation. Completion
comes from validated state, not the URL; Confirmation remains upcoming/unimplemented.

## Behavior And APIs

- `validateCheckoutDetails(input)` in `scripts/checkout/validation.js` is the pure,
  frozen business result `{errors:{contact,address,shipping}, reasons, valid}`.
  The existing default validator still requires unique mounted Checkout roles;
  its `navigationAllowed` remains false. It is not a navigation capability.
- `createPaymentEntry({state,document,source,fetchImpl?,loadFields?,loadShipping?})`
  exposes `getStatus()`, coalesced `load()` and final `dispose()`. It fetches the
  canonical same-source Checkout, validates metadata/unique rows/JSON links,
  and uses existing loaders and geography validators. Fetch is bounded to ten
  seconds and 256 KiB; redirects and cross-origin configuration are rejected.
  Generation/abort checks prevent stale loads from initializing schemas.
- `paymentDraftReady(state,now)` requires the existing recoverable customer draft,
  fixed thirty-minute lifetime and positive field ID/type allowlist. It does not
  extend expiry, persist extra required fields or infer validity from navigation.
  A newly required non-allowlisted field can intentionally block direct Payment.
- Shared Order Context adds `preparePaymentEntry()` and guarded/coalesced
  `proceedToPayment()`. The latter revalidates mounted Checkout, refreshes the
  existing catalogue/pricing/coupon pipeline, awaits settlement and checks draft
  recoverability before canonical navigation. Changed prices stop for review.
- Existing `initializePayment(service?)`, `preparePaymentReview()`,
  `acceptPaymentReview(quoteId)`, `invalidatePaymentReview()` and
  `executePayment(operation,input,options)` work with active source-matched
  Checkout/Payment consumers. Recovery can work with invalid customer details;
  invalid details cannot request a quote or create a new attempt.
- Quote acceptance is explicit and memory-only. Exact payable Money and all five
  existing breakdown components must match the shared order; there is no parallel
  arithmetic, FX fallback, authored price or customer data in quote requests.
- State's memory-only `payment.binding` is established only by an accepted explicit
  create/resume response. `selectPayment().currentCartAttemptId` requires its exact
  checkout/source association. History/recovery alone never binds to the live Cart.
  Relevant edits clear binding/review. No persistence payload changes are made.
- `createRazorpayCheckout({document,load?,now?})` exposes
  `open({attempt,quote,isCurrent,onVerify,onDismiss,onFailure})` and `close()`.
  It lazily coalesces the official Standard Checkout SDK load only on explicit Pay,
  enforces one modal owner, test keys, exact Money, fresh authorization and pending
  attempt identity. Callback data is transient, order-correlated and once-only;
  stale source/checkout/attempt callbacks and late loads cannot affect a new launch.

Cards use hosted Standard Checkout, never inline PAN/expiry/CVV inputs. UPI is the
INR-only simulation above; COD uses unpaid acceptance as described above. No PII prefill, remembered customer or automatic
SDK retry is enabled. Backend projections alone determine Pending, Processing,
Successful, Failed, Cancelled and Timed out. Dismissal records the existing cancel
intent, not provider cancellation or an invented Cancelled state; explicit recovery
is required and focus returns to its control. Verified success preserves Cart and
customer details and does not create Confirmation, fulfillment or a receipt.

Page hide closes the owned modal and invalidates acceptance; persisted pages keep
one subscription. Visible/BFCache return refreshes schemas/state and recovers only
after activation, without automatic create/resume, polling or renewed acceptance.
Removal/redecoration releases subscriptions, timers, observers and ownership.
Unknown write outcomes remain uncertain; never create a blind replacement attempt.

Payment Summary is read-only and shares the existing compact products/totals.
There is one Pay action. Payment and Summary share the responsive 2:1 composition;
Summary sticks only when its whole height fits below the measured header.

## Preview And Verification

Existing production-shaped preview: `node test/order-summary-preview.mjs 4191 --production`.
Do not start a duplicate server when that port is in use. The isolated fixtures are:

- http://localhost:4191/test/payment.html?source=local
- http://localhost:4191/test/payment.html?source=dummyjson

These install fictional transport and SDK doubles. Their financial values, product
image, minimal navigation and screenshots are test evidence, not published content.
Canonical `/payment` and `/local/payment` aliases use `test/payment-page.html` in
the updated preview server; an older running server needs restarting before those
new aliases are available. No DA pages have been created or published by this work.

Native: `node --experimental-vm-modules --test test/*.test.mjs`. The VM flag is
required by existing State/selector harnesses; omitting it is not a valid full run.
Strict: `npx tsc -p tsconfig.product-discovery.json` and
`npx tsc -p tsconfig.forms.json`. Browser:
`node test/payment-journey.mjs` uses the existing temporary Playwright installation.
The production Checkout runner and existing Cart/Summary/forms/discovery/foundation
fixtures remain required regressions.

### Acceptance Evidence

| Check | Actual Result |
| --- | --- |
| Full native, VM flag enabled | 918 passed, zero failed/skipped |
| New Payment entry/adapter native | 7 passed |
| Payment browser, both sources | 99 assertions; 10 viewport checks; zero page errors |
| Production Checkout/navigation/sticky | 103 assertions; 26 layouts; zero page errors |
| Cart | 81 assertions |
| Order Summary | 203 assertions on final isolated legacy-preview rerun |
| Forms / Contact / Address / Shipping | 44 / 161 / 252 / 242 assertions |
| Checkout Integration, unchanged assertions | 238 assertions |
| PDP | Both sources; 38 documents; empty error arrays |
| Header | 249 assertions |
| Listing / Search-Filter / Comparison | 45 / 42 / 17 tests per source; zero failures |
| Foundation, four isolated variants | 24 + 7 per source = 62 assertions |
| Product Discovery / Forms strict | Both pass |
| Scoped runtime/new-Payment-test ESLint and CSS | Pass |

Payment checks cover native keyboard selection, explicit quote acceptance, exact
shared Money, all six backend states, repeated persisted-event cycles, dismissal
focus, failed SDK retry, stale-load/callback guards, invalid-customer status recovery,
dynamic required fields, draft expiry, real Checkout return and refresh. Financial
transport/provider requests cannot escape the fictional fixtures. Screenshot/layout
checks cover 320, 390, 768, 1280 and 1440 widths, including short viewports: no overlap,
horizontal overflow or clipped controls; sticky only when fully fitting.

Legacy test-file lint debt accepted in 13.0 is not broadly formatted or reopened.
Only approved new-code formatting was applied; the scoped diff contains no unrelated
formatter rewrites. The manifest below is relative to the accepted task baseline,
not an assertion that the already-dirty worktree contains only these files.

The existing legacy preview on 4190 stopped responding during the final batch.
Summary was rerun unchanged on a fresh temporary legacy preview at 4193 and passed
all 203 assertions; its owned browser and temporary preview were then removed.
The failed preview/process attempts are not counted as passing gates. Existing
production-shaped preview 4191 was left running and unchanged.

Payment lifecycle evidence distinguishes synthetic persisted page-transition events
from actual cross-document Back/forward navigation and reload; it does not claim a
confirmed browser BFCache cache hit. Desktop/mobile screenshots are generated under
the OS temporary directory as `payment-13-1-{local,dummyjson}-{1440,390}.png`.

The default foundation permits only the approved localhost 3000/4191 frontend to
backend 3001. This implementation/test pass does not contact that backend or load
the real SDK. Remote hosting, provider-account/currency eligibility, actual sandbox
SDK handoff and protected order resumption require separate approval/verification.
No provider order or real payment is created. Security policy is not widened.

## Exact Block 13.1 Manifest

Eleven created files:

1. `blocks/payment/payment.js`
2. `blocks/payment/payment.css`
3. `blocks/payment/README.md`
4. `scripts/checkout/payment-entry.js`
5. `scripts/utils/razorpay-checkout.js`
6. `test/payment-entry.test.mjs`
7. `test/razorpay-checkout.test.mjs`
8. `test/payment.html`
9. `test/payment.browser.js`
10. `test/payment-page.html`
11. `test/payment-journey.mjs`

Twenty-four modified files:

1. `scripts/config/checkout.js`
2. `scripts/checkout/validation.js`
3. `scripts/utils/order-context.js`
4. `scripts/state/app-state.js`
5. `scripts/models/order.d.ts`
6. `scripts/models/payment.d.ts`
7. `scripts/selectors/payment-selectors.js`
8. `blocks/order-summary/order-summary.js`
9. `blocks/checkout-progress/checkout-progress.js`
10. `styles/styles.css`
11. `test/app-state.test.mjs`
12. `test/order-context.test.mjs`
13. `test/checkout-validation.test.mjs`
14. `test/product-navigation.test.mjs`
15. `test/payment-selectors.test.mjs`
16. `test/product-contracts.ts`
17. `test/checkout-journey.mjs`
18. `test/payment-foundation.browser.js`
19. `test/order-summary-preview.mjs`
20. `test/checkout-integration-preview.js`
21. `scripts/checkout/README.md`
22. `blocks/order-summary/README.md`
23. `README.md`
24. `.github/skills/product-discovery-development/SKILL.md`