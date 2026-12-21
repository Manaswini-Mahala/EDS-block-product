# Payment

The existing Payment block demonstrates simulated Card, UPI and Cash on Delivery.
No real payment is taken. Card and both UPI choices call the configured external
MockAPI from the backend; COD is accepted locally.

## Phase 8G.3: customer transport and recovery

Browser payment now uses the unified customer runtime on localhost **3003**:
`POST /v1/customer/orders`, owned submission/order GETs, `/v1/customer/upi/qr`
and GET-only unresolved discovery `/v1/customer/submissions?source=local|dummyjson`.
No anonymous fallback or hosted customer payment enablement exists.
See [current architecture, contracts, inventory and validation](../../README.md#phase-8g3-customer-payment-integration).

The shared Customer HTTP Service preserves credentialed requests, single-use CSRF,
timeouts/cancellation, bounded responses and final guards. Payment Service keeps payment
validation and sanitized errors; the existing workflow retains fresh checkout/pricing/
stock/coupon/billing checks. Only fixed validated synthetic fulfilment reaches the backend.
Customer identity is never supplied as ownership authority, and card/CVV/UPI credentials
remain browser-only. Backend ownership attestations detect stale cross-tab cookie identity.

Owner/source v2 references preserve original purchased-line provenance. Unknown payments
remain locked and GET-only across logout, refresh and switching. Network errors, missing
references and cancellation cannot prove failure; no login/restoration event replays POST.
Confirmation is protected and historical; COD is accepted, not paid. Without matching
original provenance, confirmed orders display cart cleanup pending.

Older anonymous endpoint/raw-marker descriptions below are historical Block 13 contracts,
not current browser integration or permission to bypass customer authorization.

## Payment UI

Method cards use accessible radios, purple selected styling and inline SVG icons.
Card fields accept only the existing approved fictional values; UPI retains its ID
format validation and non-payable QR. A visible disclaimer below the method controls
states: "Demonstration only. Use fictional payment information. No real payment will
be processed."

**Payment Simulation Controls** is a native, initially collapsed disclosure below
the disclaimer. Its vertically arranged radios default to Success and retain their
selection when collapsed or when methods change. Card and UPI share Success, Failure
and Timeout. COD retains only its existing passing/failing simulated contact check,
labelled as successful/failed outcomes; it does not offer Timeout. Expanding or
changing simulation controls does not reset a submission or alter its recovery ID.
During an active request, method, form and simulation controls are disabled.

Shared feedback uses icons and text alongside red failure, amber timeout/uncertain,
and purple processing styles. Confirmed failures/timeouts retain retry instructions;
unknown results retain the existing check-before-retry recovery guidance. Error
feedback uses an alert live region; other status updates remain polite. Inputs use
the existing validation rules, inline messages and `aria-invalid` styling.

Card fields keep independent inline errors associated with their controls. Focus and
initial typing are quiet; blur reveals only that field's error, and reviewed fields
revalidate while typing. Pay validates all active fields and focuses the first invalid
control before billing validation or submission. UPI ID uses the same timing; QR and
COD retain their existing readiness and supported simulation controls. Card acceptance
still requires the exact approved fictional values shown above the form.

The shared [payment constants](../../scripts/constants/payment-constants.js) own the
fictional card data, UPI ID rules/messages and payment identity/QR size bounds.
These are demonstration values, never real credentials or customer information.

Independent billing completeness is separate from recovered-checkout verification.
Choosing a different billing address shows its fields without a checkout error.
A payment attempt with incomplete billing reveals the existing field errors and
focuses the first invalid field without creating a submission. Full billing and
draft readiness remain mandatory in Order Context before payment processing.
Switching address modes clears only reviewed field feedback, not saved independent
values; contact, delivery and genuine checkout-recovery errors remain blocking.

## Submission Flow

Pay revalidates the mounted Checkout/Billing details, current merchandise, pricing,
currency, shipping and coupon through the existing App State and Order Context.
The backend recalculates the total using shared selectors/configuration and rejects
stale payable Money before creating an order.

Mock mode uses these routes:

- `POST /v1/orders`, with a UUID `Idempotency-Key` and `{source,items,shippingMethodId,couponCode,expectedMoney,payment}`.
- `GET /v1/submissions/{submissionId}` to recover the same submission after a lost response.
- `GET /v1/orders/{orderId}` to reload a completed confirmation.
- `GET /v1/upi/qr` for the fixed, non-payable demonstration QR.

The UPI payload includes only `option` and outcome. UPI ID format is checked in the
browser and the ID never enters a request or storage. Card values stay in the browser
and are never sent to the backend or stored. The backend holds MockAPI credentials
and sends only `{}` to the Card/UPI endpoint. COD never calls MockAPI.

Success persists one completed order snapshot, removes purchased quantities once
using the order ID, associates the existing checkout draft for delivery/contact
rendering, then navigates to `?orderId=...`. Refresh loads the same order and the
idempotent cart marker prevents a second removal. Failure and simulated timeout
retain cart/details and permit a new submission. For interrupted submissions, Pay
checks the existing submission ID before any new submission. Stale `processing`
records become `unknown` after 30 seconds; they do not block later purchases.

Order Context composes the internal `scripts/checkout/payment-workflow.js`. It owns
recovery-before-submission, compatible-operation admission and successful-order
coordination through existing context/state commands. The Payment block collects
input, validates fictional fields only when another POST is needed, presents typed
outcomes and owns activation-checked navigation. Recovery remains available through
**Check Payment** even with an empty cart or incomplete current checkout fields;
this never relaxes validation for a new submission.

`scripts/services/payment-recovery-service.js` owns the existing source-scoped
`product-discovery.payment-submission.v1.<source>` localStorage key and raw UUID
value. Its document-context memory fallback survives view replacement. It reports
empty, unavailable, inaccessible and malformed storage separately; ownership checks
and conditional removal protect newer markers, but are not cross-tab transactions.
Confirmed failed/timed-out attempts may retire a memory-only marker despite denied
storage so a newly authorized attempt can proceed. Durable or newer markers and
successful/uncertain recovery evidence retain their existing safeguards.

Backend completion and local cleanup are separate outcomes. Cart persistence or
journal-finalization failure leaves the order successful and retains matching recovery
evidence. Retrying recovers the order and resumes the existing journal, never another
payment. Failed marker acknowledgement likewise retains evidence after reconciliation.
Confirmation can repair cleanup; it only acknowledges a marker after checking its
submission ID maps to that same order/source. Optional lookup/cleanup failure does not
invalidate the confirmation. Memory-only evidence cannot survive browser closure.

### Asynchronous Ownership

App State registers requests before publishing processing state. Reset retires old
publication, not backend processing or the original caller's result. The newest
started order operation owns the payment projection across submission, recovery and
order-lookup keys; coalesced calls do not retake ownership. QR caching is independent.
Retired finalizers cannot remove replacement requests.

Order Context retains its existing last-consumer transport cleanup. Aborting a POST
response does not cancel the backend order; transport uncertainty still requires
recovery with the saved submission ID. Successful results associate customer details
only while the originating draft/details identities remain unchanged, valid and
unexpired, and the payment projection still identifies that submission/order.
Skipped association never changes a successful payment into failure.
Genuine contact, delivery, independent billing and billing-mode edits invalidate an
earlier association before publication; no-op edits and unrelated updates preserve it.
Failed persistence never writes changed details under the earlier order association.

Payment views check activation/content ownership after asynchronous work and before
follow-on submissions, feedback, cart reconciliation or navigation. Retired views
retain recovery evidence; a replacement checks the saved submission before retrying.
Marker removal compares the expected ID so older work cannot remove newer evidence.
Confirmation reuses its generation checks after catalogue refresh and for clipboard
and image callbacks. Its historical totals and journaled cart reconciliation remain
independent of current catalogue pricing.

Mock mode stores orders in the isolated `%USERPROFILE%\\.eds-payment-private\\payments-poc.sqlite`.
The existing `payments-mock.sqlite`, Razorpay database, credentials, legacy files
and dependency are untouched. The active POC routes do not create payment sessions,
persist quotes, or retain historical attempts.

## Authoring

Create `/payment` for DummyJSON and `/local/payment` for Local with exactly one
matching `product-source` metadata pair. Keep the existing Header and Hero, then
separate sections for Checkout Progress and the shared Payment, Billing Address,
and Order Summary composition. Do not add a new Billing block: author exactly one
existing Delivery Address configured as `Address type | billing` between Payment
and Order Summary. Keep its schema-version and Fields link to
`/data/forms/address-fields.json`. Checkout retains its existing Contact,
Delivery Address and Shipping Method blocks. No DA.live content was changed for
this implementation.

## Focused Checks

From `EDS-payment-backend`:

```cmd
node --test test/poc-orders.test.mjs
```

From `EDS-block-product`:

```cmd
node --test test/payment-service.test.mjs test/payment-selectors.test.mjs test/product-navigation.test.mjs
node --experimental-vm-modules --test --test-name-pattern="current payment submission|uncertain current payment submissions|Billing state shares address rules" test/app-state.test.mjs
npm.cmd run typecheck:product-discovery
node --experimental-vm-modules --test --test-concurrency=1 test/payment-ui.test.mjs
node --experimental-vm-modules --test --test-concurrency=1 test/payment-billing.test.mjs test/order-confirmation.test.mjs
node --test --test-concurrency=1 test/payment-workflow.test.mjs test/payment-recovery-service.test.mjs
```
