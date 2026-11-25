---
name: product-discovery-development
description: "Develop or integrate this repository's Product Discovery Application: its product catalogue, Product Listing, Advanced Search and Filter, Product Comparison, AI Product Recommendation, shared services, immutable application state, and product selectors. Use only for product-domain work; supplement the generic eds-block-development skill for block changes."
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
- `scripts/state/app-state.js`: immutable application state and mutation APIs.
- `scripts/selectors/product-selectors.js`: derived filtered/sorted products.
- `data/products.json`: current catalogue, not block-authored duplicate records.
- `blocks/product-listing/`: catalogue UI.
- `blocks/advanced-search-filter/`: shared filter controls.
- `blocks/product-comparison/`: shared comparison selection UI.
- `scripts/utils/product-discovery-context.js`: section/group association, currency
  publication, paired Filter/Listing layout, and discovery lifecycle cleanup.

Do not introduce parallel catalogues, ad hoc search/comparison stores, or suggested
service files without a real requirement. Preserve production data and existing
shared APIs unless an approved change requires them; assess all affected consumers.

## Phase 1 Foundation

- `scripts/config/product-discovery.js` exports a frozen default configuration for
  the future DummyJSON endpoint, source USD, Listing default 3, and debounce 300ms.
  It is not connected to the existing service or blocks; local JSON loading and
  all existing behavior remain unchanged. Labels location and request/rate policies
  are not established and must not be inferred from these defaults.
- `scripts/models/product.d.ts` separates current `CatalogueProduct` records
  (nullable optional fields, no currency) from future normalized `Product` records
  (required source currency, invalid optional fields omitted), and declares the
  allowlisted API product and response envelope.
- `scripts/models/currency.d.ts`, `product-discovery.d.ts`, and `services.d.ts`
  describe future pricing/currency values, application state/configuration, and
  service contracts. `ProductDiscoveryState.products` uses normalized `Product`
  records to keep application consumers independent of data providers. The live
  store is not annotated with this intended contract and still receives the local
  service's `CatalogueProduct` records; no normalization is implemented yet.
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

### Application State

- `getState()` returns the frozen snapshot. `subscribe(listener)` immediately supplies
  the current snapshot and returns an unsubscribe function.
- `initialize()` owns the shared loading request and transitions through `idle`,
  `loading`, `ready`, and `error`; catch rejection and retry only through this API.
- `applyFilters(criteria)` partially updates `searchQuery`, `selectedCategories`,
  `selectedBrands`, `minPrice`, and `maxPrice`. Bounds are null or nonnegative finite
  numbers with minimum <= maximum; selection arrays contain normalized strings.
- `clearFilters()` preserves the catalogue, sort, and comparison selection.
- `setSort(value)` accepts `price-asc`, `price-desc`, `name-asc`, `name-desc`, or
  `rating-desc`; the initial sort is `price-asc`.
- `setComparisonSelected(id, selected)` validates known IDs and readiness and enforces
  selection rules. `clearComparison()` removes all comparison IDs.

### Product Selectors

`selectProducts(snapshot = getState())` accepts a valid state snapshot and returns a
fresh array containing existing immutable product references. Its default and named
exports are the same function. It never loads products, updates state, or touches DOM.

Search is case-insensitive literal substring matching across name, brand, category,
and description: every whitespace-separated term must match some field. Category
and brand matching is trimmed/case-insensitive exact matching, OR within a group
and AND across groups. Price bounds are inclusive. Missing prices are excluded only
when a price bound is active; missing prices/ratings sort last even descending.
Equal values retain catalogue order. Do not reimplement these rules in UI blocks.

### Product Discovery Context

`scripts/utils/product-discovery-context.js` exports two shared functions:

- `createPriceFormatter(currency = '')` accepts an optional currency string and
  returns a document-language `Intl.NumberFormat`. Absent/invalid currency uses
  numeric formatting without a currency symbol. It neither converts amounts nor
  infers currency. Product Listing's authored configuration is the currency source.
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
  unique Listing exists. It does not require a Filter. The formatter itself is numeric
  when Listing currency is absent/invalid; consumers also use numeric fallback for
  `null`. Never introduce another currency source or guess a currency.
- `listingWarning`: a warning for duplicate matching Listings, otherwise `''`.
- Existing `formatter`, `listing`, and `filter`: populated only for exactly one
  Listing and one Filter in the section/group, otherwise `null`.
- Existing `sidebar`: true only for that pair when the Filter requests a sidebar.
- Existing `warning`: duplicate Listing/Filter warning when a Filter is present.

Comparison registrations do not affect pair uniqueness or enter the sidebar
container. Multiple Comparison instances are supported. Duplicate Listings cause
numeric currency fallback and a warning, not an arbitrary association; Comparison
removal remains available. Currency publication supports either decoration order,
Listing removal/replacement, and section moves. Groups control presentation and
currency association, never independent catalogues or independent selection stores.

## Module-Specific Behavior

- **Product Listing:** Render available catalogue fields, missing/broken-image and
  missing-price fallbacks, loading/error/retry, empty catalogue, and no-match states.
  Use the shared sort/selector APIs. Grid/list display remains instance-local.
  Preserve authored headings/introduction. An optional two-cell `Currency` row
  configures `Intl.NumberFormat`; absent/empty or malformed codes use numeric
  formatting without a currency symbol. Never infer a currency or convert amounts.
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
  `comparison` and inherit `listingFormatter` with numeric fallback. Derive specification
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
  retained comparison IDs, authored currency without conversion, and failure recovery.
- Recommendation ID validation and API failure handling when that module is touched.

Current native tests live in `test/product-foundation.test.mjs`, `test/app-state.test.mjs`,
and `test/product-selectors.test.mjs`. The VM-based suites require
`node --experimental-vm-modules --test` with those explicit paths. The listing's
`test/product-listing.html` and `test/product-listing.browser.js` run in a browser
over local HTTP, not Node. Inspect the current README for commands and fixtures;
do not hardcode passing test counts or assume a missing module is already testable.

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
