---
name: product-discovery-development
description: "Develop or integrate this repository's Product Discovery Application: catalogue, Listing, Search/Filter, Comparison, recommendations, PDP, Shopping Cart, Order Summary, Checkout Progress, shared services, immutable State and selectors. Use only for product-domain work; supplement eds-block-development for block changes."
---

# Product Discovery Development

This skill contains application-specific contracts, not a template for unrelated blocks.
For block authoring, implementation, accessibility, responsive design, lifecycle,
planning/approval, and validation, follow [EDS Block Development](../eds-block-development/SKILL.md).
Inspect current implementations before changing contracts; planned modules are not
proof of existing functionality. Do not scaffold all four modules for a narrow request.

## Application Architecture

The intended application combines Product Listing, Advanced Search and Filter,
Product Comparison, and AI Product Recommendation. Confirm each module's current
status before implementing or reviewing it; placeholders are not automatically bugs.

Keep product acquisition/validation, state mutations, derived selection, comparison,
recommendation processing, and UI rendering separate. Existing ownership is:

- `scripts/services/product-service.js`: catalogue loading and validation.
- `scripts/services/product-service-resolver.js`: lazy, locked adapter selection.
- `scripts/config/product-source.js`: EDS source metadata reading.
- `scripts/state/app-state.js`: immutable application state and mutation APIs.
- `scripts/selectors/product-selectors.js`: derived filtered/sorted products.
- `scripts/selectors/related-product-selectors.js`: pure category-based PDP matches.
- `data/products.json`: current catalogue, not block-authored duplicate records.
- `blocks/product-listing/`: catalogue UI.
- `blocks/advanced-search-filter/`: shared filter controls.
- `blocks/product-comparison/`: shared comparison selection UI.
- `scripts/utils/product-discovery-context.js`: section/group association, currency
  publication, paired Filter/Listing layout, and discovery lifecycle cleanup.
- `scripts/services/product-pricing-service.js`: per-group derived Money snapshots
  shared by Listing and Comparison, using the existing Currency Service.

Do not introduce parallel catalogues, ad hoc search/comparison stores, or suggested
service files without a real requirement. Preserve production data and existing
shared APIs unless an approved change requires them; assess all affected consumers.

## Block 13.3 Cash on Delivery

- COD reuses the Payment panel, Checkout contact/mobile validation, quote review,
  App State and Order Context. Place Order uses keyed createAttempt with
  kind:'cod-simulated' and cod:{contactCheck:'pass'|'fail'}, no contact data or SMS.
- Successful means unpaid COD acceptance only: paymentVerified false, no provider
  evidence, canComplete for eventual POC Confirmation. Display "Order accepted.
  Payment due on delivery." Confirmed failure permits retry; unknown writes and
  genuine unresolved exposure block. Never send COD to Razorpay paths.
- Reuse local simulation transactions and styles, all existing quote currencies.
  Extend only the still-unapplied schema-4 CHECK; no schema 5 or private migration.
  Use focused fictional tests; defer full regression to final integration.

## Block 13.2 Simulated UPI

- Extend the existing Payment block only. Reuse Order Context, App State, exact
  quote reconciliation and keyed `createAttempt`; INR only on both ends.
- `kind:'upi-simulated'` distinguishes local Success/Failure/Timeout from Cards.
  Never invent Razorpay IDs/evidence or set paymentVerified for simulated success.
  Backend canComplete supports eventual POC Confirmation without provider evidence.
- `getUpiQr({})` returns a validated PNG; State owns memory-only payment.upiQr.
  The authenticated backend uses QuickChart with fixed non-payable demo text only.
  ID entry checks format, not ownership; never persist/log it or forward it to QuickChart.
- Only Pay submits a simulation. Confirmed simulated failure/timeout permits retry;
  unknown HTTP writes and genuine Card exposure still block. Simulated records
  cannot enter Razorpay verify/reconcile/resume. Cart/details/history are retained.
- Schema 4 migration code is additive and approval-gated. Do not apply it to the
  private database or restart the backend without separate operational approval.
  Use existing fictional fixtures and focused tests, no actual provider operations.

## Block 13.1 Payment

The approved implementation supersedes the historical UI/navigation exclusions
below; the approved 13.2 extension above supersedes its UPI/backend exclusions.
The current contract, exact 35-file manifest and authoring are in
[Payment](../../../blocks/payment/README.md).

- Preserve the shared four steps on Cart, Checkout and Payment: Cart, Checkout,
  Payment, Order Confirmation. Derive completion from validated state, never URL.
- Use pure `validateCheckoutDetails` plus `createPaymentEntry` to recover matching
  authored Checkout schemas and existing fixed-lifetime allowlisted drafts. Do not
  duplicate schemas/validators or expand storage to newly required field types.
- `proceedToPayment` owns final mounted validation, settled catalogue/pricing/coupon
  refresh and recoverable-draft checks. Payment revalidates independently.
- Hosted Standard Checkout handles Cards; UPI/COD cannot submit. No fake card fields,
  Billing, backend/DA writes, provider operations or real SDK loading in verification.
- Only accepted explicit create/resume responses bind an attempt to current Cart;
  recovery/history never infer association. Relevant edits stale review/binding.
- Keep SDK/modal ownership and transient callbacks outside observable State. Stale
  loads/callbacks, dismissal, removal and BFCache must fail closed, retain safe Back
  navigation and restore focus. Dismissal does not invent provider cancellation.
- Payment Summary is read-only; reuse exact Money and fit-only sticky layout. Keep
  acceptance explicit after return/recovery. Never clear Cart/customer on success.

## Block 13.0 Gate 3 Payment Foundation (Historical Baseline)

This approved shared frontend foundation supersedes historical Block 13 exclusions
only for these APIs. Block 13.1, Payment/Billing UI, SDK/method behavior, hosted
deployment and production Payment navigation remain deferred.

- App State is the sole observable owner: frozen `payment` DTO projections, session
  availability/expiry, normalized attempts/checkouts, history page, uncertainty and
  review. No parallel store/context. Existing persistence payloads are unchanged;
  never persist payment state or clear commerce/customer drafts on payment outcomes.
- `createPaymentService({fetchImpl?,configuration?,origin?,now?})` is lazy and
  rendering-independent. `initialize()` returns sanitized recovery/expiry/uncertainty;
  `execute(operation,input,{operationId?,signal?})` returns validated data/expiry/
  uncertainty; `dispose()` aborts and permanently disables it. Exact DTO/input/output
  mappings live in `scripts/models/payment.d.ts`; see `scripts/checkout/README.md`.
- Operations: quote, createAttempt, getAttempt, verifyAttempt, cancelAttempt,
  reconcileAttempt, resumeAttempt, getCheckout, history, createCheckout,
  completeCheckout, closeCheckout. The three create/resume keyed operations require
  an operation ID and retain original key/payload; uncertain writes block new intents.
  Reads/recovery do not erase uncertainty. No automatic financial operation or polling.
- State exposes `initializePayment(service?)`, `executePayment`,
  `reviewPaymentQuote(fingerprint,accepted=false)`, `invalidatePaymentReview`.
  Existing Order Context adds initializePayment, preparePaymentReview,
  acceptPaymentReview(quoteId), executePayment. Require an active source-matched
  Checkout consumer; reuse existing refresh/pricing/coupon/section validation.
  Relevant changes invalidate review, and create/resume recheck it. No cross-page
  validation flag. Existing production blocks never activate payment APIs.
- Pure Payment Selectors compare exact Money and all displayed components without
  recalculation. Recovery never associates an attempt to live Cart by amount/source.
  Preserve six exact backend states independently of lifecycle, authorization,
  quote expiry, order-level verification and unknown/null provider status.
  Reject stale versions; equal-version authorization observations use request order.
- Defaults permit only approved localhost 3000/4191 to backend 3001. Other origins
  make zero requests. Fetch is bounded through body consumption, exact validated,
  credential-free/no-store/no-redirect. Capability/signature stay transient/private,
  never State/storage/URLs/logs. Renew once only on explicit 401 session failure.
- Test fictional native transports and isolated browser fixture for both sources,
  plus existing Checkout/Cart/discovery regressions and both strict gates. Never
  invoke the private backend/provider during frontend tests. The browser fixture
  lives at `test/payment-foundation.html?source=local` or `source=dummyjson`.
  Distinguish simulated recovery from real restart/provider/published evidence.

## Block 12.5 Current Checkout Contract

This section supersedes historical 12.1-12.4 exclusions below. Production Checkout
and reviewed customer session drafts are implemented; Block 13 and later remain out
of scope. Use `scripts/checkout/README.md` for current APIs, exact approved manifest,
authoring, privacy, verification and separate evidence levels.

- Reuse State, Order Context, Money, catalogue/pricing/coupon services and existing
  commerce v2 / checkout-preferences v1 hydration. Never seed production State or
  add a handoff token/store. Exact source-matched Cart/Checkout routes are implemented.
- Final Cart checks coalesce duplicate activation, announce processing, await existing
  pending pricing/coupon work and fail closed. Changed merchandise prices or displayed
  payable amount/currency require review, not permanent ineligibility; next click
  uses a new baseline and fresh verification. Keep existing Refresh/storage recovery.
- Production Summary exposes combined validation and stale/current feedback. Relevant
  values/schemas/participation/order/pricing changes stale prior success. Progress
  derives Cart completion from verified readiness. Payment is always unavailable.
- Customer drafts belong to State and `checkout-draft-service.js`, never a block.
  Use the exact source-scoped sessionStorage v1 envelope and fixed thirty-minute
  lifetime starting on first edit. Prepared ID/type matches AND `draftFieldTypes`
  authorize persistence; dynamic unallowlisted fields remain runtime-validatable.
  Never treat a sensitive-purpose denylist as positive persistence permission.
- Restore after schema preparation, filter changed IDs/types/options, recheck
  geography/validators, restore parents first and never overwrite newer edits.
  Default/restore/clear must not write new drafts. Clear affects only customer
  branches/draft, preserves commerce/preferences and can retry failed deletion.
- Storage is plaintext/origin-readable and may be cloned/restored by the browser.
  Read-time expiry is mandatory; timer cleanup is best effort. No customer details
  in localStorage, URLs, network, logs or analytics; no entitlement/totals/completion.
- Compose independent Hero, Progress and a same-section Contact/Address/Shipping/
  Summary group. At 900px use 2:1; mobile follows authored order. Only fully fitting
  Summary may stick below header clearance. Tall content remains in document flow.
- Preserve approved Contact/Address/Shipping/form-renderer styling and contracts.
  Verify both sources through actual clicks, all affected regressions, strict gates,
  responsive desktop/mobile captures and separate local/delivered/published evidence.
  No DA writes or publishing; the user performs documented manual authoring.

## Block 10 Current Commerce Contract

This section supersedes historical PDP gate guidance below about v1 writes,
dropping cart lines on hydration, and a blank `/cart` document. Shopping Cart is
implemented; Block 11 extends this contract. Block 12.1-12.4 add independent Checkout
sections and combined validation. Block 12.4 supersedes their historical exclusions
of composition/combined validation; the current Block 12.5 section supersedes its
navigation/draft exclusions. Block 13 and later remain outside scope.

- Keep App State as the only commerce owner. Cart entries contain only `productId`,
  positive safe-integer `quantity`, and `referenceUnitPriceMinor: number | null`.
  The reference is canonical USD cents, not converted Money or a price lock.
- Use `scripts/selectors/cart-selectors.js` for cart joins, safe line Money,
  capacity and future checkout eligibility. Use the existing document pricing
  coordinator and Currency Service; never introduce a parallel FX request or store.
- Persist exact source-scoped v2 payloads under `product-discovery.commerce.v2.local`
  or `.dummyjson`, including `savedForLaterIds`. Read v1 only when v2 is absent;
  migration writes v2 through State and leaves the v1 backup untouched. A malformed
  or unreadable v2 must not fall back or be overwritten without explicit recovery.
- Saved for Later is ID-only, disjoint from Cart, independent of wishlist, and
  restores quantity 1 only after current availability and stock validation.
- Preserve missing, unavailable and over-stock cart lines and quantities on
  hydration/refresh. Permit reductions of already-invalid lines, never clamp them,
  and keep removal available. Unknown stock permits additions but blocks future
  checkout eligibility. Local optional stock must be a nonnegative safe integer;
  availability remains independent. Never invent stock in catalogue records.
- Refresh on Cart entry, explicit refresh/retry, visible return and persisted
  pageshow through the shared ref-counted lifecycle. Coalesce requests, retain the
  last good catalogue on failure, and mark it unverified. Do not add polling.
- Use `/cart` for DummyJSON and `/local/cart` for Local. Require exactly one valid
  matching `product-source` custom metadata pair on Cart documents; never select
  an adapter from a query parameter or fall back on invalid metadata.
- Author a minimal Shopping Cart table, optionally a two-cell `Continue shopping`
  row with a real same-source PLP link. Render Saved for Later internally. Do not
  duplicate Order Summary inside Cart, author product data in the block or add a
  component registration file. See `blocks/shopping-cart/README.md` for exact setup.
- Preserve keyed row identity, quantity drafts and focus on pricing updates;
  disconnect subscriptions/listeners when removed. Test both sources, v1 migration,
  corruption protection, stale refreshes, stock reductions, price notifications,
  BFCache resume and responsive widths. Keep existing PLP/PDP/Header coverage.

## Block 11 Current Order Contract

This section supersedes earlier guidance excluding a separate Cart Summary.
Use `blocks/order-summary/README.md` for exact current authoring and rounding rules.

- App State is the sole in-memory owner. Reuse Cart selectors, normalized selling
  prices, document pricing, Currency Service, source resolver and shared lifecycle.
  Never double-subtract DummyJSON discounts or include Saved for Later.
- Central checkout config owns Standard free (default), Express USD9.99, Same-Day
  USD14.99, estimates, and mock 18% tax on discounted merchandise only.
  `data/coupons.json` is the only coupon-rule authority: version 1 and exact
  `coupons` definitions (`code`, `type: percentage`, integer `basisPoints` 1-10000,
  boolean `active`, safe nonnegative `maximumDiscountMinor` or null for uncapped).
  TECH10 is 10% capped USD200; COUPON is 10% uncapped. Reject invalid definitions
  and duplicate codes as a whole; never add fallback/JS/product-record rules.
  All three mock shipping methods are available without geographical or
  cutoff restrictions. Block 11 has no shipping selection UI or actual checkout.
- Canonical totals use safe-integer USD cents, BigInt and half-up rounding. Approved
  display reconciliation preserves existing Cart/PDP unit/line Money, sums those
  line totals for subtotal, converts discount/tax/shipping individually using the
  same quote, and derives displayed total from those components. Keep independent
  canonical USD totals unchanged; no rounding row or canonical allocation.
- Keep merchandise eligibility, complete calculation, storage readiness and workflow
  availability distinct. Missing/unsafe prices fail closed. Price-change notices
  alone do not block eligibility. Proceed remains disabled until Block 12 exists.
- Persist only exact `{version:1,source,shippingMethodId,couponCode}` under
  `product-discovery.checkout-preferences.v1.<source>`. Never modify commerce v2
  schema/keys or migration. Reads never write; protect unreadable preferences until
  explicit replacement and retain unsaved session selections on failure/resume.
- Coupon validation is async, coalesces pending duplicates, rejects stale results,
  and revalidates relevant Cart/catalogue changes and restored codes. State's
  `checkout.coupon` is attempt-only (code/status/fingerprint/message);
  `checkout.appliedCoupon` holds the single validated definition/fingerprint or null.
  Failed replacements preserve that application, discount and saved code. Only
  successful applications persist their code; Remove derives from applied state,
  clears it and persists null. Restoration is unverified until validation succeeds.
  Never persist entitlement, definitions, totals, catalogue, quotes or customer data.
- Reuse `scripts/config/coupons.js`: `isCouponDefinition(value)` returns a structural
  validation boolean; `validateCouponConfiguration(value)` returns detached frozen
  data or rejects. `createCouponConfigurationLoader({fetchImpl})` returns a lazy loader; its
  default instance coalesces/caches success per document, aborts at ten seconds,
  clears failures for explicit retry and never silently falls back. Coupon Service
  accepts `loadConfiguration`; successful validation returns its definition. Pure
  `calculateOrderTotals(snapshot, definition = null, shippingMethodId = 'standard')`
  consumes the applied definition synchronously, never fetches or duplicates rules.
- Author one unchanged generic Hero, section break, Checkout Progress, section
  break, Shopping Cart and Order Summary in the same section. Use DA's Section
  control, not unsupported Section Metadata. Generated wrappers form a 2:1 grid
  from 900px and stack below it. Hero code, purple gradient, authored content and
  image hiding below 600px must remain untouched.
- Exact source-matched routes identify current progress, not completed validation.
  Future steps do not link anywhere or initialize order work. Reuse shared order
  selectors/context and readonly contracts for later compact Checkout/Payment;
  Confirmation must use a completed-order snapshot, never live Cart.
- Preserve repeat-decoration, draft/focus and detached cleanup behavior. Run both
  sources, native contracts, integrated order journey and existing PLP, filters,
  Comparison, PDP, Header, Cart and Hero regressions. No referenced Checkout/Payment
  screenshots were supplied; do not claim visual-reference verification.

## Block 12.1 Hybrid Checkout Forms

- Contact Information is an independent consumer of `scripts/forms` and the existing
  App State, not a complete Checkout form or a new store. DA defines dynamic fields,
  presentation/order/spans and supported generic rules. A separate business profile
  enforces mandatory fields without enumerating every optional ID in State.
- `scripts/checkout/contact.js` exports `prepareContactSchema`, `contactSchemaKey`
  and pure `validateContactDetails(values, preparedSchema)`. Require fullName/text,
  email/email, dialCountry/select and mobile/tel, all required and unconditional.
  Additional contact-purpose fields use generic rules and string/boolean values.
  Supported defaults cannot embed private customer data. Known sensitive-purpose
  guards are defense in depth, never authorization for arbitrary collection; review
  authored additions for contact/communication purpose. No passwords, payment or
  government identifiers, medical data, secrets or unrelated sensitive information.
- `scripts/config/countries.js` owns immutable IN/+91 and US/+1 records/options.
  `dial-countries` uses ISO IDs, not dial codes. Start with no country selection.
  Contact adds only Unicode name and bounded national-phone business checks; generic
  email/required/options/extra-field validation remains reused. Phone strings are
  never stripped/coerced. Format checks do not verify ownership or deliverability.
- State exposes readonly `checkoutDetails.contact: FormValues`, initially `{}`,
  separate from replaceable `checkout` preferences. `initializeContactDetails(schema,
  ownerSymbol)` uses generic initialization and source/profile checks, preserves
  existing values, initializes additions and drops removals. Incompatible primitive
  type changes reject atomically. Equivalent effective schemas share values; active
  incompatible instances fail explicitly. The Contact-only ownership token set and
  active schema are nonpersistent metadata, not a generic form registry.
- `setContactDetails(patch)` validates active IDs/types, accepts incomplete drafts,
  freezes snapshots, and retains identity on no-ops. `getContactSchema()` returns the
  active immutable schema/null; `releaseContactDetails(ownerSymbol)` releases instance
  ownership; `resetContactDetails()` affects Contact only. Validity is derived, not
  stored. Never hold a second block-local customer draft or DOM references in State.
- The loader now accepts optional `optionProviders`, validates/detaches/freezes before
  asynchronous work, keys normalized success by provider contents, and keeps raw URL
  coalescing independent. Conflicting authored/provider sets reject explicitly.
  Failure eviction permits retry. No Checkout logic enters generic form modules.
- Require a real authored Fields hyperlink and explicit matching product-source
  metadata. Contact resolves the existing source without catalogue/pricing requests,
  activating Order Context, route changes or navigation eligibility. Protect State
  and mounting with async generations; dispose subscriptions, listeners, renderer
  and ownership on removal. Multiple instances share values but not IDs/touched UI.
- Values are memory-only and must survive unrelated State/preference restoration.
  Never add them to commerce v2, checkout-preference payloads, local/session storage,
  URLs, analytics, logs or requests. Refresh clears them. Shared source-scoped fixed
  30-minute session draft recovery is deferred; do not implement separate per-block
  persistence. No Address branches, coordinator, composition, Payment or later stages.
- Use block-scoped container queries for available width and preserve authored order;
  adjacent dial/mobile may be grouped using semantic field hooks without rebuilding
  controls. Keep the generic renderer/validation/schema domain-neutral. Reuse this
  hybrid ownership/profile pattern for later forms only when their stage is approved.
- See `blocks/contact-information/README.md` for exact APIs, authoring, lifecycle,
  privacy limits, test manifest, preview and Windows instructions. Run native, both
  strict checkers, generic form, Contact, Cart and Order Summary browser regressions.
  Test dynamic additions/removals/booleans/defaults/visibility, conflicts, cleanup,
  privacy, long errors and narrow containers; visually inspect temporary captures.

## Block 12.2 Delivery Address and Runtime Fields

- Address uses the existing form engine and App State. `checkoutDetails` contains
  independent readonly `contact` and `deliveryAddress: FormValues` branches. Every
  branch mutation preserves the other branch and its unchanged reference. Neither
  enters existing commerce/preferences serialization, URLs, logs or network payloads.
- State exposes `initializeDeliveryAddressDetails(schema, ownerSymbol)`,
  `getDeliveryAddressSchema()`, `setDeliveryAddressDetails(patch)`,
  `resetDeliveryAddressDetails()` and `releaseDeliveryAddressDetails(ownerSymbol)`.
  Match Contact's source lock, independent owner set, schema compatibility, dynamic
  initialization/reconciliation, frozen snapshots and no-op identity. Rejected schema
  changes/patches are atomic. Releasing ownership retains the memory-only draft.
- The setter validates IDs/types, then a changed country clears state/city and a
  changed state clears city, overriding descendants in that same patch. Unchanged
  parents retain descendants. Validate effective geographic membership before one
  publication. Preserve address lines, postal code and dynamic additional values.
- `scripts/checkout/address.js` exports pure `prepareAddressSchema`,
  `resolveAddressRuntime`, `applyAddressPatch`, `assertAddressGeography` and
  `validateAddressDetails`. Require unconditional required text addressLine1/postalCode
  and select country/state/city, prescribed geographic providers and blank defaults.
  If present, addressLine2 is optional text. Lines accept Unicode/punctuation, at most
  500 characters and no Unicode Cc controls. IN PIN and US ZIP/ZIP+4 are raw strings,
  not deliverability checks. Future countries without postal rules fail closed.
- `scripts/config/address-geography.js` imports the existing country records, owns
  immutable parent-qualified state/city records, and derives all option providers.
  Current geography is a documented demonstration subset, never delivery coverage.
  Additional states/cities require only data edits; countries may also need postal
  rules. No Contact/currency/locale/geolocation inference or external API exists.
- Generic `normalizeFieldRuntime(schema, map)` validates frozen per-field
  `{options?, disabled?, help?}` overrides. Runtime lists may be empty; static lists
  stay strict. Mount/update accepts `runtime`; pure `validateValues` accepts the
  normalized map as its third argument. Disabled required fields remain invalid.
  Ordinary runtime/value changes never reload/renormalize static schema or affect
  loader caches. Authored help is preserved; explicit `{}` removes stale overrides.
- Generic `formSchemaKey` is re-exported as Contact's unchanged `contactSchemaKey`.
  The shared `checkout/field-policy.js` sensitive-purpose guard remains defense in
  depth, requiring author review rather than authorizing arbitrary data collection.
- Address retains reviewed errors, stable controls, per-instance focused-child fallback,
  cleanup/generation guards, strict authored hyperlinks and container-query styling.
  No shared block controller, form registry, persistence, complete Checkout composition,
  combined validation, navigation enablement, Billing or later stage is implemented.
- See `blocks/delivery-address/README.md` for authoring, dataset, preview and test
  manifest. Run native, both strict checkers, scoped lint/whitespace, generic forms,
  Contact, Address, Cart and Order regressions. Keep the existing Order browser-close
  limitation separate from functional results; do not modify commerce runtime for it.

## Block 12.3 Shipping Selection and Presentation

- `checkout.shippingMethodId` remains authoritative; never put shipping in Contact or
  Address. `setShippingMethod(id)` validates exact configured IDs before side effects,
  requires ready State, explicit locked source and initialized checkout preferences,
  preserves snapshot identity without writes/notifications for no-ops, and persists
  changed selections before one normal State publication. Membership means eligible
  under the current unrestricted demonstration policy. All sibling values/references
  are preserved. No block-local selection store, eligibility engine or new persistence.
- Existing checkout config owns Standard 0/default, Express 999 and Same-Day 1499 USD
  cents. All three are available. Existing selectors own discount, 18% discounted
  merchandise tax excluding shipping, canonical half-up rounding and display-component
  reconciliation. Do not duplicate totals or change workflow availability.
- Private State `savedCouponCode` retains restored/accepted persistence intent, separate
  from pending attempts and discount entitlement. Shipping saves preserve pending
  restored codes without applying them. Successful validation updates intent; explicit
  removal clears it. Existing authoritative revalidation outcomes govern invalidation;
  failed replacement attempts preserve the prior application/intent. Revision guards
  reject late removed/superseded results. Keep exact checkout-preferences v1 keys/payload.
- `scripts/utils/configuration-loader.js` exports `resolveConfigurationUrl`, `sheetRows`
  and `createConfigurationReader({fetchImpl?,timeoutMs?})`, returning
  `read(reference,base)`. Same-origin JSON, no credentials/query/fragment references,
  redirect rejection, ten-second timeout including response text, 256 KiB limit and
  in-flight URL coalescing are domain-neutral. Raw settled requests are evicted. Form
  loader APIs, field/option conversion and provider-aware normalized caches are unchanged.
- `scripts/config/shipping-presentation.js` exports pure `validateShippingPresentation`
  and `createShippingPresentationLoader({fetchImpl?,baseUrl?,timeoutMs?})`, plus a default
  loader. Accept only complete single-sheet DA envelopes with exactly id/label/description/
  icon columns, inferred only when metadata is absent. Require every business ID exactly
  once, nonblank label <=200/description <=1000 and truck/zap/clock icons. Reject price,
  eligibility, order or other overrides. Return detached frozen records in business order.
  Cache validated success; evict failures for explicit retry. No form-schema normalization.
- Shipping uses existing document `getDiscoveryPricing(document)` and Currency Service
  convertMoney/formatMoney with the same authoritative quote as Order Summary. It never
  fetches rates/formats independently or accepts USD fallback. Standard can say Free;
  paid unavailable prices never become zero. Shared pricing.refresh() handles retry.
  One coalesced store.initialize() is necessary for current pricing/preference readiness;
  do not call refreshProducts or register full commerce lifecycle from Shipping.
- Keep Order Context's route gate, Checkout composition/navigation and compact Summary
  untouched. A test-only Cart-route preview mounts unchanged Summary and demonstrates
  shared selection/recalculation. Reuse Contact/Address surface tokens, native labeled
  radio groups, stable nodes, cleanup/generation guards and validated local icons.
- Read `blocks/shipping-method/README.md` for authoring, strict Methods hyperlink,
  recovery, preview and verification manifest. Shipping preferences alone persist;
  Contact/Address remain memory-only. No Billing, shared draft persistence or later stage.

## Block 12.4 Combined Validation And Reusable Summary

- Extend existing document-scoped Order Context, never add a coordinator, wrapper/
  monolithic form, customer store or second pricing/calculation authority. App State
  owns memory-only Contact/Address values. Source resolver, form profiles, Shipping
  commands, selectors, quotes, coupon intent and persistence schemas remain authoritative.
- `scripts/checkout/validation.js` exports pure `validateCheckout(input)` with frozen
  per-role status/valid/errors, reasons, `validationReady` and literal
  `navigationAllowed: false`. Reuse Contact/Address dynamic/business validation,
  runtime geography/postal checks and configured Shipping IDs. Never fetch, mutate or
  persist in validation. Calculation availability, validation and navigation are distinct.
- Context exposes registration/attemptValidation alongside existing snapshot/subscription.
  `registerCheckoutSection(element,role,handlers)` returns update/dispose with optional
  reveal/focus handlers. Registration is passive outside valid source-matched Checkout.
  Contact/Address lazy-load it only there, guarding delayed imports after disconnect;
  standalone forms must not import pricing-provider modules or activate order work.
- Require exactly one authored and successfully mounted active Contact, Address,
  Shipping and Summary in `main`; count undecorated duplicates. Missing, duplicate,
  loading, error and detached participation fail closed. Retained schemas/values do not
  establish readiness. Reject stale handles, support remount/retry and last-consumer
  cleanup. Observe structural block changes, not internal rendering; reuse coalesced
  State initialization and refresh current catalogue verification on resume, never poll.
- Explicit attempts reveal through existing renderers and focus first invalid section
  in actual DOM order: field, heading/root, then Summary/main fallback. Preserve blur,
  touched state, geography dependencies and stable controls. Require eligible current
  merchandise, complete prices, saved preferences and no pending coupon. Failed
  replacement attempts preserve previously accepted coupons/totals.
- Compact Summary reuses keyed Cart rows and existing line Money: actual image/fallback,
  name, available description/specifications, quantity and item count. Selected Shipping
  label/charge and totals use existing shared quotes/reconciliation. Exclude Saved for
  Later, never fabricate details/stock/prices or use USD fallback. Checkout supports
  applied-coupon removal only; Cart owns entry/replacement. Proceed to Payment remains
  disabled with explicit accessible availability text.
- Only test-server `/local/checkout` and `/checkout` aliases activate composition; leave
  production navigation/implemented steps unchanged. Use existing preview server on port 4190,
  without automatic Cart seeds. Run native, both strict checkers, scoped JS/CSS/whitespace,
  combined journey and Forms/Contact/Address/Shipping/Cart/Summary regressions. Exercise
  both sources, participation/focus/races, pricing/persistence/stock failures and responsive
  viewport/container states; inspect temporary desktop/mobile captures.
- Read `scripts/checkout/README.md` for APIs, exact approved 6-created/13-modified manifest,
  preview commands and exclusions. No Block 12.5, draft persistence, cross-document
  handoff, production Checkout/Payment navigation, Payment/Billing, gateways/backend/QR/COD,
  order creation/Confirmation, DA writes/deployment or dependencies. Customer values
  never enter storage, URLs, analytics, logs or requests.

## Phase 1 Foundation

- `scripts/config/product-discovery.js` exports a frozen default configuration for
  the future DummyJSON endpoint, source USD, Listing default 3, and debounce 300ms.
  The API adapter uses its endpoint; blocks do not consume it directly. Labels and rate policies
  are not established and must not be inferred from these defaults.
- `scripts/models/product.d.ts` separates current `CatalogueProduct` records
  (nullable optional fields, no currency) from normalized `Product` records
  (required source currency, invalid optional fields omitted), and declares the
  allowlisted API product and response envelope.
- `scripts/models/currency.d.ts`, `product-discovery.d.ts`, and `services.d.ts`
  describe future pricing/currency values, application state/configuration, and
  service contracts. `ProductDiscoveryState.products` uses normalized `Product`
  records to keep application consumers independent of data providers. The live
  store now receives the selected adapter's normalized catalogue. State and blocks
  remain outside the unchanged Phase 1 strict checker scope.
  `PricingSnapshot.targetCurrency` is the requested display currency, independent
  of provider; `ExchangeRate` retains both `base` and `target`. Its discriminated
  union still requires a quote only when ready. These declarations do not add
  runtime pricing state or currency conversion.
  The abstract service requires `loadProducts()` and `getProductById()`; its
  default record type remains `CatalogueProduct`.
- `npm run typecheck:product-discovery` runs TypeScript with strict JavaScript
  checking and no emit over the configuration, existing Product Service, models,
  and `test/product-contracts.ts`. Do not assume state or blocks are checked yet.
  JSDoc references do not introduce runtime model imports or a build step.
- `test/product-discovery-foundation.test.mjs` adds native configuration checks;
  run it alongside all existing native and browser suites. Declarations, checker
  configuration, and tests are excluded from EDS delivery through `.hlxignore`.

## Product Data Contract

The service validates the whole catalogue and deeply freezes successful data.
Use stable, unique, case-sensitive nonblank string IDs with no surrounding whitespace
and nonblank string names. Existing optional fields may be absent or null:

- `brand`, `category`, `image`, `description`: strings when present.
- `price`: finite nonnegative number, including zero; currency is not inferred.
- `rating`: finite number from 0 to 5, including zero.
- `availability`: boolean; missing does not mean unavailable.
- `specifications`: an object of string values when present.

Image URLs must satisfy the service's protocol validation. Resolve relative image
paths consistently with the catalogue URL, not the current content page. Do not
invent product images, specifications, prices, ratings, or availability.

The existing sample includes an ID/name, brand/category, numeric price/rating,
boolean availability, an image path, a description, and processor/RAM/storage
specifications. Reuse that contract without requiring every optional field. Additional
fields are not automatically validated; schema extensions need explicit validation
and consumer tests. Missing sample media may depend on separately published content.

## Existing Shared APIs

### Product Service

- `loadProducts()` is the canonical loading method. The existing exported
  `getAllProducts()` delegates to it as a compatibility alias, sharing the
  in-flight request and successful catalogue data; it is not required by the
  abstract service contract. The catalogue URL is relative to the service module,
  not the document.
- Failed loads clear the cache for the next explicit retry. Do not add independent
  block fetches or assume the successful cache has a refresh mechanism.
- `getProductById(id)` performs exact ID lookup and returns null for an unknown ID;
  malformed IDs reject before fetching.
- `ProductServiceError` exposes `code` and `status`. Handle `NETWORK_ERROR`,
  `HTTP_ERROR`, `INVALID_JSON`, and `INVALID_DATA` without inventing partial records.

### Product Normalizers (Phase 2 Step 1)

- `scripts/services/product-normalizer.js` exports pure `normalizeLocalCatalogue(records, baseUrl?)`
  and `normalizeDummyJSONCatalogue(response, baseUrl?, enrichment?, enrichmentBaseUrl?)`,
  returning detached, deeply frozen
  `Product` arrays with source USD. These helpers do not fetch, cache, select sources, or wire state.
  Two-argument API calls remain compatible and use an empty enrichment map.
- Local records retain valid modeled values, including zero, false, and blank strings; nullable
  optional values are omitted. Images resolve against the local catalogue URL by default.
  Invalid local values reject rather than silently changing the existing validated catalogue.
  Blank images remain blank because both blocks skip them. File images are allowed only with
  a file base, matching the local service; an HTTP(S) EDS base rejects file images.
- DummyJSON requires a complete envelope: nonnegative safe-integer total/skip/limit, zero skip,
  and products.length equal to total. Returned limit may be zero or cover the returned count.
  An empty complete catalogue accepts any nonnegative safe-integer limit. Completeness is
  checked against the provider-reported total, not an independently known product count.
  Required identity failures and duplicates reject the whole catalogue; invalid optional API
  fields are omitted. API media uses HTTP(S), with thumbnail then first valid image as fallback.
- Comparison specifications include only SKU, warranty, shipping, return policy, and positive
  minimum order quantity from the provider. Delivery, warranty and returns also have typed
  optional PDP fields. Valid review samples use the restricted rating/comment/author/date
  contract with `demonstration: true`; emails, raw metadata, weight and dimensions are not retained.
  Explicitly empty API images/reviews arrays remain present and cannot be replaced by enrichment;
  nonempty arrays whose entries are all invalid retain the existing omission behavior.
- Failures reuse `ProductServiceError` with `INVALID_DATA` and source/reason messages through a
  one-way import; the existing Product Service does not import or invoke the normalizers.
- Run `node --test test/product-normalizer.test.mjs` with the existing native regression suites.

### Standalone Service Adapters (Phase 2)

- `scripts/services/local-product-adapter.js` default-exports `createLocalProductService()`;
  it normalizes the existing loader's records without changing its catalogue or cache.
- `scripts/services/dummyjson-product-service.js` default-exports `createDummyJSONProductService()`;
  it requests the configured endpoint with limit=0 and skip=0, then normalizes the full response.
  These exports are factories, not singleton instances; import/construction never fetches.
- Both implement the existing `NormalizedProductServiceContract`: `loadProducts()` and exact
  `getProductById(id)` lookup over the complete cached USD catalogue, with null for unknown IDs.
  Each factory has its own normalized promise cache. Rejected promises clear for explicit retry;
  successful results stay cached. Local factories still share the existing raw loader cache.
- DummyJSON uses AbortController and a fixed ten-second timeout through response-body reading.
  Timeouts/network failures use NETWORK_ERROR, HTTP failures retain HTTP_ERROR/status,
  JSON failures use INVALID_JSON, and normalizer INVALID_DATA errors pass through unchanged.
  Timers always clear. No automatic retry, local fallback, or API detail request is implemented.
- App State consumes the selected adapter through the source resolver. The original loader
  remains unchanged; selectors and blocks contain no provider-specific logic.
- PDP Redesign Gate 1 moves only the existing demonstration entry into
  `data/product-enrichment.json`, with exact `local`/`dummyjson` maps and an empty Local map.
  The existing `scripts/config/product-enrichment.js` default export is now lazy
  `loadProductEnrichment(): Promise<ProductEnrichmentConfiguration>`. Resolve its resource
  with `new URL('../../data/product-enrichment.json', import.meta.url)`; exported
  `enrichmentBaseUrl` is that JSON URL. Only the DummyJSON adapter calls the loader. Imports,
  factory construction and Local loads remain enrichment-request-free. Do not import it into
  the normalizer, Local adapter, State or PDP blocks, or add a catalogue/store/source override.
- Start API and handled enrichment reads together. API failures retain prompt original
  rejection; API success awaits enrichment before unchanged normalization/freezing/caching
  and publication. Each request has an independent ten-second abort timeout through its body
  read and timer cleanup. Keep the complete API endpoint/parameters and per-factory API cache.
  Concurrent enrichment calls share one module-scoped promise and deeply frozen configuration.
- Missing/HTTP/network/timeout enrichment is optional: cache empty maps and issue one safe
  developer warning per module lifecycle, without shopper UI changes or automatic retries.
  Malformed JSON rejects with INVALID_JSON; invalid source envelopes/matched authored fields
  reject with INVALID_DATA. Rejected loader/adapter promises clear for explicit retry.
  `invalidateProductEnrichment(configuration)` identity-guards matched-field invalidation;
  stale failures cannot discard newer configuration and invalid API payloads retain valid
  configuration. Cached successes/availability fallback require a fresh document to reload.
- Pass the loaded `dummyjson` map and JSON base URL as the normalizer's third/fourth arguments.
  Source envelope validation requires exactly two record maps, an empty Local map and exact
  nonblank unpadded DummyJSON map keys. Keep matched-field/effective-value validation in the
  existing normalizer; unknown IDs remain ignored. Preserve the original Local data and behavior.
- Validate matched authored field shapes independently, including losing values; then
  validate relationships against the effective API-first result. Reject protected canonical
  fields and discountPercentage with existing INVALID_DATA diagnostics. Fill only absent
  own properties, omitting optional null/undefined entries; preserve zero, empty strings and
  provider arrays without replacement/concatenation. Keep API specification values/order and
  append only missing supplementary keys. Require a genuine supported provenance-kind string.
- Unknown enrichment IDs never create products. Related IDs must be exact nonblank unpadded
  unique strings without self-references. Reconcile against the same catalogue and prune
  unresolved related/specification-highlight references. Reuse URL validation, restricted
  nested copying and deep freezing; never mutate responses or configuration.
- PDP refinement adds optional `specificationHighlights` to the shared Product/PDP/API
  contract: zero to four entries with exactly nonblank string `key`, `icon`, `label`, `value`.
  Keys are unique and unpadded. Allow only `cpu`, `memory`, `hard-drive`, `monitor`, `laptop`,
  `battery`, `shield-check`, `information` identifiers; never accept raw SVG or extra fields.
  Validate matched authored values even when losing; valid API own properties win, including
  explicit empty arrays. Omit optional null/undefined values. Detach nested entries before
  deep freezing and never inject presentation/sample cells into genuine specifications.
  Retain legacy `specificationHighlightKeys` reconciliation; structured entries take priority,
  including empty arrays. Render supplied labels/values verbatim, not generated descriptions.
  Illustrative configuration/features for exact IDs 78–82 belong only in enrichment JSON
  with demonstration provenance and visible qualification; ID 81 is Lenovo Yoga 920.
- The existing ID "1" entry is demonstration merchandising text only. Sample reviews,
  review counts, discounts, delivery guarantees, warranties or return promises must not be
  claimed as verified facts. Never infer counts from sample length or original prices from
  percentages. Provider provenance records origin, not independent verification. Optional
  PDP contracts do not imply completed UI, extra Local content or commerce changes.
- Run `node --experimental-vm-modules --test test/product-service-adapters.test.mjs` alongside
  the existing native suites. Phase 1 checker files remain unchanged; adapters are checked
  separately using the same strict, exactOptionalPropertyTypes, noEmit compiler settings.
- Native JSON parsing cannot reject duplicate keys. Before publication, run the existing
  adapter test with `--test-name-pattern="authored enrichment JSON"`; it validates grammar and
  uses the existing development-only ESLint parser to reject duplicate decoded keys, including
  nested/escaped collisions. No new parser/dependency reaches browser delivery. Do not claim
  runtime duplicate detection or skip this authored-data safeguard. Browser fixtures and the
  PDP journey count the enrichment resource separately, while retaining all catalogue, source,
  pricing, commerce and UI assertions. Gate 1 does not implement rendering or new PDP actions.

### Standalone Source Selection (Phase 3 Gate 1)

- `scripts/config/product-source.js` default-exports `readProductSource(doc = document)`.
  It delegates to `readCustomMetadata('product-source', doc)` from
  `scripts/utils/custom-metadata.js`. This named helper accepts any metadata key and pairs
  head `custom-meta-key` and `custom-meta-value` elements by position, selecting
  keys exactly matching `product-source`. It returns `{ count, value }`: matching key count
  plus exact corresponding values, joined for duplicates. Missing values are blank. This
  distinguishes absence from present blank values and duplicates. Imports never read metadata.
- `scripts/services/product-service-resolver.js` default-exports
  `createProductServiceResolver(readSource)`. Inject a synchronous reader returning that
  shape; the resolver itself has no runtime DOM dependency. `getService()` returns the
  existing `NormalizedProductServiceContract`. Gate 4 also adds `getSourceSelection()`:
  null until successful selection, then the same frozen `{ source, explicit }` record.
  Source is exact `local` or `dummyjson`; explicit is false only for absent-metadata local
  fallback. Inspection never resolves, rereads, constructs, fetches or throws a retained
  failure. App State delegates through `getProductSourceSelection()` without snapshot fields.
  `resolveSourceSelection()` deliberately resolves through this same resolver's getService()
  and returns its frozen source record without loadProducts(). First resolution constructs
  only the selected adapter, locks metadata selection/failure, and propagates retained errors.
  State delegates through argument-free `resolveProductSourceSelection()` on the same private
  resolver initialize() uses. It never accepts a URL source override, fetches, changes State
  status/products or reads currency preferences. Construction and passive getters remain lazy.
- Construction does not read metadata, construct adapters, or fetch. First access selects
  local for absent metadata or one exact `local` value, and API for one exact `dummyjson`.
  Present blanks, whitespace, casing variations, unknown values, and duplicate tags reject
  with existing `ProductServiceError` / `INVALID_DATA`. Never trim or normalize source values.
- Only the selected adapter is constructed. Each resolver retains its first service or
  resolution error and never rereads metadata or switches sources. Resolution itself does
  not load products; adapter loading, cache identity, and explicit retries remain unchanged.
- Gate 2 connects this layer through one module-scoped App State resolver. Missing metadata
  defaults to local; exact `dummyjson` opts into API. Source selection is locked per page
  lifecycle, not runtime switching. Phase 1 configuration, declarations, and checker remain
  unchanged; no block selects or fetches its own source.
- Run `node --experimental-vm-modules --test test/product-source-selection.test.mjs` alongside
  the existing native suites. Tests use isolated VM graphs, injected readers, construction
  doubles, and real adapters; no DOM is needed for resolver tests or live network requests.

### Currency Foundation (Gate 1)

- `CurrencyCode` in `scripts/models/currency.d.ts` is USD, INR, EUR, or GBP.
  `CurrencyDefinition extends Currency`, reusing readonly code and fraction digits and
  adding readonly displayName and symbol. Existing money, rate, pricing, and service
  contracts are otherwise unchanged; no Currency Service implementation exists yet.
- `scripts/config/currency.js` exports a readonly `supportedCurrencies` array and a default
  frozen configuration. USD / US Dollar, INR / Indian Rupee, EUR / Euro, and GBP / Pound
  Sterling each have their display symbol and two fraction digits. Every definition and
  the array are frozen. `canonicalCurrency` and `fallbackCurrency` are USD;
  `rateCacheDurationMs` is 86400000. This duration does not implement rate caching.
- Configuration imports do not read metadata or fetch resources. Gate 1 introduces no
  conversion, visitor preferences, currency state, or UI. The Phase 1 checker configuration
  stays unchanged; the existing type fixture imports and checks the currency configuration.
- Reuse foundation and metadata native tests for configuration immutability, generic
  positional metadata pairing, missing values, duplicates, and unchanged source selection.

### Frankfurter Rate Provider (Currency Gate 2)

- `scripts/services/frankfurter-rate-provider.js` default-exports
  `createFrankfurterRateProvider({ fetchImpl = fetch, now = Date.now } = {})`, exposing
  only `loadRates(): Promise<readonly ExchangeRate[]>`. Construction never fetches.
- Every call requests the v2 rates endpoint with USD base and the configured non-USD
  target codes in one `quotes` parameter. No identity quote, caching, concurrent request
  deduplication, retry, fallback, conversion, preferences, state, or UI is implemented.
- Validate the HTTP response and JSON array, exact USD base and supported targets,
  complete coverage without duplicates, finite positive numeric rates, and real UTC dates
  not later than the injected clock's UTC day. Preserve each row's own observation date.
  Return detached frozen records and a frozen array in configured target order.
- `provider: 'frankfurter'` identifies the API service. Default rates blend multiple
  underlying providers; do not describe them as ECB or single-central-bank rates.
  API date becomes `asOf`; one post-body clock reading supplies all `fetchedAt` fields.
  `expiresAt = fetchedAt + rateCacheDurationMs` supplies cache-wrapper metadata;
  the provider itself remains uncached.
- A ten-second abort timeout remains active through body reading and clears in all paths.
  Reuse ProductServiceError NETWORK_ERROR, HTTP_ERROR with status, INVALID_JSON, and
  INVALID_DATA. Reject invalid batches completely rather than returning partial rates.
- Run `node --test test/frankfurter-rate-provider.test.mjs` and the complete native suite,
  the unchanged Phase 1 checker, and a separate strict JSDoc provider check. Tests inject
  fetch/time and use native mocked timers; they do not depend on live API availability.

### In-Memory Rate Cache (Currency Gate 3)

- `scripts/services/currency-rate-cache.js` default-exports
  `createCurrencyRateCache({ provider, now = Date.now } = {})`, exposing `loadRates()`.
  The default Frankfurter provider shares the injected clock. The named `currencyRateCache`
  export is one shared instance; factory instances are independent and request-free to create.
- Validate normalized batches before insertion and reuse: all unique configured non-USD
  targets, USD base, Frankfurter service identity, positive finite rates, real observation
  dates, safe timestamps, and exactly the configured 24-hour lifetime. Reject future
  fetchedAt values and expired entries. Preserve each record's base, target, asOf and times.
- Store detached frozen records and a frozen array. Reuse valid array identity. Batch expiry
  is the earliest record expiry, with equality expired; reads never renew timestamps.
  Observation dates can differ and a new calendar day alone does not invalidate the cache.
- Assign one in-flight promise before invoking the provider in a microtask. Concurrent and
  reentrant consumers share that promise. Clear it on either outcome. Failed or malformed
  batches never populate the cache; later explicit calls may request again. Provider errors
  pass through unchanged; malformed normalized data uses ProductServiceError / INVALID_DATA.
- Discard invalid retained data before fetching; never return stale rates after failure.
  Clock rollback and invalid clock readings invalidate retained data, and freshness is checked
  again at request settlement. No automatic retries or stale fallback are implemented.
- This is in-memory only, without localStorage/sessionStorage or application integration.
  Reload/full-page navigation loses it; tabs do not share it. No conversion, formatting,
  visitor preferences, state, selectors, or UI changes. The provider remains unchanged.
- Run `node --test test/currency-rate-cache.test.mjs`, all native suites, the unchanged
  Phase 1 checker, and a separate strict JSDoc cache check. Tests cover deferred promises,
  expiration boundaries, validation, rollback, failure recovery, and real-provider wrapping.

### Visitor Currency Preference (Currency Gate 4)

- `scripts/services/currency-preference-service.js` default-exports
  `createCurrencyPreferenceService({ readDefault, getStorage } = {})`, with synchronous
  `getCurrency()`, `setCurrency(code)`, and `clearPreference()` returning CurrencyCode.
  Derive supported codes exclusively from `scripts/config/currency.js`. Defaults use
  `readCustomMetadata('default-currency')` and lazy `window.localStorage` access.
- Construction/import do not access browser resources. Initial resolution is lazy and
  memoized: valid raw saved code under `product-discovery.currency`, then exactly one
  supported metadata value, then configured fallback USD. Codes are exact, without
  trimming, case conversion, or JSON decoding. Invalid saved values are ignored without
  rewriting; missing/blank/duplicate/unsupported metadata and reader failures fall back.
- Keep session selection in memory even if persistence fails. Storage acquisition/getItem
  failures fall through to metadata/fallback. setItem failure still changes selection.
  Clearing resolves the page default once and caches it, removing only the preference key; removeItem failure
  must not reread stale storage or undo clearing during that session. An old persisted
  preference may reappear after reload if removal failed. No storage-event listeners.
- Unsupported explicit choices throw ProductServiceError / INVALID_DATA before side
  effects. This service never loads products or rates, converts, or formats prices.
  It does not change the provider/cache, product adapters/normalizers/selectors, or blocks.
- App State owns one instance and is the application consumer API, not an independently
  mutable shared preference singleton. Use `getState().selectedCurrency`, `setCurrency(code)`,
  and `clearCurrencyPreference()`. Storage failures must never become product-loading errors.
- Run `node --test test/currency-preference-service.test.mjs`, focused state/selector tests,
  the complete native suite, unchanged Phase 1 checker, separate strict JSDoc service check,
  and scoped lint. Listing browser tests isolate storage per iframe without touching real
  saved preferences and cover positional metadata, both product sources, and failed storage.

### Currency Service (Currency Gate 5)

- `scripts/services/currency-service.js` default-exports
  `createCurrencyService({ rateCache = currencyRateCache, now = Date.now } = {})`.
  Exposes `getRate(base, target)`, `convertAmount(amount, quote)`, and
  `formatMoney(money, locale?)`. Construction/import do not fetch or read browser data/time.
  Reuse the existing USD-based cache and configuration; do not duplicate their policies.
- Support USD source amounts only and configured targets. Reject unsupported currencies
  and non-USD bases with ProductServiceError / INVALID_DATA before cache access. Do not
  infer inverse/cross rates. USD needs no cache call. Missing/invalid/expired/failed rates
  return a frozen USD identity quote, never the requested target with a fabricated rate.
  Identity provider is 'identity', rate is 1, dates/timestamps use the injected clock, and
  expiry uses the configured duration. USD fallback must not change visitor preference.
- Convert finite nonnegative major-unit prices into separate frozen Money. Preserve raw
  normalized USD prices. Multiply shortest decimal representations using BigInt coefficients
  and round once, half-up, to configured target fraction digits; do not round USD first.
  Reject invalid direct quotes and unsafe integer minor-unit results. No epsilon rounding
  or floating-point multiply-then-round shortcut is used.
- Format Money with Intl currency/locale conventions and exact BigInt integer parts plus
  the fractional remainder, preserving safe-integer cents. Optional locale is a string;
  omitted locale uses the runtime default. Reject malformed Money and invalid locales.
  Formatting neither converts again nor fetches rates.
- Gate 6 owns Product Discovery integration and passes selected currency/page locale.
  Gate 5 does not edit state, blocks, selectors, preferences, normalization, or adapters.
  No price snapshot orchestration, currency UI, or fallback notification UI exists yet.
- Run `node --test test/currency-service.test.mjs`, all native suites, unchanged Phase 1
  typecheck, standalone strict JSDoc service check, and scoped lint. Cover half-cent/exponent
  rounding, identity, all targets/locales, large safe Money, invalid inputs, USD fallback,
  and real-cache deduplication/expiry/failure recovery without live network dependencies.

### Product Discovery Pricing (Currency Gate 6)

- `createProductPricingService({ store, currencyService, now })` is lazy and exposes
  the `ProductPricingServiceContract`: `subscribe(listener)` immediately supplies a
  snapshot and returns unsubscribe; `getSnapshot()` returns immutable derived pricing;
  `setAuthoredCurrency(stringOrNull)` validates against supported configuration;
  `formatPrice(id, locale?)` and `formatUsd(amount, locale?)` return text or null.
- The context owns one coordinator per section/group. Matching Listing and Comparison
  consume the same atomic snapshot; neither obtains quotes nor converts independently.
  All rounding, conversion and currency formatting remain in Gate 5. The original
  normalized USD prices remain unchanged, including reference identity.
- Preference `getSource()` and state `currencySource` distinguish `visitor`, `default`,
  and `fallback`. Explicit visitor USD must override authored non-USD defaults. A valid
  page default also overrides authored currency. Only fallback provenance uses the unique
  matching Listing's supported authored default; missing/invalid/ambiguous defaults use USD.
  Preserve authored trimming, casing and last-row-wins behavior. Clearing restores the
  cached page default or allows the group default when metadata falls back.
- `ProductPricingSnapshot` adds a frozen ID-to-Money `amounts` map. Requested currency
  stays in `targetCurrency`; actual amounts use `quote.target`. Gate 5 rate failure yields
  a consistent all-USD snapshot without rewriting preference. Loading/error snapshots
  have no old/partial amounts; blocks show loading/unavailable placeholders.
- Price filters and both price sorts use canonical USD. Label numeric inputs, legends
  and active thresholds USD, even while displayed prices use another currency. Format
  thresholds via `formatUsd`, never the selected target. Currency changes preserve
  filters, price ordering, pagination and comparison IDs.
- Revision checks reject stale async results. Last-consumer unsubscribe disconnects
  store observation and invalidates pending work; reconnect recomputes current pricing.
  There is no timer refresh; expired snapshots refresh on a subsequent store update.
- Run `test/product-pricing-service.test.mjs` with the state/preference/selector suites,
  all native tests, Phase 1 contracts, standalone strict service checks, scoped lint,
  all six Product Discovery browser source variants, Hero and AI. Strict contracts cover
  the pricing APIs consumed by Listing, Comparison and USD filter thresholds; the unchanged
  Phase 1 checker does not check complete block implementations.
- Preserve real responsive assertions. Comparison uses one native table at every width,
  with only product columns, spanning section/specification-label rows, and explicit
  value-cell header associations. Mobile keeps products side by side with horizontal
  scrolling inside the named keyboard-focusable Comparison region only. Verify resizing
  both directions, retained table/control DOM and focus, readable labels while scrolling,
  and no page overflow in a standalone browser if integrated hidden iframes suspend events.
  No currency selector UI or Gate 7 behavior is introduced.

### PDP Foundation Contracts and Navigation (Gate 1)

- `scripts/models/commerce.d.ts` declares readonly cart lines (`productId`, `quantity`),
  cart/wishlist state, and a version-1 persistence payload scoped to `local` or `dummyjson`.
  Persist IDs and quantities only; never product records, prices, or UI state. These
  contracts do not implement persistence, quantity validation, or App State mutations.
- `scripts/models/product-detail.d.ts` reuses Product, ProductDiscoveryState,
  ProductPricingSnapshot and ServiceFailure. ProductRouteSelection distinguishes selected,
  missing and invalid IDs. ProductDetailSnapshot distinguishes missing-id, invalid-id, loading,
  not-found, ready and loading-error; only ready contains a normalized product. The minimal
  ProductDetailContext exposes getSnapshot(), subscribe(listener) returning unsubscribe,
  and retry() returning Promise<ProductDetailSnapshot>. Gate 4 implements this contract.
- `scripts/utils/product-navigation.js` now exports buildProductUrl(productId, source) and
  readProductRoute(url). Gate 4 source review replaces the original ID-only contract with
  `/product?productId=...&source=local` or `source=dummyjson`. Only this utility knows the
  path/query contract. Selected results include source; invalid builder sources throw
  TypeError. Missing/invalid/duplicate source on a selected route rejects, including legacy
  ID-only links. The token asserts consistency, never selects a catalogue. Preserve
  opaque string IDs, casing, leading zeros and encoded special characters. Builder
  invalid IDs throw TypeError; parser invalid inputs return frozen discriminated results.
  Parse HTTP(S) URL objects/absolute strings or root-relative routes. Reject empty/padded
  IDs, duplicate parameters, extra parameters, wrong paths and malformed URLs; ignore
  fragments. No browser-global access, fetch, automatic navigation or routing framework.
- Run test/product-navigation.test.mjs and strict assertions in test/product-contracts.ts,
  the unchanged checker, standalone strict navigation check, scoped lint and diff hygiene.
  Do not infer completed cart, wishlist, Listing navigation, persistence or PDP blocks
  from these declarations. They remain subsequent reviewed gates.

### Commerce Persistence (PDP Gate 2)

- `scripts/services/commerce-persistence-service.js` default-exports the lazy factory
  createCommercePersistenceService({ getStorage } = {}). Inject a synchronous accessor
  returning getItem/setItem storage for native tests; default localStorage access occurs
  only during operations. Never fetch or maintain independent in-memory commerce state.
- The CommercePersistenceServiceContract exposes read(source) and write(source, payload).
  Use exact source-scoped keys product-discovery.commerce.v1.local and
  product-discovery.commerce.v1.dummyjson. Writes accept the full Gate 1 PersistedCommerce
  payload; no storage/HTTP/provider types are added to that payload contract.
- CommerceReadResult is success with detached frozen data, empty with null for missing
  data, or invalid-data/storage-unavailable/storage-error with null. CommerceWriteResult
  has success or one of those three failure statuses. Accessor failures/absent storage are
  unavailable; getItem/setItem exceptions are storage-error. Invalid JSON, structure,
  version, source or serialization are invalid-data. Do not propagate or log storage details.
- Validate exact own fields, dense arrays, unpadded nonempty string IDs, positive safe
  integer quantities, and no duplicates within cart or wishlist. Reject extra fields,
  never silently clamp or normalize. Preserve caller objects and serialize detached data.
  Reads never rewrite malformed/future-version data or cache commerce results.
- Product membership, stock, restoration policy and commerce commands belong to App State
  in a subsequent gate. This service performs structural persistence validation only.
  App State, comparison, navigation, Listing and PDP blocks are not changed by Gate 2.
- Run test/commerce-persistence-service.test.mjs, the unchanged strict checker and added
  test/product-contracts.ts assertions, standalone strict service check, scoped lint and
  diff hygiene. Cover both sources, corrupt payloads, storage failures and no mutation/cache.

### Product Detail Context and Listing Navigation (PDP Gate 4)

- `scripts/utils/product-detail-context.js` exports createProductDetailContext({ store,
  pricing, readSource, url }), implementing the existing ProductDetailContext/Snapshot contracts.
  Require supplied existing services, including store.getProductSourceSelection(),
  store.resolveProductSourceSelection(), and
  synchronous readSource returning existing ProductSourceMetadata. The discovery owner
  supplies readProductSource(doc); read selected-route metadata and URL once. Never
  create a catalogue, resolver, adapter, commerce store or price calculation here.
- The existing discovery owner exports getProductDetailContext(doc = document), caching
  one context per document, and getDiscoveryPricing(section = document, group = 'default'),
  exposing its existing scoped pricing coordinator. All PDP consumers share the document
  context/default pricing group; never instantiate a context/service separately per block.
  PDP document/default pricing is independent from Listing section/group coordinators and
  does not automatically inherit a Listing instance's authored default or identity.
- getSnapshot returns frozen derived snapshots with existing State/pricing references.
  Missing/invalid routes yield missing-id/invalid-id without loading. Selected routes yield
  loading for idle/loading State, loading-error with State ServiceFailure after failure,
  and ready/not-found from exact normalized catalogue lookup. Reuse product references.
  Product readiness and the embedded pricing status remain independent.
  Selected routes require exactly one explicit supported metadata value matching the URL
  token and the locked explicit resolver source, rechecked before normalized lookup.
  Missing/invalid/duplicate/mismatched metadata, implicit local fallback or ready State with
  no source record yields loading-error / ServiceFailure INVALID_DATA with no product.
  Known-invalid metadata blocks subscriptions/initialization; reader exceptions fail safely.
  Before selected-route connection or explicit retry, resolveProductSourceSelection() locks
  the actual State resolver source without loading; require an explicit match before any
  subscriptions, initialize() or product request. A metadata change between construction and
  first subscription cannot cause a mismatched catalogue request. Failed source preparation
  is a context loading-error even while State remains idle, with no independent metadata
  reread treated as selection proof. Later initialize() uses the same locked service.
  Source tokens never override selection or cause fallback/alternate catalogue loading.
  Configuration is captured once and correction requires a fresh page lifecycle, not retry.
- subscribe validates/isolates listeners and returns unsubscribe. First consumer connects
  to State/pricing once and initializes only an idle selected catalogue with valid source.
  Additional consumers
  share subscriptions; last unsubscribe releases both. Ignore late callbacks, suppress
  unchanged snapshot references and preserve reentrant publication semantics. Pricing
  retains its established internal shared State subscription while active.
- retry validates/resolves the same source before initialize, returning the detail snapshot after success or
  failure. Do not auto-retry errors, add a State retry API or refetch a ready catalogue.
  Inactive getSnapshot refreshes current references without subscribing or loading.
- Listing headings use normal anchors from buildProductUrl(product.id,
  getProductSourceSelection().source), using the recorded resolver identity rather than
  rereading metadata; preserve separate
  comparison controls and focus styling. No related-product cards or PDP bootstrap were added.
  Blank pages can consume the lazy context without blocks; no eager bootstrap was added.
  Obtain getProductDetailContext() and subscribe to initialize existing State; no consumer
  means no initialization. Full-page navigation resets State/source locks. Generated links
  fail closed against a different PDP source even with overlapping IDs. The source token
  is not authenticated provenance; manually edited tokens assert the configured catalogue,
  not historical origin. Never infer/switch sources from IDs or tokens.
- Run test/product-detail-context.test.mjs, navigation tests, all native suites, strict
  fixture/standalone context checks, scoped JS/CSS lint, diagnostics and diff hygiene.
  Verify Listing/Filter/Comparison for both sources and click/direct/reload resolution.
  Clearly distinguish mocked blank-document checks from published DA.live verification.

### PDP Block Consumers and Lifecycle

- PDP blocks use `getProductDetailContext(block.ownerDocument)` and the existing
  document/default pricing coordinator, never a separate context, catalogue, State,
  resolver, source selector or price calculation. Consumers remain lazy; no block-free
  page bootstrap is introduced. Preserve the approved route/source and retry contracts.
- `scripts/utils/product-detail-block.js` exports `watchProductDetail(block, render, onDisconnect?)`.
  Creation obtains the existing context without loading. The returned idempotent
  `connect()` subscribes; `disconnect()` unsubscribes; `retry()` delegates to the context
  and returns its snapshot promise. One shared removal observer per document releases
  detached blocks and stops at the last registration. Explicit redecoration reconnects
  reattached blocks without refetching ready products. Consumers guard repeated
  decoration locally. `productDetailMessage(snapshot)` returns safe non-ready messages.
  The optional cleanup callback runs once after subscription/removal-observer cleanup
  for each active disconnect. Existing two-argument callers remain unchanged. Consumers
  using it rebind aborted node listeners before reconnecting; repeated disconnects are no-ops.
- Current consumers are `product-image-gallery`, `product-information`, `product-actions`
  `product-tabs` and `related-products`.
  All preserve
  optional authored introduction nodes and need no authored product/configuration rows.
  Render only the ready normalized product reference. Announce the other five statuses;
  delegate explicit loading-error retry without bypassing source validation.
- Media consumers use actual normalized `image`/`images`, not specifications or invented
  views. Keep selection local and stable across unrelated shared updates, handle missing
  and failed media without refetching, and provide accessible keyboard controls only
  when multiple images exist. Do not extend normalization from a display block.
- Information uses `getDiscoveryPricing(document).formatPrice(id, locale)` and the detail
  snapshot's independent pricing status. Truthfully label quote fallback currency;
  never infer conversion, original prices, discounts or inventory. Optional normalized
  fields can be displayed without manufacturing missing values or purchase rules.
- Actions owns only local quantity drafts and feedback. Use existing addToCart merge
  semantics and setWishlistSelected; derive count/membership/remaining capacity from
  every shared State snapshot, even when the selected product reference is unchanged.
  Validate positive safe integers and merged capacity before commands; unknown stock
  is not zero. Never clamp drafts, invent variants or calculate/store prices. Unavailable
  stock disables cart controls, not wishlist. Stage A alone owns storage writes.
- Actions preserves controls/drafts during shared updates and follows the existing
  removal/redecoration lifecycle. Provide numeric input, named steppers, native keyboard
  activation, visible focus, pressed wishlist state, atomic status/alert feedback and
  truthful session-only save notices. Successful memory updates remain successful even
  when persistence fails; do not expose storage codes or change product-loading errors.
- Product Tabs renders five manually activated, instance-local tabs using the existing
  snapshot: Overview, Specifications, Reviews, Q&A and Support. Preserve arbitrary
  specification keys/values and safe text rendering. Missing content outside Reviews uses
  explicitly labelled demonstration/example content, never verified specifications or
  seller commitments. Reviews excludes demonstration entries (including aggregate demo
  provenance) and generated examples; its neutral empty state is "No reviews yet."
  Render the unchanged aggregate stars/value, native-radio star form, then the review
  list (bold name, stars, text), without origin labels or separate counts. Retain origin
  internally and never combine local entries into Product ratings/counts.
  Do not merge illustrative highlights into specs.
  API specifications retain the existing allowlisted
  mapping and minimum-order text remains descriptive. Preserve nodes across unrelated
  State/pricing updates; out-of-stock does not hide information. Unique heading IDs,
  abortable retry listeners and the shared disconnect hook support independent instances
  and explicit reconnection without another catalogue request.
- Related Products reads ready `snapshot.product` and `snapshot.appState.products`.
  Use `selectRelatedProducts`, not the Listing's filtered/sorted selector. Render up
  to three original catalogue products in order, including unavailable matches. Missing
  categories/no matches have an unobtrusive empty state. Normal anchors use
  `buildProductUrl(candidate.id, getProductSourceSelection().source)`; no routing alias,
  comparison or commerce controls are added. The shared document pricing coordinator
  covers every catalogue ID. Update prices/fallback notices without replacing cards.
  Product/catalogue reference guards preserve nodes and focus across unrelated State
  updates. Use the existing optional disconnect callback for retry/media listener
  abortion; rebind once and reconcile already-completed images on explicit reconnect.
- Focused browser coverage is `test/pdp-blocks.html` with `.browser.js`, using isolated
  documents, actual foundation modules and mocked network/storage boundaries. Verify
  each consumer alone and together, both sources, statuses, normalized identity,
  one product request, pricing/fallback, media, keyboard/focus, repeat decoration,
  removal and late catalogue completion. Visible fixtures are needed for native focus.
  Check actual media/layout over local HTTP; keep mock/preview evidence distinct from
  published DA.live verification. Actions tests also cover merge/stock validation,
  unavailable wishlist, source-isolated restoration/writes, multiple instances and
  both removal orders. Native Enter/Space tests explicitly skip without the existing
  Playwright binding; verify them in standalone Edge. Product Tabs coverage extends this
  runner using raw API fields through real normalization, both sources, blank/safe/long
  details, native retry keys, retained nodes, lifecycle cleanup, responsive sizes and
  2x CSS zoom. Focus with `?only=product-tabs&source=local` or `source=dummyjson`.
  `product-review-storage.js` is independent browser persistence, not a second store:
  version/source/productId/reviews envelope, source and encoded-ID-scoped localStorage
  keys `product-discovery.reviews.v1.<source>.<encodedId>`, validated name/rating/text.
  Read statuses are success/empty/invalid-data/unavailable; append also reports full.
  Malformed JSON and invalid envelopes report invalid-data, not unavailable. Full (200),
  invalid-data and unavailable storage give distinct feedback and retain all draft fields;
  invalid saved data is never overwritten. Only persisted reviews enter the local list.
  Never mutate Product ratings/counts. `product-review-navigation.js` registers connected
  callbacks scoped by document/source/product ID; Information opens the same-section
  matching Tabs instance in DOM order, then the first matching instance in DOM order
  outside that section, with form scroll/focus. Reconnection/redecoration does not switch
  targeting to registration order. Registrations clean up
  on disconnect. Success refreshes matching instances; storage events refresh other pages.
  Related Products extends the same harness with both-source normalized card, source
  navigation, media, currency, lifecycle, retained focus and native-key checks. Focus
  with `?only=related-products&source=local` or `source=dummyjson`. Stage A
  persistence/commands and Gate 4 snapshot/subscription foundations are unchanged.

### Application State

- `getState()` returns the frozen snapshot. `subscribe(listener)` immediately supplies
  the current snapshot and returns an unsubscribe function.
- Readonly `selectedCurrency` starts at configured fallback without import-time browser
  reads. Initialization resolves preference in the existing loading publication after
  assigning its promise. `setCurrency(code)` and `clearCurrencyPreference()` work before
  initialization and return frozen snapshots. No-op selections do not notify. Product
  completion/errors/retries and unrelated actions must preserve newer currency choices.
- `initialize()` owns the shared loading request and transitions through `idle`,
  `loading`, `ready`, and `error`; catch rejection and retry only through this API.
  It resolves the selected service only on first use and calls its `loadProducts()` without
  deferring all work to a microtask. The initialization promise is assigned before loading
  subscribers are notified; concurrent/reentrant calls share it. Ready calls return the
  latest state without loading again. Synchronous resolver/loading errors enter this same flow.
- Products are cached immutable normalized `readonly Product[]`, including source USD,
  omitted null optionals, and absolute media URLs. Preserve identity against that catalogue,
  not the raw local loader array. Conversion is derived through Gate 6; source prices
  remain canonical USD. Never put converted product records in App State.
- ProductServiceError failures retain their structured error snapshot. Unexpected exceptions
  publish generic INVALID_DATA / null-status snapshots without leaking reader details;
  initialize still rejects the original exception. Failed loads clear initialization and
  adapter requests for explicit retry, but retain the selected service. Invalid metadata
  makes zero product requests and retains its resolution failure until a new page lifecycle.
  Never add automatic retries, fallback, or metadata-driven source switching after resolution.
- `applyFilters(criteria)` partially updates `searchQuery`, `selectedCategories`,
  `selectedBrands`, `minPrice`, and `maxPrice`. Bounds are null or nonnegative finite
  numbers with minimum <= maximum; selection arrays contain normalized strings.
- `clearFilters()` preserves the catalogue, sort, and comparison selection.
- `setSort(value)` accepts `price-asc`, `price-desc`, `name-asc`, `name-desc`, or
  `rating-desc`; the initial sort is `price-asc`.
- `setComparisonSelected(id, selected)` validates known IDs and readiness and enforces
  selection rules. `clearComparison()` removes all comparison IDs.
- PDP Gate 3 extends this same snapshot with initially empty readonly `cart` and
  `wishlistIds`, reusing CommerceState/CartEntry. Freeze both collections and every
  cart entry; never introduce independent commerce state or subscriptions.
- `addToCart(productId, quantity)` adds or merges a line; `setCartQuantity(productId,
  quantity)` updates existing lines only. `removeFromCart(productId)` explicitly
  removes a line; quantity zero rejects. `clearCart()` empties only the cart.
  `setWishlistSelected(productId, selected)` adds/removes IDs idempotently;
  `clearWishlist()` empties only the wishlist. All return frozen App State snapshots.
- Product commands validate readiness, exact known unpadded string IDs, boolean
  wishlist flags and positive safe-integer quantities, including safe merged totals.
  Reuse synchronous TypeError/RangeError/Error conventions; rejected commands never
  publish partial mutations. No-ops retain snapshot identity and suppress notifications.
  Clears do not require readiness, matching clearComparison.
- Enforce normalized numeric stock and explicit unavailability for cart additions
  and quantity changes. Undefined stock allows positive safe-integer quantities and
  safe merged totals unless explicitly unavailable: no numeric constraint is available
  to enforce, not confirmed unlimited inventory. Wishlist and removal/clearing need
  no stock. Do not clamp or parse descriptive minimum-order
  specifications as purchase rules. Do not fabricate inventory or change normalization.
- Preserve commerce through unrelated updates. The locked source and ready no-reload
  initialize behavior prevent runtime cross-catalogue carryover. Gate 6 Stage A wires
  one existing persistence-service instance into State, using only the actual locked
  resolver source's version-1 key. No independent store/cache/subscriptions are added.
- Hydrate only after the complete normalized catalogue loads. Structurally invalid,
  unsupported or wrong-source payloads restore neither collection. Reconcile valid
  payloads against exact catalogue IDs; drop unknown and stock-invalid/unavailable
  cart lines without clamping. Preserve valid quantities, unknown-stock cart lines
  and known unavailable wishlist products. Publish readiness and commerce atomically.
  Reads/reconciliation alone do not repair stored data; initialize never rehydrates
  ready State or mixes sources. Failed product loads defer reads until successful retry.
- Clears before hydration record per-collection intent without replacing/notifying an
  unchanged empty snapshot. Later restoration cannot undo clears, including during a
  synchronous storage read or after catalogue failure/retry. Write the cleared result
  once if it suppresses saved entries; preserve the other restored collection.
- Persist changed successful commerce commands before notifying subscribers, so
  reentrant changes cannot be followed by stale outer saves. Do not write for no-op,
  invalid or unrelated commands. Preserve public command return values and validation.
- State's frozen commercePersistence diagnostics expose separate readStatus/writeStatus,
  initially idle. Read retains all existing result categories including empty; write
  retains idle or the existing write result. Storage failures never roll back memory
  or become product status/error. Retry saving only on a subsequent changed commerce
  command; do not rehydrate or retry on no-ops. Older data can reappear after a failed
  save and reload. No automatic repair, migration or cross-tab synchronization exists.
  Persistence payload/service, comparison limit, Listing/PDP, navigation, normalized
  products and source adapters/resolution are unchanged. Stage B Actions consumes these
  existing APIs without changing their implementation or contracts.
- Run focused commerce cases in test/app-state.test.mjs with --test-name-pattern=commerce,
  the existing App State/full native suites, unchanged strict checker and snapshot
  assertions in test/product-contracts.ts, scoped lint, diagnostics and diff hygiene.

### Product Selectors

`selectProducts(snapshot = getState())` accepts a valid state snapshot and returns a
fresh array containing existing immutable product references. Its default and named
exports are the same function. It never loads products, updates state, or touches DOM.

Search is case-insensitive literal substring matching only against the normalized product
title (`name`, including DummyJSON `title` mapped by the adapter): every whitespace-separated
term must match that title. Brand, category, description, and type are not searched. Category
and brand matching is trimmed/case-insensitive exact matching, OR within a group
and AND across groups. Price bounds are inclusive and canonical USD, as are price sorts.
Missing prices are excluded only
when a price bound is active; missing prices/ratings sort last even descending.
Equal values retain catalogue order. Do not reimplement these rules in UI blocks.

### Product Discovery Context

`scripts/utils/product-discovery-context.js` exports two shared functions:

- `createPriceFormatter(currency = '')` accepts an optional currency string and
  returns a document-language `Intl.NumberFormat`. Absent/invalid currency uses
  numeric formatting without a currency symbol. It neither converts amounts nor
  infers currency. Retained for legacy authored defaults, not converted display prices.
- `registerDiscovery(block, options)` registers an element in its nearest `.section`
  (or owner document), using a trimmed, case-sensitive `group` defaulting to `default`.
  Options are `role` (`listing`, `filter`, or passive `comparison`), Listing
  `formatter`, Filter `sidebar`, `onContext(snapshot)`, and `onDisconnect()`.
  It supplies context synchronously and returns an idempotent disposer. Registering
  the same element again disposes its previous registration; an old disposer cannot
  remove a replacement. A single shared observer cleans up disconnected blocks and
  rebinds section moves; it stops after the last registration is disposed.

The context snapshot contains:

- `listingFormatter`: the unique matching Listing's formatter, or `null` when no
  unique Listing exists. It does not require a Filter. This legacy field identifies
  authored defaults; use `pricing` for display, not this formatter.
- `pricing`: the shared `ProductPricingServiceContract` for this section/group.
- `listingWarning`: a warning for duplicate matching Listings, otherwise `''`.
- Existing `formatter`, `listing`, and `filter`: populated only for exactly one
  Listing and one Filter in the section/group, otherwise `null`.
- Existing `sidebar`: true only for that pair when the Filter requests a sidebar.
- Existing `warning`: duplicate Listing/Filter warning when a Filter is present.

Comparison registrations do not affect pair uniqueness or enter the sidebar
container. Multiple Comparison instances are supported. Duplicate Listings cause
no authored default and a warning, not an arbitrary association; Comparison
removal remains available. Currency publication supports either decoration order,
Listing removal/replacement, and section moves. Groups control presentation and
currency association, never independent catalogues or independent selection stores.

## Module-Specific Behavior

`scripts/selectors/related-product-selectors.js` exports named/default
`selectRelatedProducts(product, catalogue, limit = 3)`. It is pure and returns a fresh
array of original product references, matching nonblank trimmed/case-insensitive exact
categories and excluding the current exact ID. Preserve catalogue ordering; never
use brand, price, availability or Listing filters as matching constraints. Fewer
matches stay fewer; missing current categories return empty. Product/catalogue inputs
must have valid opaque string IDs and dense array entries. Invalid structures and
nonnumeric limits throw TypeError; invalid numeric limits throw RangeError. Limits
are nonnegative safe integers, with zero returning empty; the block always uses three.
Cover matching, exact IDs, missing fields, ordering, reference identity, immutability
and validation in `test/related-product-selectors.test.mjs`. No State, model, adapter,
route or persistence contracts change.

- **Product Listing:** Render available catalogue fields, missing/broken-image and
  missing-price fallbacks, loading/error/retry, empty catalogue, and no-match states.
  Use the shared sort/selector APIs. Grid/list display remains instance-local.
  Preserve authored headings/introduction. An optional two-cell `Currency` row
  supplies a supported group default only when visitor/page defaults do not win.
  Absent/invalid values use USD. Consume `pricing.formatPrice`; never convert locally.
  See the root README for current authoring details and duplicate-row behavior.
- **Advanced Search and Filter:** Update supported filter fields through `applyFilters()`
  and `clearFilters()`; listing subscribers derive results from the same catalogue.
  Rating/availability filters are future extensions only if requested, not existing
  state fields to assume or silently add.
- **Product Comparison:** Share `comparisonIds` and read `comparisonLimit` (currently
  three) from state. Resolve IDs against the full shared catalogue in selection order,
  not the filtered/sorted Listing selector. Remove via `setComparisonSelected(id, false)`;
  selection limits remain enforced by App State. Subscribe to shared state, initialize
  only from `idle`, and leave error retries to the Listing. Register as passive
  `comparison` and consume the same `pricing` snapshot as the matching Listing. Derive specification
  rows from selected products' exact keys rather than a fixed schema; omit entirely
  empty rows and use consistent missing-value fallbacks. Do not copy product records.
  Changing the limit requires an approved state/API change, not a local override.
- **AI Product Recommendation:** Accept preferences, use relevant real catalogue
  information, and explain recommendations. Inspect backend/API availability first;
  use a secure server-side integration for secrets. Validate input and returned IDs,
  match recommendations against actual products, and ignore invented specifications.
  Handle unavailable service, failed requests, malformed/empty responses, and unknown
  IDs gracefully. Use the same comparison mechanism for recommended products.

Cross-block flows are state-driven: filters update listing results; selection/removal
updates every comparison consumer; recommendations resolve to the same catalogue IDs.
Do not reach into another block's DOM or hardcode data into display components.

## Application Regression Coverage

Use the generic skill's validation workflow plus the affected domain checks:

- Service validation, immutable data, cached/concurrent requests, exact lookup, and retries.
- State subscriptions, initialization, filter/sort changes, no-op/invalid mutations,
  and duplicate/maximum/unknown comparison IDs.
- Selector search isolation, AND/OR rules, inclusive bounds, missing numeric values,
  stable ties, snapshot immutability, export identity, and no extra fetches.
- UI integration across multiple consumers: shared sorting/filtering/selection,
  retained comparison IDs, authored default precedence, atomic conversion/fallback,
  canonical USD filtering/sorting, and failure recovery.
- Recommendation ID validation and API failure handling when that module is touched.

Current native tests live in `test/product-foundation.test.mjs`, `test/app-state.test.mjs`,
and `test/product-selectors.test.mjs`. The VM-based suites require
`node --experimental-vm-modules --test` with those explicit paths. The listing's
`test/product-listing.html` and `test/product-listing.browser.js` run in a browser
over local HTTP, not Node. Inspect the current README for commands and fixtures;
do not hardcode passing test counts or assume a missing module is already testable.

State/selector integration tests use real resolver/adapters with isolated metadata-reader
modules; the real reader accesses the DOM only when called. Preserve all native
adapter, normalizer, loader, and Gate 1 suites. Test one resolver/service/request, synchronous
errors, source locking, normalized identity, and explicit same-source retries without fallback.
Run Listing, Filter, and Comparison browser runners with both `?source=local` and
`?source=dummyjson`. Each iframe sets metadata before state imports and uses realistic API
numeric IDs, title/stock/specification fields, complete envelopes, and deterministic HTTP
media. Track endpoint URLs even in failure tests. Run Hero and AI Recommendation unchanged.

The Filter and Comparison browser runners are `test/advanced-search-filter.html`
and `test/product-comparison.html`, with matching `.browser.js` files. Comparison
reuses the Listing iframe fixture. After context changes, run all three browser
suites, including currency fallback/ambiguity, passive consumers, selection
synchronization, responsive/focus behavior, and lifecycle regressions.

## Keeping Architecture Documentation Up to Date

Treat this skill as the living reference for the Product Discovery application's shared architecture and reusable APIs.

Whenever shared state, services, selectors, or other reusable application logic is introduced, modified, or removed:

- Update this skill to reflect the current implementation and available APIs.
- Document new public methods, including their purpose, parameters, return values, side effects, and relevant usage constraints.
- Update existing documentation when method contracts or behaviour change.
- Remove references to obsolete methods or functionality.
- Verify that documentation matches the actual source code and tests.

Do not document block-specific internal implementation details here unless they establish an important integration contract.

Keep documentation changes within the scope of the implementation. Do not modify the skill merely because a block introduces private, block-local functionality.
