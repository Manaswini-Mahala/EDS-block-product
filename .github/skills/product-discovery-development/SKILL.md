---
name: product-discovery-development
description: "Develop or integrate this repository's catalogue, Listing, Search/Filter, Comparison, recommendations, PDP, Cart, Checkout, Payment and Confirmation. Preserve normalized products, the commerce state facade, Pub/Sub, existing contexts, shared financial rules and persistence safeguards. Supplement eds-block-development for block changes."
---

# Product Discovery Development

This skill governs this application's commerce architecture, not unrelated EDS blocks.
Follow the [EDS Block Development](../eds-block-development/SKILL.md) inspect, plan,
approve, implement, validate and report workflow. An approved specific plan needs no
repeat approval; significant scope, contract, dependency or deployment changes do.
Read-only requests remain read-only. Never implement a future requirement merely
because it appears here.

## Current Architecture And Responsibility Boundaries

Retain EDS, vanilla JavaScript ES modules, existing Pub/Sub and one stable commerce
facade. Use MVC-inspired responsibilities without introducing a framework or redundant
controller wrappers. Existing context filenames are retained under `scripts/controllers/`;
import those canonical modules directly, without compatibility wrappers:

| Layer | Current ownership |
| --- | --- |
| State facade | [app-state.js](../../../scripts/state/app-state.js) owns the immutable commerce snapshot, validated public commands, persistence coordination and publication |
| Application coordinators | [Discovery Context](../../../scripts/controllers/product-discovery-context.js) owns section/group registration, document composition and shared lifecycle; [Detail Context](../../../scripts/controllers/product-detail-context.js) owns PDP readiness and ephemeral variant selection; [Order Context](../../../scripts/controllers/order-context.js) coordinates checkout validation, initialization and payment preparation |
| Domain contracts and derivation | [Models](../../../scripts/models/) provide readonly types; [selectors](../../../scripts/selectors/) derive products, variants, cart eligibility and order totals |
| Integration and persistence | [Services](../../../scripts/services/) acquire/normalize data, handle APIs, cache appropriate results and serialize storage |
| Views | [Blocks](../../../blocks/) own authoring, DOM, accessibility, input drafts, feedback and presentation lifecycle |
| Generic forms | [Forms](../../../scripts/forms/) provide reusable configuration/validation/rendering; [checkout profiles](../../../scripts/checkout/) enforce commerce-specific field purposes and readiness |

Dependency rules:

- Blocks may invoke simple validated state commands directly; use existing contexts
  for workflows. Controllers/coordinators may use state, selectors and services.
- State must not import contexts or blocks. API/storage adapters must not import the
  state singleton to mutate it. Pure selectors must not perform I/O or publication.
- App State composes one [payment command factory](../../../scripts/state/internal/payment-commands.js)
  with live state reads, payment-only publication and resolving source selection.
  Keep its request/generation/projection bookkeeping private; consumers use the
  unchanged facade. Internal commands must not import that singleton, own another
  application snapshot or publisher, or absorb workflow recovery/cart reconciliation.
- App State also composes one [checkout details/draft factory](../../../scripts/state/internal/checkout-details-commands.js).
  Keep contact, independent address schemas, restoration guards, draft persistence and
  expiry ownership together. Inject live state, details/draft-only publication and
  resolving source selection; retain facade aliases and lazy storage/timer activity.
  Do not move preferences, payment workflow or purchased-cart reconciliation into it.
- One [preferences/coupon factory](../../../scripts/state/internal/checkout-preferences-commands.js)
  owns shipping persistence, saved coupon intent and validation revision/request ownership.
  Inject live state, checkout-only publication and **non-resolving** source selection.
  App State registers its internal reconciliation callback exactly once through the
  existing immediate subscription mechanism; do not export that callback publicly
  or add subscriptions inside the factory.
- New selectors accept explicit snapshots. Preserve the existing `selectProducts()`
  default-state compatibility API and existing pure helpers in service modules;
  neither exception permits new side effects in selectors.
- Controllers communicate with views through snapshots or registered handlers, not
  imports of blocks. Preserve the Fragment cross-block import exception.
  Discovery's documented Filter/Listing layout and shared PDP title/disclosure
  coordination are bounded presentation exceptions, not permission for sibling DOM edits.
- Keep generic form modules free of commerce state and checkout orchestration.
  Follow existing naming rather than renaming every Context to Controller.

## Constants And Configuration Ownership

- Reuse canonical definitions in `scripts/constants/` and `scripts/config/` before
  adding values. The dependency-free payment, product, form and runtime constants
  own meaningful shared fixed values and substantial fictional demonstration data.
  Preserve nested immutability and keep operational logic in its existing owner.
- Keep configurable behavior in configuration and authored content in DA.live.
  Retain simple implementation-specific literals locally where clearer; do not
  create unnecessary constants files or consolidate unrelated concepts.
  Never put actual credentials or sensitive customer data in frontend constants.

## State Facade, Pub/Sub And Persistence

- `getState()` returns the frozen snapshot; `subscribe(listener)` immediately supplies
  it and returns unsubscribe. Preserve listener isolation, no-op identity and reentrant
  notification ordering. Independent consumers communicate through these APIs, not
  private globals, direct mutation or parallel commerce buses/stores.
- Keep catalogue hydration and commerce reconciliation atomic. Preserve validated
  command return values, error behavior, source locks and public exports. Persist
  changed commerce before publication so a stale outer write cannot follow a reentrant
  mutation. Ordinary save failure reports diagnostics without rolling back memory.
- Keep missing/unavailable/over-stock cart configurations and quantities for review;
  never clamp or silently discard them. Unknown stock is not zero or verified unlimited
  inventory: additions can be allowed while checkout remains blocked. Preserve safe
  quantity validation and explicit removal/reduction of invalid lines.
- Current storage: commerce v3 in source-scoped localStorage, checkout-preferences v1
  in source-scoped localStorage, and checkout-draft v3 in source-scoped sessionStorage.
  Commerce/drafts read older supported versions only when the current version is absent.
  Preserve keys, exact envelopes, migrations, unreadable-data protection and explicit
  retry/replacement policies; do not repair or overwrite corrupt data silently.
- Customer draft persistence requires the positive ID/type allowlist, prepared schema
  filtering and fixed 30-minute lifetime. Preserve parent-first geographic restoration,
  newer-edit protection, billing independence and read-time expiry. Sensitive-purpose
  rejection is defense in depth, not permission to persist arbitrary authored fields.
  Keep customer values out of localStorage, URLs, backend payment payloads and logs.
- `clearPurchasedCartOnce` retains the source-scoped session journal and repeat-safe
  removal of purchased quantities, not indiscriminate cart clearing. Preserve pending
  journal -> durable cart write -> hydrated state publication -> completed journal.
  This is a recovery protocol, not an atomic transaction across storage areas.
- Review persistence behavior in the existing [commerce adapter](../../../scripts/services/commerce-persistence-service.js),
  [preference adapter](../../../scripts/services/checkout-persistence-service.js) and
  [draft adapter](../../../scripts/services/checkout-draft-service.js), not historical schemas.

## Catalogue Sources And Canonical Products

- Implemented sources are exactly `local` and `dummyjson`. The [source reader](../../../scripts/config/product-source.js)
  preserves absence, blank values and duplicates; the [resolver](../../../scripts/services/product-service-resolver.js)
  lazily locks its first selection or failure. Absent metadata permits the existing
  implicit Local fallback, but PDP/commerce require one explicit matching source.
  Unknown, padded, duplicate or mismatched values must not select another adapter.
- Use [navigation helpers](../../../scripts/utils/product-navigation.js) for product,
  homepage and commerce URLs. Query tokens assert consistency, never override metadata
  or authorize source switching. Preserve source-specific storage and homepage behavior.
- [Local](../../../scripts/services/local-product-adapter.js) and
  [DummyJSON](../../../scripts/services/dummyjson-product-service.js) adapters expose
  `loadProducts`, `refreshProducts` and exact `getProductById`. Requests coalesce and
  failures remain explicitly retryable. Lookup currently loads the complete catalogue;
  it is not an independent detail endpoint.
- [Normalizers](../../../scripts/services/product-normalizer.js) map provider DTOs to
  detached frozen [Product contracts](../../../scripts/models/product.d.ts).
  Preserve exact stable IDs, canonical USD prices, valid zero/false values and URL
  validation. Required identity/duplicate failures reject the catalogue; Local invalid
  values reject, while invalid optional API fields can be omitted. Never manufacture
  prices, inventory, ratings, images or product claims.
- [Enrichment](../../../scripts/config/product-enrichment.js) currently accepts exact
  Local/DummyJSON maps with an empty Local map. API own properties take precedence
  for supplementary fields; unknown enrichment IDs cannot create products. Preserve
  validation of matched fields, optional availability fallback with its developer
  warning, malformed-data rejection and explicit demonstration provenance.
  Variant enrichment can affect price/stock, so it is trusted commercial input,
  not merely decorative content. Preserve the existing authored-JSON duplicate-key test.
- [Source definitions](../../../scripts/config/product-sources.js) own immutable source
  IDs, navigation homepages and commerce prefixes. `ProductSource` derives from their
  keys; reuse `isProductSource` for exact own-key validation, including in views.
  Keep the typed factory map in the existing resolver, with lazy construction,
  failure caching and no source switching. No third source exists yet.
- Source IDs remain stable persistence namespaces; preserve existing keys, migrations,
  metadata cardinality and explicit-source checks. Provider endpoints and mappings
  stay code-controlled; do not generalize the existing enrichment envelope merely
  because another source is registered. Navigation homepages never replace the
  independent `/index.plain.html` currency authority.
- Backend catalogue admission and URL allowlists remain independent of frontend
  registration. The shared Coupon Service now imports the source-definition module:
  a future backend revision-pin upgrade must include it in the runtime image copy
  closure. Do not change the pin/Dockerfile without approval or confuse candidate
  contract checks with deployed source support.
- Adding a provider requires a boundary inventory, provider mapping/validation,
  source-matched pages, storage/navigation checks and backend compatibility. Do not
  accept arbitrary authored endpoints, disguise a provider as Local, or add a plugin
  framework. Define consistent ID bounds and collision-safe pricing identities before
  accepting broader provider IDs; never truncate IDs or change persisted identity silently.

## Category-Neutral Rendering And Variant Contracts

- Render normalized available fields; do not require electronics attributes. Flat
  string specifications are extensible today, but arbitrary typed attributes and
  semantic specification groups are not implemented. Missing data can render safely
  without becoming eligible for purchase.
- Current Listing card fields, filter dimensions and comparison grouping are fixed.
  Categories/brands and comparison specification rows derive from data; authoring
  labels or `visible filters` do not create new filter semantics. Preserve existing
  title-only search, AND/OR matching, stable sorting and canonical USD price bounds
  from [product selectors](../../../scripts/selectors/product-selectors.js).
  Availability filtering exists; general attribute/rating facets do not.
- **Future requirement:** introduce only needed validated attribute/facet/presentation
  descriptors for labels, types, units, groups, ordering and supported operators.
  Example: a Material choice facet or a Dimensions comparison group. Preserve
  unknown-field fallbacks; do not add an unrestricted attribute bag or rendering DSL.
  Keep authored headings, derived options and local presentation constants distinct.
- Current [variant validation](../../../scripts/selectors/product-variant-selectors.js)
  accepts exactly one demonstration group. Options have stable IDs, SKUs and string
  attributes; overrides support price/text/specifications/stock/availability, not media.
  Detail/Actions/Information and cart pricing use that one-group contract. A resolver
  loop over groups is not proof of multi-group support.
- Current stock checks aggregate quantities by product across configurations, not
  independent SKU inventory. The default option omits `variantId` in cart identity.
  Preserve those semantics until an approved shared contract/migration changes them.
- **Future requirement:** size/colour axes must resolve to a valid purchasable SKU
  with explicit inventory ownership, provenance and media rules. Combined options
  such as "Red / M" fit one group today, but do not imply independent-axis support.
  Never invent Cartesian combinations or resolve prices by competing override order.
  Variant-aware filters must match the same valid SKU.
- [Related Products](../../../scripts/selectors/related-product-selectors.js) currently
  matches category in catalogue order; explicit related IDs do not drive that block.
  [Recommendations](../../../blocks/ai-product-recommendation/ai-product-recommendation.js)
  uses App State's source-selected normalized catalogue, shared document pricing and
  activation/subscription cleanup. It is deterministic keyword retrieval, not an LLM
  integration. Preserve ranking and canonical USD budget filtering independently of
  displayed currency; never fabricate recommendations or expose provider secrets.
- Preserve demonstration disclosures, missing-content states and actual media.
  Browser-saved demonstration reviews must not change provider ratings/counts or be
  described as authenticated user reviews.

## Financial Rules And External Integrations

- [Currency configuration](../../../scripts/config/currency.js) and
  [Currency Service](../../../scripts/services/currency-service.js) own supported
  currencies, USD-base conversion, safe minor-unit Money and half-up rounding.
  Do not relabel a provider's non-USD prices as canonical USD or subtract provider
  discounts twice. Preserve raw canonical prices independently of display Money.
- [Discovery pricing](../../../scripts/services/product-pricing-service.js) is one
  derived service per document, shared through Discovery Context, not per section/group.
  Groups associate views/layout, not separate catalogues or currency authorities.
  The homepage Listing Currency configuration is authoritative; visitor preferences
  and legacy authored formatter APIs do not override commerce Money.
  Preserve revision guards, expiry timers and shared visibility/BFCache refresh.
  Do not silently use USD fallback for an unavailable authoritative non-USD quote.
- [Checkout configuration](../../../scripts/config/checkout.js),
  [coupon definitions](../../../scripts/config/coupons.js) and
  [order selectors](../../../scripts/selectors/order-selectors.js) own financial rules.
  Preserve canonical BigInt/half-up calculations and display reconciliation: sum
  converted line totals, convert discount/tax/shipping with the same quote, then
  derive the displayed total. Blocks must not recalculate business totals.
- Preserve coupon attempt versus applied entitlement, saved-code intent, revision/
  fingerprint stale-result protection, expiry and failed-replacement behavior.
  Reuse `isCouponCode()` for the existing 64-character contract across configuration,
  state, persistence and payment boundaries; verify coupon entitlement separately.
- Provider seams are not universal plug-ins: the rate cache accepts injection but
  currently validates Frankfurter provenance; the location facade normalizes
  CountriesNow data; the active payment adapter is simulation-specific. New providers
  need explicit mapping, trusted configuration, validation and affected-consumer tests.
- Contact/Delivery/Billing use the shared [Location Service](../../../scripts/services/location-service.js)
  and API-backed readiness. Legacy geography remains for schema/saved-ID compatibility,
  not active delivery coverage. Preserve request budgets, coalescing, parent clearing,
  existing saved values and retry. Enabling another country also requires approved
  national-phone/postal rules; replacing an endpoint alone is insufficient.

## Checkout, Payment And Recovery Safeguards

- Production Cart, Checkout, Payment/Billing and Confirmation are implemented.
  Follow [current checkout documentation](../../../scripts/checkout/README.md) and
  the [Contact](../../../blocks/contact-information/README.md),
  [Address](../../../blocks/delivery-address/README.md),
  [Shipping](../../../blocks/shipping-method/README.md),
  [Cart](../../../blocks/shopping-cart/README.md) and
  [Summary](../../../blocks/order-summary/README.md) authoring contracts.
  Verify current code/tests where older stage notes conflict; do not repeat historical
  exclusions or recreate already-implemented functionality.
- Keep generic form configuration separate from contact/address business profiles.
  Current Contact uses first/last names with legacy fullName compatibility.
  Retain schema ownership, billing independence, field-purpose guards and mounted
  section participation; retained values alone do not prove readiness.
- Order Context coalesces Payment-entry catalogue/coupon/fresh-FX verification before
  enabling Pay. Summary and Payment consume its same settled snapshot. Loading/errors
  remain visible and retryable; failed verification must not enable stale submission.
- Every Pay click retains fresh validation, genuine merchandise/payable-change review,
  last-moment input guards and independent backend reconciliation. Metadata-only
  revisions do not require review. Preserve existing Cart/Checkout initialization.
- The active mock API uses `POST /v1/orders`, `GET /v1/submissions/{id}`,
  `GET /v1/orders/{id}` and `GET /v1/upi/qr`. Keep [central payment profiles](../../../scripts/config/payment.js)
  immutable, preserve localhost and exact hosted-origin routing, and retain explicitly
  injected test configurations. No wildcard/fallback origin selection or block URLs.
- Preserve Card, UPI ID, UPI QR and COD. Card/UPI call MockAPI only through the backend;
  browser-only fictional card/UPI values never enter requests or storage. COD bypasses
  the provider and remains unpaid. Keep simulation labels and backend credentials private.
  A real provider needs a separately approved verified-outcome contract; adapter
  injection does not turn requested simulation outcomes into proof of payment.
- Keep the durable submission ID/idempotency key and check an unresolved submission
  before retry. Processing/unknown/failed/timed-out are distinct; retain uncertainty
  classification on transport errors, including hosted 429/503 paths. A failed status
  lookup must not become terminal payment failure, cart clearing or a duplicate POST.
  Preserve explicit review before a replacement for a recovered unknown result.
- Order Context composes the internal [payment workflow](../../../scripts/checkout/payment-workflow.js)
  for recovery, submission admission and completion coordination. The
  [recovery adapter](../../../scripts/services/payment-recovery-service.js) owns marker
  I/O and shared in-page fallback; state owns guarded publication/cart reconciliation,
  and views own sensitive fields and activation-checked navigation. Completed payment
  and successful cleanup are separate outcomes: retain evidence until journaled removal
  succeeds. Recovery does not require new-purchase readiness; another POST always does.
  Preserve the existing raw UUID storage format, retry decisions and uncertainty rules.
  Genuine customer edits invalidate prior order association before publication.
- Confirmation loads a validated persisted order, never recalculates it from today's
  cart. Preserve repeat-safe cart removal, source-aware homepage navigation and
  existing draft association; do not attach an unrelated draft to a recovered order.
- Capture activation ownership through awaits; retired initialization must not refresh
  or publish into a new activation. Last-consumer cleanup settles temporary waits and
  removes their subscriptions/timeouts immediately. Identity-check request finalizers;
  do not cancel shared services still required by active consumers.
- Preserve existing SQLite files/orders, recovery markers and private environment.
  Legacy Razorpay paths remain inactive, not deleted or revived. Database reset,
  hosted payments, publishing and infrastructure changes require explicit scope.

## Scalability And Future Architecture Requirements

These are extension requirements, not implemented capabilities or a performance claim:

- Keep the public state facade and single publisher. Payment, checkout-details/draft
  and preference/coupon factories are composed internally. Internal commands must not
  import the facade singleton, hold duplicate published
  state, subscribe independently as stores or change persistence/publication order.
  Draft restoration and schema/setter ownership should remain together initially.
  Existing application contexts live in `scripts/controllers/`; this organization
  does not require simple block interactions to pass through a controller.
- Current acquisition, normalization, filters, sorting, pricing and commerce verification
  assume a complete in-memory catalogue. Listing pagination/progressive rendering
  limits visible items, not acquisition or total computation. No 100,000-product
  capacity has been demonstrated.
- Before paged/server-side discovery, define explicit complete/partial semantics,
  query result identities, independent detail/batch lookup and fresh cart verification.
  Do not pass a page to hydration as a full catalogue: query absence is not deletion,
  wishlist removal or unavailable stock. Preserve authoritative missing/error distinctions.
- Keep server/client search, filters, facets and sorting semantically aligned.
  Server results must be globally queried before pagination; sorting one page locally
  is not a full-catalogue sort. Cart verification must cover every required identity,
  not merely visible results; backend prices still come from trusted inputs.
- Profile representative payloads and workloads before claiming capacity. Reuse
  catalogue indexes and one-pass quantity aggregation when warranted; memoize only
  against relevant immutable inputs and expiry rules. Never bypass fresh payment checks.
  Bound response size/time, entity/query/row retention and rendered collections.
  Raise neither backend budgets nor browser limits as a substitute for acquisition design.
- Future authentication state stays separate from commerce. Before account features,
  approve principal verification, order authorization/ownership, anonymous-cart migration,
  persistence scoping and identity-safe async transitions. `resetPayment()` alone does
  not retire old work. Origin allowlists and current sessionless APIs are not authentication.
  Do not choose an auth provider, reuse checkout drafts for credentials or add identity
  fields without a reviewed cross-layer contract.
- Preserve independent backend validation and shared financial calculations. The backend
  Dockerfile pins/copies a frontend runtime closure: inspect that pin and every new
  transitive import before changing shared code/data. Context/state paths are currently
  outside that closure. Coordinate compatible deployment when required; do not assume
  local source compatibility proves the running image was updated.

## Validation And Documentation

- Scope tests to changed behavior and impacted boundaries in [native tests](../../../test/).
  Run explicit native paths with `--experimental-vm-modules` where VM suites require it;
  use `--test-concurrency=1` for sequential gates. Bare discovery can include manual/
  browser harnesses. Reuse fixtures; mock external boundaries, not business calculations.
- Cover relevant source locking, normalization, optional data, variant identity/stock,
  migrations/corruption, atomic publication, no-op behavior, stale results and cleanup.
  For payment work include initialization/retry/coalescing, USD/non-USD, real versus
  metadata-only changes, uncertain recovery, idempotency and guarded cart removal.
  Preserve authored-enrichment duplicate-key validation when changing that JSON.
- Expand strict JSDoc/readonly contracts incrementally with existing
  [Product Discovery](../../../tsconfig.product-discovery.json) and
  [Forms](../../../tsconfig.forms.json) checkers. [Root](../../../tsconfig.json) extends
  Product Discovery; it is not a third independent coverage graph. Inspect transitive
  files before inclusion: App State, core product/currency/pricing services and shared
  selectors are covered; Discovery/Order contexts and Payment view are not. Detail
  Context and Payment Service remain covered. Source definitions and Review Storage
  are checked too: 59/94 implementations, retaining all prior 57 identities.
  Do not weaken checks.
- Annotate canonical state and meaningful async/collection boundaries using existing
  models; let consumers infer from them. Preserve one snapshot, publication mechanism,
  immediate subscriptions, no-op identity and reentrant persistence/notification order.
  The commerce writer accepts untrusted input and validates before storage; only a
  successful write establishes trusted recovered cart entries. Do not assume a journal
  array contains validated domain records or replace validation with an assertion.
- Checkout persistence, Coupon Service and Order Selectors are checked as actual
  JavaScript implementations, without adjacent declaration substitutes. Keep reusable
  result contracts in the existing service/order models and use guard-backed narrowing
  at untrusted boundaries. Preserve the backend-pinned modules' operational behavior;
  JSDoc imports must not become runtime dependencies.
- Keep shared domain/API declarations in the currency, product, commerce, order and
  API models, without transitive DOM, form or application-state dependencies.
  Checkout/UI lifecycle contracts belong in checkout, product-discovery and payment.
  Reuse narrow selector capabilities and coupon eligibility; fingerprint ownership
  remains frontend-specific. Backend contract fixtures are not implementation coverage.
  Validate real producers against frontend validators and distinguish candidate
  contract revisions from the immutable deployed runtime pin.
- Run `npm run typecheck` for the existing strict profiles and coverage safeguards.
  The [checker](../../../test/typecheck.mjs) discovers owned runtime modules under
  `blocks/`, `scripts/` and `components/`, including new files, and rejects lost
  baseline implementation coverage, declaration shadows, production suppressions
  and weakened options. Add reviewed paths to the [baseline](../../../test/typecheck-baseline.json)
  when expanding passing coverage; do not regenerate it to hide losses.
- `npm run typecheck:assess` separately assesses every owned implementation using
  unchanged compiler options. It currently fails and is not part of passing CI.
  Report scoped coverage separately from assessment participation; expand coverage
  incrementally rather than suppressing diagnostics. Only vendored EDS may receive
  an explicitly scoped vendor declaration boundary; never shield owned JavaScript.
- Use scoped lint and whitespace checks; run complete native/lint/type gates when
  requested or justified by impact, not automatically for every edit. Browser/manual
  checks need appropriate scope and distinguish fixtures, local EDS and published assets.
  Do not submit hosted payments or alter DA content as incidental validation.
- Report actual commands, exit results, pass/fail/skip counts, pre-existing failures,
  unrun checks and limitations. Do not bake historical test counts into this skill.
  Documentation-only edits need no runtime suite unless documentation tooling requires it.
- Keep this skill a concise ownership/current-contract reference, not a gate chronology
  or duplicate API manual. Link detailed authoring/APIs; update affected sections when
  approved shared contracts change. Do not update it for unrelated block-private logic
  or present planned source, variant, authentication or scalability features as existing.
