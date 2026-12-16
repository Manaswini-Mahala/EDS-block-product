# Shipping Method (Block 12.3)

Independent EDS presentation and selection over existing checkout preferences,
shipping configuration, pricing and Order selectors. No dependencies or framework.
Order Context's route gate and production workflow/navigation remain unchanged.

## Authoring

Use `/docs/library/blocks/shipping-method` and `/checkout` with:

| Shipping Method | |
| --- | --- |
| Heading | Shipping Method |
| Description | Choose a delivery option that works for you. |
| Schema version | 1 |
| Methods | A real hyperlink to `/data/forms/shipping-presentation.json` |

Require exactly these unique two-cell rows, a nonblank heading, version 1 and exactly
one Methods anchor. `Fields` is not an alias. Description nodes are preserved. Require
one explicit supported `product-source` custom metadata pair matching the locked State
resolver. Missing/duplicate/unsafe metadata or invalid authoring fails explicitly before
catalogue initialization. Never derive source from URL overrides or customer geography.

The public DA sheet has exactly `id`, `label`, `description`, `icon`:

| id | label | description | icon |
| --- | --- | --- | --- |
| standard | Standard Delivery | 3-5 business days | truck |
| express | Express Delivery | 1-2 business days | zap |
| same-day | Same-Day Delivery | Same-day delivery | clock |

The actual sheet uses en dashes for the first two descriptions, preserved as text by
the captured test fixture. This table is documentation, not another runtime definition.
Authoring controls presentation only. Estimates are authored demonstration descriptions,
not calculated dates, eligibility, availability commitments or verified guarantees.

## Presentation Validation and Loading

`scripts/config/shipping-presentation.js` exports:

- `validateShippingPresentation(input)` returning readonly detached frozen entries.
- `createShippingPresentationLoader({fetchImpl?,baseUrl?,timeoutMs?})` returning a loader.
- Default document-lifetime `loadShippingPresentation(reference)`.

Require a complete native single-sheet envelope: `:type: sheet`, numeric safe integer
total/limit, offset zero, total equal to data length, limit covering total, only supported
envelope keys. Infer columns from records only if `columns` is absent; explicit malformed,
duplicate, extra or missing columns reject. Every row must contain exactly the four
approved columns. Every centrally configured method must occur exactly once. Unknown,
missing and duplicate IDs, blank/nonstring labels/descriptions and unsupported icons
reject the whole configuration. Label limit is 200 UTF-16 units, description 1000.
Prices, eligibility, order, arbitrary URLs/SVG/HTML behavior or business rules cannot
be added as columns. Text is assigned with textContent, never parsed as authored HTML.

Output follows business configuration order, not DA row order. Validated success is
immutable and cached by resolved URL; failures evict for explicit retry. Successful
configuration refresh requires a new document. No invented fallback labels/methods.
The captured DA JSON under test/fixtures is test-only, never a production fallback.

The narrow shared utility `scripts/utils/configuration-loader.js` exports URL resolution,
parameterized `sheetRows` and `createConfigurationReader`, whose returned function takes
reference and base. It owns only same-origin HTTP(S) JSON request safety, redirect
rejection, credentials same-origin, 10-second timeout through body reading, 256 KiB
UTF-8 response limit and raw in-flight URL coalescing. A timeout races stalled fetch/body
implementations, aborts and cannot poison a later retry. Settled raw requests are evicted;
domain loaders separately cache validated results. Form-field/option normalization,
provider-aware schema cache keys and all existing form-loader APIs remain unchanged.
The form module re-exports the shared URL resolver for existing consumers.

## Business and State Contracts

Only `scripts/config/checkout.js` defines supported methods and canonical USD charges:
Standard 0/default, Express 999, Same-Day 1499 minor units. All methods remain available
under the unrestricted demonstration policy. No Address-dependent eligibility, cutoff,
holiday, delivery-date or real shipping API exists. The new block stores no prices.

`setShippingMethod(id)` validates the exact string/configured ID before side effects,
then requires ready catalogue State, an explicit locked source and initialized checkout
preferences. Unsupported/type-invalid/unready calls throw synchronously without partial
mutation. A no-op returns the identical snapshot without storage writes or publication.
A changed selection saves through existing checkout preference persistence before one
normal immutable State transition, preserving reentrant subscriber behavior.

The only selection is `checkout.shippingMethodId`. Contact and Address remain separate
memory-only `checkoutDetails` records. Shipping updates preserve them and coupon state,
Cart, Wishlist, Saved for Later, products and unchanged sibling references. Multiple
Shipping instances read the same State, with independent native names and focus.

The block waits for configuration, resolves existing source, subscribes to shared pricing
and State, and calls the existing coalesced `initialize()` once when needed. Ready State
is not reloaded. Before rendering enabled/checked options, its State subscription calls
idempotent `initializeCheckoutPreferences()`. Thus valid restored shipping wins and a
temporary Standard selection is never exposed while restoration is unavailable.

## Coupon Intent and Persistence

Keep exact localStorage keys `product-discovery.checkout-preferences.v1.local` and
`.dummyjson` with only `{version:1,source,shippingMethodId,couponCode}`. No version/payload,
commerce v2 or persistence-service implementation change was needed.

State-private savedCouponCode tracks restored/accepted persistence intent independently
from an attempted code or applied discount. Shipping changes during restored validation
preserve the saved code, but an unvalidated code never contributes a discount. Accepted
validation updates intent. Invalid/error replacement attempts preserve the previous
valid application and saved code. Explicit removal clears intent; authoritative
revalidation still controls invalidation. Existing couponRevision guards prevent late
removed or superseded results from restoring a coupon. Shipping changes do not alter
the cart fingerprint or initiate an unnecessary coupon request.

Reads do not write. Unreadable/invalid saved preferences remain protected until explicit
replacement. Write failures retain session selections, display a warning and permit
existing retry. No-op selection never retries a write. Existing unsaved/blocked guards
prevent resume rehydration from undoing session choices. Pricing lifecycle handles
expiry/visible return/BFCache independently; Shipping adds no catalogue polling or
commerce refresh/resume lifecycle. Source isolation is unchanged.

Contact and Address values never enter preferences, commerce persistence, URLs, network
submissions or analytics. This block adds no customer draft storage, backend or logging.

## Currency and Order Summary

Use the existing document `getDiscoveryPricing(document)` coordinator, which loads the
homepage-authored currency and authoritative quote. Convert configured USD Money with
Currency Service convertMoney and formatMoney using document locale. Do not consult
selectedCurrency as an alternative authority or independently fetch rates/format values.
The coordinator rejects an unavailable target quote instead of accepting USD fallback.

Standard says Free without a quote because canonical charge is zero. Paid options say
Loading price or Price unavailable rather than a misleading zero/USD charge. Configuration,
catalogue, pricing and persistence have distinct statuses/retries. A pricing failure
retains enabled method selection once preferences are ready. Retry uses pricing.refresh(),
not an independent exchange-rate request or catalogue refresh.

Existing Order selectors alone calculate subtotal, validated coupon discount, mock 18%
tax on discounted merchandise excluding shipping, shipping and payable total. Canonical
Money uses safe USD minor units/BigInt/half-up rounding. Display subtotal sums existing
converted cart lines; discount, tax and shipping convert individually with one quote;
display total reconciles those components. The Shipping block never calculates totals.
Unavailable display pricing leaves existing Summary calculation validity false.

## Accessibility, Layout and Lifecycle

Match Contact/Address surface, border/radius, typography, spacing and padding tokens.
All three option labels remain vertically stacked. Each wraps a native radio, fixed
local decorative EDS icon, plain-text authored label/description and charge. Fieldset and
visually hidden legend provide the group name; input labels include method and charge,
with associated descriptions. Unique IDs/group names isolate instances. Native checked
state plus a selected border, shared focus ring and 44px minimum label targets support
keyboard/pointer use without custom role=radio behavior. Controls are retained through
pricing, persistence and selection updates. Loading preference radios are disabled/unchecked.

Block container queries move charges below text under 600px and to a bounded trailing
column at wider widths; padding increases consistently with Contact/Address. min-width:0
and overflow-wrap protect long labels, descriptions and formatted prices. Options never
become horizontal. No viewport resize listener, fixed child count or CSS order rewrite.

WeakMap repeat decoration, AbortController listeners, State/pricing unsubscribe, removal
observer, nonpersisted pagehide cleanup and async generations follow existing conventions.
Late configuration cannot mount or initialize a removed block. One instance's removal
cannot cancel another's shared request/pricing. Reconnection is explicit decoration.
Failures do not reset authoritative selection. Icons use only the validated fixed local
truck/zap/clock mappings and existing EDS decoration, not an external dependency.

## Preview and Commands

Preview path: `/test/shipping-method.html?source=local` or `source=dummyjson`.
The default shared static preview server is sufficient. Independent Windows CMD:

```bat
cd /d "C:\Users\mahala\EDS-block\EDS-block-product"
"C:\Program Files\nodejs\node.exe" test\order-summary-preview.mjs 4183
```

Open `http://localhost:4183/test/shipping-method.html?source=local`. Keep CMD running;
Ctrl+C stops it. Use a different free port if needed. No installation/build is required.
The preview loads the selected real catalogue unless a browser test intercepts it.

Controls demonstrate available container width, homepage currency, unavailable pricing,
saved shipping reload and multiple instances. Currency/error controls intercept only
preview homepage responses, never production logic. The Cart integration control changes
only the test document URL to the existing source-matched Cart route, optionally adds one
real available product if Cart is empty, and mounts unchanged Order Summary. This is not
compact Summary or Checkout route enablement. Reload returns to the standalone preview;
test interactions can write ordinary source-scoped commerce/preferences in that localhost
origin. Use a separate port/profile to isolate manual preview data if needed.

```text
node --experimental-vm-modules --test test/*.test.mjs
node node_modules/typescript/bin/tsc -p tsconfig.forms.json
node node_modules/typescript/bin/tsc -p tsconfig.product-discovery.json
node test/shipping-method-journey.mjs <existing-playwright-module-directory>
```

The saved journey uses installed Playwright/Edge without adding a dependency. It covers
both sources, all currencies/methods against actual Summary/Order selectors, native
keyboard/groups/focus, immutable nodes, request reuse, restore/write failure/corruption,
configuration and catalogue retry, quote expiry/rate failure, old Fields rejection,
detached/repeated decoration and delayed responses. Viewports: 320/390/600/768/900/1024/
1280/1600px. Constrained blocks: 400/500/600/700px. Test long text/prices, selected and
unavailable states and inspect temporary screenshots. Full native/strict checks, scoped
ESLint/Stylelint, tracked/untracked whitespace and Forms/Contact/Address/Cart/Order browser
regressions are recorded below. Strict coverage includes the pure new loader/presentation
and model contracts, not newly the entire legacy State or EDS decorator.

## Verified Results

- Full native suite: 862 passed, zero failed, skipped or cancelled.
- Both existing strict TypeScript projects passed: Forms and Product Discovery.
- Scoped ESLint passed for all 12 touched JavaScript/test modules; Shipping Stylelint
	and editor diagnostics passed. Tracked/untracked whitespace checks cover all 24 files.

| Saved Edge journey | Assertions | Additional checks |
| --- | ---: | --- |
| Shipping Method | 242 | 76 layout states across both sources |
| Generic Forms | 44 | 11 checks at each of 3 viewports; 10 reloads |
| Contact Information | 161 | 41 layout states |
| Delivery Address | 252 | 74 layout states |
| Shopping Cart | 81 | Existing Cart workflows |
| Order Summary | 203 | Existing coupon, totals and persistence workflows |

Every saved journey completed successfully without reported browser errors. Shipping
reported zero network submissions. Screenshots remain outside the repository in the
system temporary directory. Mobile, desktop, long-content, constrained-container and
loading captures were inspected; cards remain stacked without text/charge overlap,
icons render, and loading shows no premature checked selection.

The standalone preview is served at
`http://localhost:4183/test/shipping-method.html?source=local` using the command above.
It is a local verification surface, not a deployed Checkout integration.

## Focused Live Delivery Verification (2026-12-09)

Fresh read-only GETs used unique cache-bypass query parameters, cache:no-store and
Cache-Control/Pragma no-cache against
`https://main--eds-block-product--manaswini-mahala.aem.page`. The actual Shipping sheet,
library plain HTML, Checkout plain/full HTML and homepage plain HTML returned HTTP 200.
A separate fresh check of library full/plain HTML also returned HTTP 200.

### Positive Checkout Integration

- Both root Checkout representations deliver Shipping `Methods` with the actual
	`/data/forms/shipping-presentation.json` hyperlink. Contact and Delivery Address
	retain their respective `Fields` hyperlinks in both representations.
- An isolated Edge context mounted the actual delivered Shipping element and source
	metadata using the current local implementation. A read-only same-origin proxy
	forwarded freshly fetched live sheet/homepage responses unchanged, preserving the
	real relative hyperlink and loader URL checks. No replacement fixture, authored-row
	rewrite, catalogue mock or exchange-rate mock was used.
- All three methods rendered in central business order with their exact live labels,
	descriptions and loaded decorative truck/zap/clock icons. Standard started selected.
- Express, Standard and Same-Day selections updated existing shared State and the
	exact source-scoped v1 preference payload. Contact/Address branches were unchanged.
- The live homepage selected INR. Paid charges matched the shared Currency Service
	and authoritative quote: INR 924.47 and INR 1,387.17 during this run, with rupee-symbol
	UI formatting; Standard displayed Free. These are observed exchange-rate values,
	not new canonical prices or a fixed-rate guarantee.
- Reloading and mounting the full Checkout representation restored Same-Day from the
	existing preference without rewriting storage, with matching shared formatting.
- Only `product-discovery.checkout-preferences.v1.dummyjson` was stored, containing
	version/source/shippingMethodId/couponCode. No customer fields, session storage,
	IndexedDB database or cookies were persisted. Contact/Address remained memory-only.
- The focused probe passed 52 checks, including the remaining library rejection
	check below. No browser exceptions, console errors, failed HTTP requests, unexpected
	requests or non-GET submissions occurred. Expected requests were local code/styles/
	icons, live sheet/homepage reads, actual DummyJSON catalogue/enrichment and the shared
	Frankfurter rate request. Desktop 1280px and mobile 390px captures were inspected;
	cards remain stacked, charges fit and targets retain their minimum size.

### Remaining Library Delivery Blocker

Despite the authoring correction reported, fresh full and plain delivery of
`/docs/library/blocks/shipping-method` still contains Shipping `Fields`, not `Methods`.
The hyperlink itself is correct. The independent recheck reported Last-Modified
`Tue, 08 Dec 2026 16:38:22 GMT`. Its unmodified delivered block correctly rejects before
catalogue initialization, leaving State idle. It was not rewritten to manufacture a
positive library result.

Positive live Checkout integration is verified. Full two-document sign-off remains
blocked until the corrected library `Methods` row appears in delivery and is rechecked.
Confirm the corrected library document has been previewed to the same delivery origin;
leave Contact/Address `Fields` unchanged. No implementation defect was found and no
runtime code was changed. Only this README was updated in the repository. No full
regression rerun, DA write, deployment, Checkout navigation activation or Block 12.4 work
was performed. Verification drivers, responses and captures remain outside the repository
in the system temporary directory.

## Exact Block 12.3 Manifest

Created (13):

```text
blocks/shipping-method/shipping-method.js
blocks/shipping-method/shipping-method.css
blocks/shipping-method/README.md
scripts/utils/configuration-loader.js
scripts/config/shipping-presentation.js
icons/truck.svg
icons/zap.svg
icons/clock.svg
test/shipping-method.test.mjs
test/shipping-method.html
test/shipping-method-preview.js
test/shipping-method-journey.mjs
test/fixtures/shipping-da-presentation.json
```

Modified (11):

```text
scripts/forms/loader.js
scripts/forms/README.md
scripts/state/app-state.js
scripts/models/order.d.ts
test/forms.test.mjs
test/app-state.test.mjs
test/checkout-persistence-service.test.mjs
test/order-selectors.test.mjs
test/product-contracts.ts
tsconfig.product-discovery.json
.github/skills/product-discovery-development/SKILL.md
```

No production shipping JSON, business config, Order Context, Order selector implementation,
currency/pricing/persistence service, Summary, Contact or Address block was changed.
No Billing, combined validation, full Checkout composition/navigation, compact Summary,
shared customer draft persistence, Payment/Confirmation, real shipping/date calculation,
backend submission, DA write or deployment is implemented. Stop at Block 12.3.