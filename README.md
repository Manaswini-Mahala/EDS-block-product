# EDS Block Product Application

## Current architecture

This is a vanilla Adobe Edge Delivery Services storefront with reusable blocks under `blocks/`, shared runtime code under `scripts/`, catalogue data under `data/`, and browser/native fixtures under `test/`. The application supports Local JSON and DummyJSON sources, exact source-matched routes, and shared immutable App State.

## Key application areas

- `blocks/`: reusable Header, Product Listing, PDP-related blocks, Shopping Cart, Checkout sections, Checkout Progress, Payment, Order Summary and Order Confirmation.
- `scripts/state/app-state.js`: commerce, checkout, wishlist, saved-for-later, payment, draft and persisted collection state.
- `scripts/state/internal/payment-commands.js`: one factory instance composed by App State owns payment commands and private request/generation/projection tracking. Consumers keep importing the public facade; the internal module receives live payment reads, payment-only publication and source resolution, never its own application state or Pub/Sub.
- `scripts/state/internal/checkout-details-commands.js`: one factory instance keeps customer schema ownership, draft restoration, persistence and expiry together. It receives live state, details/draft-only publication and resolving source selection; public commands remain direct App State aliases, with no separate snapshot or Pub/Sub.
- `scripts/state/internal/checkout-preferences-commands.js`: one factory instance owns shipping preferences and the complete coupon lifecycle, using live state, checkout-only publication and non-resolving source selection. App State registers its internal reconciliation callback once through the centralized subscription mechanism; consumers retain the same public facade.
- `scripts/services/`: catalogue, product pricing, currency, checkout draft, payment transport and persisted-commerce services.
- `scripts/selectors/`: cart, order, payment, product and pricing projections.
- `scripts/controllers/order-context.js`: shared route, state, pricing, checkout, payment and confirmation orchestration.
- `scripts/checkout/`: checkout entry, validation and mounted billing/contact/address composition.
- `scripts/constants/`: dependency-free payment, product, form and runtime fixed values; configurable behavior stays in `scripts/config/`, authored content in DA.live and simple implementation-specific values local.
- `data/products.json`: Local catalogue presentation and stock data.
- `data/product-enrichment.json`: approved enrichment that is API-first for DummyJSON and additive for missing presentation fields.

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
[App State](scripts/state/app-state.js). Passing coverage is 61/96 implementations
(63.5%), retaining all 60 previously protected implementations and adding the shared
Swatch renderer. App State uses the existing readonly snapshot contract,
typed publication/subscription boundaries and pending requests; its single snapshot,
55 public exports and command-factory ownership remain unchanged.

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

## AI Product Recommendation block (static UI)

This phase provides only an authored, responsive UI. It does not search, fetch
products, call AI/API services, produce recommendations, or connect to shared
Product Discovery state/context. All heading, placeholder, button, label, and
suggestion content comes from DA.live; missing content has no hardcoded fallback.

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

The input accepts text locally. The button has `type="button"` and
`aria-disabled="true"`: it remains keyboard-focusable but exposes the action as
unavailable. There is no form, submission, event handler, recommendation output,
or application-managed preference state. Suggestions are ordinary non-focusable
list items, not links or buttons. Clicking them does not populate the input or
apply filters. Decorative sparkle/wand accents correspond to the reference design
and are hidden from assistive technology. No live regions or interaction-related
ARIA patterns are introduced.

Block-scoped CSS supplies the lavender strip, dark heading, purple action/input
border, and pale pill suggestions. Below 600px, controls stack; at 600px and above,
the input and button sit alongside each other. At 1100px and above, suggestions
occupy the right side of the same row; narrower layouts place suggestions below.
Text and chips wrap, height grows with content, and controls use comfortable
44px minimum heights. Existing section sizing and typography are reused; global
styles and other blocks are unchanged. Repeated decoration retains an existing
input value and does not duplicate markup. Fresh authored markup is parsed anew.

### Static recommendation UI validation

Serve the repository root over local HTTP and open
`/test/ai-product-recommendation.html`. The browser suite reports completion in
the title and `window.testResults`. It covers authored text, missing and irregular
rows, safe rendering, heading semantics, accessible names/focus, static activation,
multiple instances, many/long suggestions, responsive layout, contrast, and overflow.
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
AI functionality and any shared integration are separate future work; this UI
does not change existing services, state, selectors, context helpers, or their APIs.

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
