# Payment

The existing Payment block demonstrates simulated Card, UPI and Cash on Delivery.
No real payment is taken. Card and both UPI choices call the configured external
MockAPI from the backend; COD is accepted locally.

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
```
