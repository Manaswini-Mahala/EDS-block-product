# Order Summary (Current: Block 13.1)

Shared financial summary: original Cart presentation and Block 12.4 compact Checkout.
App State remains the only in-memory owner; the block never fetches a catalogue,
requests FX, reads storage, or owns Cart/customer data. Proceed to Checkout
is enabled for a verified, saved Cart through final Order Context revalidation.
Checkout's Proceed to Payment now uses final mounted validation, settled shared
pricing and a recoverable customer draft. On Payment, Summary is read-only compact
products/totals, without coupon mutations, customer-clear controls or a duplicate
Pay action. See the [Payment contract](../payment/README.md) for the current
35-file manifest, authoring and fictional-only verification boundary. No backend,
deployment or publishing changes are included.

Coupon Apply/Replace and Remove actions reuse the shared toast utility and stylesheet.
Notifications follow successful user-triggered commits only, never hydration or
totals recalculation. Reapplying the same coupon stays quiet; newer actions supersede
pending feedback. Removal uses the shared neutral icon, and all coupon toasts share
the existing single-notification timer, responsive positioning and dismissal behavior.
Coupon validation/eligibility failures remain inline. The full-width outlined Remove
button and the coupon input/Apply layout are unchanged.

## Block 12.4 Compact Checkout

Valid source-matched Checkout routes render keyed current Cart products: actual
80px image/fallback, name, concise specifications/subtitle or brand/category, quantity
and existing line Money. Description is fallback-only and visually limited to two
lines. Quantity/line total share a wrapping row beside the image, with tighter row
padding. Heading/subtotal show item count with singular wording. Selected Shipping
label/charge and totals reuse selectors/shared quotes; rounding/reconciliation below
are unchanged. Saved for Later is excluded. Checkout mounts no coupon input/replacement
form; applied-coupon removal uses State with existing stale-result protection.
Only Checkout displays canonically free Shipping as Free when prices are ready and
labels tax from existing authoritative `taxBasisPoints / 100`. The purple Total Payable
section and all amounts/calculations remain unchanged; Cart retains its original UI.

Summary participates in existing Order Context's Checkout-only registration.
Exactly one authored and active mounted Summary is required alongside Contact,
Address and Shipping. Validation readiness is not navigation permission. Proceed to
Payment was disabled in the historical 12.4 baseline; 13.1 enables guarded navigation. Cart
coupon controls, lifecycle and layout remain unchanged.

See [combined Checkout documentation](../../scripts/checkout/README.md) for APIs,
participation/focus, the current 32-file manifest, privacy and Windows CMD setup.
Legacy toolbar previews: http://localhost:4190/local/checkout and http://localhost:4190/checkout.
They are isolated regression fixtures, not published integration evidence. Block 12.5
production integration and reviewed session drafts are described in the current
[Checkout contract](../../scripts/checkout/README.md). Payment/Billing and order
creation remain excluded. The current manifest is 5 created / 27 modified / 32 total,
including the separately approved one-line selector VM harness dependency.

## Production Actions And Layout

Cart's action announces verification and prevents duplicate activation. Changed
merchandise prices or payable amount/currency stop for review, then allow an eligible
fresh retry. Catalogue/pricing/coupon work must settle before navigation. Failures
stay on Cart with its existing Refresh/storage recovery; exact source validation
precedes same-origin `/checkout` or `/local/checkout` navigation.

Checkout Summary exposes Validate Checkout, a stale/current result, customer draft
recovery/retry, Clear checkout details and Return to Cart. It never directly accesses
storage or duplicates validators. Customer drafts use only State's reviewed session
storage service; Clear preserves merchandise and checkout preferences. Validation
alone is not permission to navigate; 13.1 uses Context's final handoff checks.

Compose Contact, Address, Shipping and Summary in one authored section. Global
composition is 2:1 from 900px and stacks below it. Sticky positioning applies only
when the entire Summary fits below the measured header; tall content stays in normal
document flow. Repeated decoration/removal cleans subscriptions and resize observers.
Production-shaped preview: `node test/order-summary-preview.mjs 4191 --production`.
Start at http://localhost:4191/local/ or http://localhost:4191/ and use actual links.

## Exact DA.live Composition

Use the existing `/cart` document with exactly one `product-source` custom
metadata pair set to `dummyjson`. Use `local` on `/local/cart`. Keep the working
metadata, header and footer unchanged. Queries cannot override the source.

In DA's document editor, use **Section** in the edit menu to insert the two
section breaks shown below. This is a real section break, not an empty paragraph
or a Section Metadata table. Do not insert a section break between Cart and
Summary. The [editor documentation](https://www.aem.live/docs/ew/authoring/document-editor)
describes the Section control.

```text
Section 1: the existing, independently authored Hero Banner
SECTION BREAK
Section 2: Checkout Progress table
SECTION BREAK
Section 3: Shopping Cart table, then Order Summary table
```

The Hero remains a generic block: optional decorative image row, authored heading
and authored description. Retain the existing purple gradient, styles,
responsiveness and image hiding below 600px. Do not replace its content from
Cart State or author a second Hero.

Add these separate, one-column tables. Each has a block-name header and one blank
body cell; no configuration, Currency, product, coupon, shipping or totals rows.

| Checkout Progress |
| --- |
| |

Insert a section break here.

| Shopping Cart |
| --- |
| |

No section break here.

| Order Summary |
| --- |
| |

The existing optional Cart `Continue shopping` row may remain. Keep its actual
same-source link, not instructional placeholder text. EDS generates separate
wrappers inside a single `.shopping-cart-container.order-summary-container`
section. At 900px and above they form a 2:1 grid; below 900px Summary follows
Cart. Extra authored content spans the section. Duplicate pairs stack rather
than creating ambiguous columns. The integrated fixture demonstrates the raw
three-section DOM in [test/order-summary.html](../../test/order-summary.html).

No DA.live document was created, modified, previewed, deployed or published.

## Rules And Rounding

Current normalized selling prices are authoritative. DummyJSON
`discountPercentage` is never subtracted again. Saved for Later is excluded.
Price-change notifications remain notification-only, not an eligibility block.
Missing, unsafe or partial prices fail closed; stock/freshness eligibility stays
separate from price calculation, persistence readiness and workflow availability.

All canonical amounts are safe-integer USD cents. Arithmetic uses BigInt and
explicit half-up rounding. Coupon rules have one authority: `data/coupons.json`.
TECH10 discounts merchandise by 10%, capped at USD200. COUPON discounts merchandise
by 10% without a cap. No coupon rules are duplicated in checkout JS or UI blocks.
FLAT10 subtracts USD10, capped at the merchandise subtotal. SAVE15 gives 15% on
merchandise subtotals of at least USD100, capped at USD50, until
2027-12-31T23:59:59Z. EXPIRED10 ended at 2026-01-01T00:00:00Z. Minimums exclude
shipping and tax; all rule amounts remain canonical USD cents.
Mock tax is 18% of discounted merchandise, excluding shipping. All three mock
methods are available without geography, postal-code, cutoff or other invented
restrictions: Standard free / 3-5 business days; Express USD9.99 / 1-2 business
days; Same-Day USD14.99 / Same day. Standard is default. Block 11 has no shipping
selection UI. Future selection must use State, not mutate block-local copies.
The shipping eligibility type permits later extension without imposing rules now.

Approved displayed-component reconciliation:

1. Keep existing Cart/PDP displayed unit and line prices unchanged.
2. Displayed subtotal sums the displayed Cart line totals.
3. Convert canonical discount, tax and shipping individually through the Currency
   Service, using the same document quote and half-up rounding.
4. Displayed Total Payable = subtotal - discount + tax + shipping.
5. Keep canonical USD grand total independently unchanged.

The displayed total can differ by a few minor units from separately converting
the canonical grand total. No rounding-adjustment row or canonical allocation is
used. Pending/expired pricing or coupon validation never produces partial totals.

## State, Validation And Recovery

`initializeCheckoutPreferences`, `applyCoupon`, `removeCoupon` and
`retryCheckoutPersistence` and `revalidateCoupon` are App State commands. `checkout.coupon` holds only the
attempt (`code`, status, fingerprint, message); `checkout.appliedCoupon` is the one
successfully validated definition/fingerprint or null. There is no second store.
An invalid attempt retains its input/error, has no success/Remove state of its own,
and is never written as an applied preference. A failed replacement leaves the
previous applied coupon, discount and persisted code unchanged. Removal clears the
application and preference, restores totals and input focus, and cancels stale work.

Validation is async, coalesces duplicate pending applications, ignores stale results
after removal/replacement, and revalidates relevant Cart/catalogue changes. Only a
validated applied code is saved, never a granted discount. Restoration treats the
saved code as an unverified attempt; no discount/Remove action appears until it
validates again. Errors are retryable by applying again. Pending replacement keeps
the previous complete, validated totals; first application/revalidation waits.
Input drafts and focus are preserved during unrelated updates.
Expiry is checked with an injectable clock, including after async validation. The
shared Order Context owns one cancellable deadline timer, pauses it while hidden,
revalidates on visible return and clears it on disconnect. Final Cart, Checkout and
Payment checks revalidate coupons; changed totals require review. Invalidated
applications lose their discount and show an explanation on all three summaries.
Minimum thresholds use the current shared pricing quote and configured display currency.
Backend eligibility independently receives the trusted canonical subtotal and clock.

### Coupon Configuration

The version-1 schema supports percentage and fixed definitions, retaining existing rules:

```json
{
   "version": 1,
   "coupons": [
      { "code": "TECH10", "type": "percentage", "basisPoints": 1000, "active": true, "maximumDiscountMinor": 20000 },
      { "code": "COUPON", "type": "percentage", "basisPoints": 1000, "active": true, "maximumDiscountMinor": null }
   ]
}
```

1000 basis points means 10%; caps use canonical USD cents, and null means uncapped.
Definitions require uppercase unique codes (1-64 characters), a boolean active flag
and either `type: percentage` with integer `basisPoints` from 1 through 10000, or
`type: fixed` with positive safe-integer `amountMinor`. `maximumDiscountMinor` and
`minimumSubtotalMinor` are optional nullable nonnegative safe-integer USD cents.
`expiresAt` is an optional nullable real UTC ISO timestamp; missing/null means no
expiry, and reaching the timestamp makes the coupon ineligible. Unknown fields and
invalid definitions/duplicates reject the entire
configuration. Inactive definitions validate structurally but cannot be applied.

`scripts/config/coupons.js` exposes `validateCouponConfiguration(value)`,
`isCouponDefinition(value)`, `isCouponCode(value)`, `createCouponConfigurationLoader({fetchImpl})` and one
default loader. Imports/construction never fetch. The loader resolves the JSON
relative to its module, coalesces concurrent calls, caches successful frozen data,
and uses a ten-second abort timeout through body reading. Failed requests/parsing/
validation clear the pending cache for explicit retry, without fallback rules.
Success is cached for the document lifecycle; reload to load changed definitions.
Both catalogue sources use this same configuration, independently of product data.

The existing mock Coupon Service accepts injectable `loadConfiguration` and `now` and
returns the validated definition only on success. State owns its application;
`calculateOrderTotals(snapshot, definition = null, shippingMethodId = 'standard')`
remains synchronous and receives that definition rather than looking up a code or
loading configuration. Currency rounding, merchandise/tax order and shipping are
unchanged. Missing/unavailable/malformed configuration produces a retryable inline
error and cannot grant a new or restored discount.
Discounts are limited by both the configured cap and merchandise subtotal before tax.
Negative displayed totals still fail closed, and the backend still rejects zero-payable
orders. Frontend and backend use the same 64-character coupon-code validation.

Only these source-scoped keys are added:

```text
product-discovery.checkout-preferences.v1.local
product-discovery.checkout-preferences.v1.dummyjson
```

Their exact payload is `{ version: 1, source, shippingMethodId, couponCode }`.
Reads never write. Invalid/unreadable data remains protected until explicit
`Replace unreadable preferences`; failed writes retain session selections and
offer retry. No customer data, catalogue, totals, quote, order, entitlement or
payment details are persisted. Commerce v2 keys/schema, absent-v2-only migration,
v1 backup and commerce unreadable-data protection are unchanged.

The document-shared order context reuses Cart selectors, pricing and the existing
ref-counted commerce lifecycle. It does not own application state. Invalid routes
and future steps remain passive. Last-consumer cleanup removes subscriptions;
redecoration is idempotent and detached controls cannot mutate State.

## Later Consumers

Reuse `calculateOrderTotals`, `selectOrder`, the document context, central checkout
configuration and readonly types in `scripts/models/order.d.ts`. Checkout and
Payment can consume the same Money/readiness data later. Compact Checkout already
uses the same renderer; Shipping selection uses State and combined validation uses
existing Order Context. Progress completion must come from validated workflow state,
never URL. Block 12.4 validation does not enable navigation.

Future Checkout composition: authored Hero, separate Progress section, then
independently authored Checkout sections and compact summary. Block 12.4's test
fixture demonstrates those sections, not live DA authoring. Future Payment follows
the same pattern with its own form. Future Confirmation must consume a frozen
completed-order snapshot (`CompletedOrderSnapshot`), never mutable live Cart.
Block 12.5 and Payment/Confirmation are not built.

## Validation And Local Preview

```sh
node --experimental-vm-modules --test test/*.test.mjs
node node_modules/typescript/bin/tsc -p tsconfig.product-discovery.json
node node_modules/eslint/bin/eslint.js <changed-js-files>
node node_modules/stylelint/bin/stylelint.mjs styles/styles.css blocks/order-summary/order-summary.css blocks/checkout-progress/checkout-progress.css
node test/order-summary-journey.mjs <path-to-existing-playwright>
node test/shopping-cart-journey.mjs <path-to-existing-playwright>
node test/header-journey.mjs <path-to-existing-playwright>
node test/pdp-journey.mjs <path-to-existing-playwright>
node test/order-summary-preview.mjs 4174
```

Preview `/local/cart` or `/cart` at `http://localhost:4174`. The dev-only server
aliases the integrated fixture, supplies a USD homepage Currency row and minimal
nav/footer, and serves unchanged source assets/catalogues. It never seeds or
overwrites commerce storage. A new origin therefore starts with an empty Cart.
The isolated browser journey seeds only its own test contexts and mocks network
boundaries; its screenshots are not production catalogue/DA verification.

Both sources are exercised at 320, 360, 600, 768, 900, 1280 and 1440px. Screenshots
are generated in the OS temp directory as `eds-order-<source>-<width>.png`.
The referenced Checkout and Payment screenshots were not attached: visual
comparison against them cannot be claimed. Styling follows existing tokens.
Live DA composition, production media, real backend inventory, FX-provider uptime,
native toolbar zoom and future checkout/payment workflows remain unverified.

## Block 11 File Inventory

Paths below are relative to the repository. Earlier Block 10/user edits are not
presented as new Block 11 work.

```text
Added:
blocks/checkout-progress/checkout-progress.js
blocks/checkout-progress/checkout-progress.css
blocks/checkout-progress/README.md
blocks/order-summary/order-summary.js
blocks/order-summary/order-summary.css
blocks/order-summary/README.md
scripts/config/checkout.js
scripts/models/order.d.ts
scripts/selectors/order-selectors.js
scripts/services/checkout-persistence-service.js
scripts/services/coupon-service.js
scripts/controllers/order-context.js
test/checkout-persistence-service.test.mjs
test/order-context.test.mjs
test/order-selectors.test.mjs
test/order-summary-journey.mjs
test/order-summary-preview.mjs
test/order-summary.html

Extended in place:
scripts/models/product-discovery.d.ts
scripts/models/services.d.ts
scripts/services/currency-service.js
scripts/state/app-state.js
scripts/utils/product-navigation.js
styles/styles.css
test/app-state.test.mjs
test/product-selectors.test.mjs
test/product-contracts.ts
blocks/shopping-cart/README.md
README.md
.github/skills/product-discovery-development/SKILL.md
```

## Recorded Validation

| Check | Result |
| --- | --- |
| Complete native suite | 818 passed, 0 failed, 0 skipped |
| Integrated Order Summary journey | 203 assertions, both sources, no page errors |
| Existing Cart journey | 81 assertions, both sources |
| Existing Header journey | 249 assertions |
| Existing PDP journey | 38 document loads; keyboard/wheel/touch passed; no errors |
| Listing / filters / comparison browser runners | 45 / 42 / 17 passed for each source |
| PDP browser runner | 307 passed; two touch-binding skips covered by separate journey |
| Hero / AI recommendation browser runners | 11 / 9 passed |
| Strict typecheck | Passed |
| Scoped ESLint / three touched CSS files | Passed |
| Tracked/untracked whitespace checks | No whitespace errors; Git LF/CRLF warnings only |
| Hero, vendored AEM and package diff guard | Unchanged |

Four supported currencies have native component-reconciliation coverage. The
integrated journey captures 14 screenshots across both sources and seven widths,
including coupon/reload/race, Saved exclusion, stock/stale-price eligibility,
storage recovery, source isolation, duplicate-pair fallback and detached cleanup.
No screenshot-reference fidelity or native-toolbar-zoom claim is made.

## Coupon And Progress Correction Files

This follow-up leaves Hero, authoring, product data, pricing/rounding, tax, shipping,
commerce v2, Cart/Saved behavior, Header and the user's preview server code intact.
Proceed remains disabled. No DA.live document or deployment was changed.

```text
Created:
data/coupons.json
scripts/config/coupons.js
test/coupon-config.test.mjs

Modified:
blocks/checkout-progress/checkout-progress.css
blocks/checkout-progress/README.md
blocks/order-summary/order-summary.js
blocks/order-summary/order-summary.css
blocks/order-summary/README.md
scripts/config/checkout.js
scripts/services/coupon-service.js
scripts/selectors/order-selectors.js
scripts/state/app-state.js
scripts/models/order.d.ts
test/app-state.test.mjs
test/product-selectors.test.mjs
test/product-contracts.ts
test/order-selectors.test.mjs
test/checkout-persistence-service.test.mjs
test/order-summary-journey.mjs
test/order-context.test.mjs
README.md
.github/skills/product-discovery-development/SKILL.md
```

The layout root cause was desktop `flex-direction: column` plus a top border on
each step. The functional root cause was saving/assigning the attempted code
before validation and deriving Remove from a non-empty code. The corrected
lifecycle and configuration above replace those behaviors without new workflow.