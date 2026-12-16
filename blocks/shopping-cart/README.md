# Shopping Cart (Block 10)

## DA.live Setup

Create these documents manually in the existing DA.live content repository:

| Document | custom-meta-key | custom-meta-value |
| --- | --- | --- |
| `/cart` | `product-source` | `dummyjson` |
| `/local/cart` | `product-source` | `local` |

Set these as page metadata fields, with exactly one matching custom key/value pair.
The resulting head must contain:

```html
<meta name="custom-meta-key" content="product-source">
<meta name="custom-meta-value" content="dummyjson">
```

Use `local` instead of `dummyjson` on `/local/cart`. Metadata is authoritative;
query parameters do not switch adapters. Missing, duplicate, invalid or
route-mismatched metadata displays an error without hydrating a fallback source.
Use the existing header/footer shell and place an H1 `Shopping Cart` outside the
block. Add this one-column table with a blank body cell:

| Shopping Cart |
| --- |
| |

Optional configuration uses two columns. Merge the header across both columns:

| Shopping Cart | |
| --- | --- |
| Continue shopping | An authored link to the existing same-source Product Listing page |

The right-hand cell must contain an actual hyperlink, not literal instructional
text. Only HTTP(S) links without embedded credentials are accepted. Use the real
Local listing destination on the Local page; do not assume `/` selects Local.
No other configuration rows are required. Non-configuration authored content is
preserved. Products, quantities, prices, Currency, Source and Saved for Later are
not block-authored. Saved for Later renders internally below Cart. Block 11 now
adds a separate Order Summary table in the same section; see the
[current composition](../order-summary/README.md). Never duplicate that UI inside
Shopping Cart or add placeholders for Blocks 12-14.

The header derives its destination from the locked source: DummyJSON `/cart`,
Local `/local/cart`. Existing PDP links keep their validated product/source routes.
PLP and PDP share the same source-scoped cart across document navigation.

No DA.live documents were created, previewed, deployed or published by this code
change. Authenticated authoring access was unavailable. Content and code require
separate authoring/preview workflows; publishing is not authorized by this task.

## Commerce Contract

The existing immutable App State owns Cart, wishlist and Saved for Later.
Cart stores `{ productId, variantId?, quantity, referenceUnitPriceMinor }`; the reference is
nonnegative safe-integer canonical USD cents or `null`. It is only a change
notification baseline, never a guaranteed price. New additions capture the current
baseline; migrated null references acquire one when a canonical price is available.
Quantity edits preserve it. Acknowledgment checks the expected current price to
reject races. FX changes alone do not trigger price-change notifications.

Default variants retain the product-only identity; non-default variants carry their
explicit option ID. Additions merge only matching configurations. All configurations
share the product stock limit. Each line renders its RAM label, SKU and current price.
Direct input and steppers accept only
positive safe integers. Removal is explicit, never quantity zero. Missing,
unavailable and over-stock cart lines remain visible without clamping; reductions
remain possible even while invalid. Additions/increases enforce current stock and
availability. Unknown stock allows adding, but blocks future checkout eligibility.

Saved for Later stores `{ productId, variantId? }`, is disjoint from Cart by
configuration and independent of product-level wishlist.
Moving to Saved removes the cart line atomically. Restore validates the current
product and adds quantity 1; unsuccessful restoration leaves the saved ID intact.
Missing saved products remain removable. Product objects, images and UI drafts
are never persisted.

Prices use the shared document pricing coordinator, the homepage Listing Currency
configuration and existing Currency Service. Line totals use current integer Money
and safe multiplication. Unpriced, invalid, missing, unavailable, unknown-stock,
insufficient-stock or overflow lines block future checkout eligibility. Price-change
notifications alone do not block eligibility.
An empty or unverified cart also blocks it. No actual checkout is implemented.

## Action Notifications

Successful quantity edits, Remove, Save for Later and Move to Cart reuse the
Product Listing toast utility and stylesheet. Quantity messages use the committed
variant-specific cart quantity and current product name; commerce updates are
synchronous and are not debounced. Removal uses a neutral grey circled cross;
other successful actions retain the green checkmark. Actual failures remain
accessible inline, alongside stock errors, price-change notices and persistence
warnings. Empty status/error elements reserve no space above cart products.

Only one shared toast is visible. Repeated quantity edits to the same cart
identity update its existing node without replaying the entry animation. Each
update clears the old timeout and restarts the shared five-second duration;
hover/focus pause, manual dismissal and disconnect cleanup remain supported.
Polite atomic announcements use `aria-busy` while synchronous updates settle,
coalescing a burst through the existing stylesheet-ready microtask without an
announcement timer, queue or delayed commerce updates.

Desktop notifications sit below the Header; mobile/tablet notifications retain
the shared bottom placement and safe-area spacing. No Cart-specific toast UI or
authoring configuration is introduced.

Focused browser checks use
`/test/product-listing.html?only=cart-toast&source=local` and `source=dummyjson`.
Native replacement/pause/cleanup tests are in `test/toast-notification.test.mjs`.

## Storage And Recovery

The exact v3 payload is:

```json
{
  "version": 3,
  "source": "local",
  "cart": [{ "productId": "example", "quantity": 1, "referenceUnitPriceMinor": 1000 }],
  "wishlistIds": [],
  "savedForLater": []
}
```

Keys are `product-discovery.commerce.v3.local` and
`product-discovery.commerce.v3.dummyjson`. Validation rejects unsupported fields,
wrong versions/sources, malformed IDs, duplicate IDs, unsafe values and overlap
between Cart and Saved. Wishlist membership is independent.

Only an absent v3 key permits reading v2, then v1 when v2 is also absent.
Migration retains quantities, reference prices and saved products; v1 references
start as null. State writes v3 after catalogue hydration, leaving all legacy keys
untouched. Invalid or unreadable newer data never falls back. Reads never write.

Checkout and payment submit product IDs, optional non-default variant IDs and quantities,
never client prices or variant definitions. The backend resolves trusted catalogue
variants, checks aggregate stock and recalculates totals before payment. Completed
orders retain the chosen RAM label, SKU and Money independently of later catalogue
changes. Once-only cart removal subtracts only the purchased configuration.

Storage errors leave usable session-only State with a warning. A normal failed
write can be retried. Unreadable/invalid saved data is protected from automatic
overwrites until the user explicitly selects `Replace unreadable saved data`.
That action discards the previous contents in favor of the current session.
Unsaved in-memory changes are not replaced during navigation resume.

## Catalogue Freshness And Local Stock

Catalogue refresh runs on Cart entry, the Refresh/retry action, visible return,
and persisted `pageshow`/BFCache return. Shared lifecycle listeners are ref-counted
and removed when the last consumer disconnects. There is no polling timer or
cross-tab synchronization. Concurrent refreshes coalesce. A successful response
replaces the immutable catalogue; failure retains the last good data and displays
an unverified/error state. Existing quantities and reference prices are preserved.

Local `stock`, when supplied, must be a nonnegative safe integer. `null`, negative,
fractional, unsafe and string values invalidate the record/catalogue. Stock is
independent of authored `availability`; neither field is synthesized from the
other. No stock has been invented in production catalogue records. Existing Local
records without stock therefore show unknown inventory and cannot be considered
checkout-eligible. These are catalogue observations, not inventory reservations.

## Validation And Preview

No dependencies were installed. From the repository, using the existing Node tools:

```sh
node --experimental-vm-modules --test test/*.test.mjs
node node_modules/typescript/bin/tsc -p tsconfig.product-discovery.json
node node_modules/eslint/bin/eslint.js .
node node_modules/stylelint/bin/stylelint.mjs blocks/shopping-cart/shopping-cart.css blocks/product-listing/product-listing.css
git diff --check
node test/shopping-cart-journey.mjs <path-to-existing-playwright>
node test/header-journey.mjs <path-to-existing-playwright>
node test/pdp-journey.mjs <path-to-existing-playwright>
```

The Cart journey uses real EDS decorators, State, pricing and browser storage,
mocking only network boundaries. It covers both sources, PLP/PDP merging,
quantity edits, Saved restoration, wishlist independence, reload, stock reduction,
canonical price acknowledgment, stale refresh/retry, unknown stock, BFCache,
corruption protection, migration and source isolation. Screenshots cover widths
320, 360, 600, 768, 900, 1280 and 1440. Header and PDP journeys retain existing
navigation, accessibility, lifecycle and responsive regression coverage.

The local fixture is `/test/shopping-cart.html`; it is not a substitute for the
two DA.live documents. Live content/media, backend inventory accuracy, FX-provider
availability and published CSP/CORS require separate environment verification.