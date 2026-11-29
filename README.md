# Your Project's Title...
Your project's description...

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

## Product Discovery foundation (Phase 1)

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
Recommendation. Comparison must render mobile articles below 900px and restore its table
at 900px and above, preserving focus and avoiding page overflow. Keep responsive assertions;
use a standalone browser when a hidden integrated-browser page suspends iframe animation
frames/media-query events. Fixtures mock both product and Frankfurter responses, not
conversion or pricing behavior. Live provider availability, published media, and EDS
CSP/CORS still require deployment verification.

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

## Product Source Selection (Phase 3 Gates 1 and 2)

App State owns one module-scoped resolver per page lifecycle. It resolves source metadata
only at the first argument-free `initialize()` call. Missing `product-source` metadata
selects local. To opt into DummyJSON, publish this EDS page metadata before initialization:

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
Phase 1 configuration and declarations remain unchanged.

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
| Products per page | 3 |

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

`Products per page` accepts a positive safe integer and defaults to **3**.
Setting names are case-insensitive; values are trimmed. Zero, negative, fractional,
empty, nonnumeric, and unsafe integer values use 3. The last matching two-cell row
wins, including an invalid value reverting to the default. Configuration rows are
consumed; unknown or malformed rows remain authored content.

For example, the EDS-rendered block structure can be:

```html
<div class="product-listing">
	<div><div><h2>Featured products</h2><p>Our current selection.</p></div></div>
	<div><div>Currency</div><div>USD</div></div>
	<div><div>Products per page</div><div>3</div></div>
</div>
```

Products come exclusively from the shared catalogue through application state.
The sort control updates shared sorting; external search/filter changes update the
listing automatically. Grid/list mode, page number, and page size are local to each
instance; authored currency is a group default overridden by visitor/page preferences.
Comparison checkboxes share the store's three-product limit, retain selected
products when filtered out, and always allow deselection. There is no separate
catalogue fetch, filtering implementation, or comparison store in the block.

Each page displays a single horizontal row of cards, never a second card row.
On narrow screens or with larger configured page sizes, the labeled product list
scrolls locally instead of shrinking cards into unreadable columns or overflowing
the page. It is keyboard-focusable for native horizontal scrolling. Grid mode
uses vertical cards; List mode uses wider cards with side-by-side media where
space permits, still in one row. Neither mode changes the current page.

Previous, Next, and numbered buttons update only the visible selector slice, with
no API calls, URL changes, or reloads. The toolbar and polite result status report
the current range and filtered total, for example `1-3 of 8 products`. Filter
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
comparison persistence/limits, bounded page controls, and non-wrapping rows at
320/768/1280px. Legacy integration fixtures explicitly request a larger page size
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
values use their defaults. Search always remains available.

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
that also contain other authored elements are not moved. At 900px and above the
filter is beside the listing; below 900px the pair stacks and the filter options
use a native collapsible disclosure. Search, active filters, and Clear All remain
outside that disclosure. Collapsing it preserves selections. Author-hiding a
group instead clears its shared criteria, disables it, and removes its active
filters; later external changes to those hidden criteria are also cleared.

Search applies through shared state after 300ms without further input, including
when the input is cleared. New typing cancels the previous timer; only the latest
draft is applied. Category, brand, and valid price changes remain immediate,
without Apply, and preserve a pending search draft. Sorting and comparison
changes also leave that draft intact. Applied search changes reset Listing
pagination to page 1 through its existing subscription, not while typing.
Clear All and search-chip removal clear immediately and cancel pending search;
external search changes, disabled contexts, removal, and fresh decoration also
cancel pending timers. No extra requests, search implementation, or styles are added.
Search matches every whitespace-separated word only in the product title (normalized
as `name`), ignoring case. Brand, category, description, and type are not text-search fields.
Category/brand options come from the full shared catalogue, trimmed and
deduplicated ignoring case, and do not shrink with results. Selections use OR
within a group and AND across groups. Inclusive nonnegative price bounds allow
zero; invalid bounds show an inline error and leave the last valid state intact.
Each active criterion is individually removable. Clear All resets search and
filters but preserves sorting and comparison selections. The listing retains
ownership of sorting, result rendering, no-match messages, and catalogue retry.

Only the listing authors `Currency`, as the Gate 6 group default. Price filtering
always uses canonical USD, regardless of display currency. Inputs, legends, and
threshold chips explicitly label USD and use shared USD formatting when available.
Removing either block releases its subscriptions; redecorate it after reinsertion.
One shared mutation observer handles removal and section moves because EDS has no
teardown callback; it stops after the last discovery registration is disposed.
No additional observer, catalogue request, dependency, or state store is introduced.

### Filter validation

Serve the repository over local HTTP and open `/test/advanced-search-filter.html`.
The dependency-free suite loads the real blocks, state, service, and selectors in
isolated iframes, mocking only the catalogue response. Completion is reported in
the page title and `window.testResults`. Open
`/test/advanced-search-filter.html?preview` for the actual catalogue and sidebar
layout, without network mocks. The existing sample product image is not bundled;
the listing's image fallback is expected until that asset is published.

Run the native suite above and both browser suites after shared-context changes.
Targeted lint commands from the repository root:

```sh
npx --no-install eslint blocks/advanced-search-filter/advanced-search-filter.js blocks/product-listing/product-listing.js scripts/utils/product-discovery-context.js test/advanced-search-filter.browser.js test/product-listing.browser.js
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

Desktop (900px and above) displays a semantic attribute-row/product-column table.
Below 900px, products stack vertically with labeled attribute lists; only one
presentation is rendered at a time. Comparison remains outside the two-wrapper
Filter/Listing sidebar, so its layout does not affect unrelated section content.
Removal preserves useful keyboard focus, including the empty-state message after
the last removal. Other blocks' updates do not steal focus.

Product identity includes image, name, and brand. Common rows are price, rating,
availability, and description. Specification rows come from the union of the
selected products' exact keys, in first-seen order; no names or units are inferred.
Blank keys and entirely empty rows are omitted. Missing values use `Not available`;
zero prices/ratings and explicit out-of-stock values remain visible. Missing or
broken images use `Image unavailable`, and relative image URLs resolve against
the catalogue location. Product text and specification keys/values render as text,
not injected HTML.

### Shared discovery context

`scripts/utils/product-discovery-context.js` exports:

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
npx --no-install eslint blocks/product-comparison/product-comparison.js scripts/utils/product-discovery-context.js test/product-comparison.browser.js test/product-listing.browser.js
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

Shared `--product-*` variables in `styles/styles.css` expose these conventions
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
