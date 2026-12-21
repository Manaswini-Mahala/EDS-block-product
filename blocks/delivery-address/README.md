# Delivery Address (Block 12.2)

## Gate 9D saved addresses

On Checkout delivery mode only, the block adds a saved-address selector, Enter
Manually action and independent saved-address retry. Existing authoring rows and the
six-field sheet are unchanged. Billing mode does not load or select saved addresses.

Automatic default population occurs at most once per activation and never overwrites
an existing delivery draft or manual intent, even when fields have been cleared.
Explicit selection confirms replacement of current fields. Geography is resolved
before an atomic delivery commit; account loading failure leaves authenticated manual
entry available. Selection/editing does not write the address book or update profile,
contact, billing or historical orders. Saved address metadata is not persisted.

## Block 13.4 Configuration

The existing block now supports an optional unique `Address type` row: `delivery`
(default when absent) or `billing`. Unknown/duplicate settings reject explicitly.
Keep the Delivery Address table/block name for both modes. Keep the existing Heading,
Description, Schema version 1 and actual Fields hyperlink rows. For Billing use
Heading `Billing Address`, an authored description and the same address Fields sheet.

Billing adds a checked-by-default `Same as delivery address` checkbox. Checked uses
current delivery values for validation without copying them into billing; unchecked
shows the same form bound to independent billing values. Toggling preserves those
values. Invalid inherited delivery is corrected in Checkout; independent errors focus
the first invalid billing field on Pay / Place Order for every method.

App State's existing Address APIs accept an optional final `delivery`/`billing`
argument, defaulting to delivery. `setBillingSameAsDelivery(boolean)` owns the preference.
Both modes retain the same schema, geography, renderer, validation and lifecycle.
Customer drafts use the existing source-scoped sessionStorage infrastructure, now v3
with v1/v2 read compatibility and unchanged fixed expiry; see the Checkout contract.
These current rules supersede historical Billing/persistence exclusions below.

An independently authorable Address block using the existing form foundation and
App State. It does not compose Checkout, implement Billing/Shipping/Payment, enable
Proceed/navigation, submit details or persist customer drafts. No dependencies added.

## Authoring

| Delivery Address | |
| --- | --- |
| Heading | Delivery Address |
| Description | Where should we deliver your order? |
| Schema version | 1 |
| Fields | A real hyperlink to `/data/forms/address-fields.json` |

Use the existing `/docs/library/blocks/delivery-address`, `/checkout` and
`data/forms/address-fields` sheet. Exactly these unique two-cell rows are required.
Unknown/duplicate/malformed rows, unsupported versions, plain-text Fields references,
unsafe or cross-origin URLs reject with an explicit configuration error and retry.
Heading/description are authored; rich description nodes are preserved.

Require exactly one explicit `product-source` custom metadata pair (`local` or
`dummyjson`) matching State's locked source. This resolves the existing source without
catalogue loading, pricing, Order Context activation, or route/navigation changes.

The actual delivered six-row DA sheet was checked read-only during planning on
2026-12-09: HTTP 200, string boolean/numeric cells and no columns metadata. Both the
library and Checkout contained the correct actual Fields hyperlink. Its normalized
fields are addressLine1/text/required/span12, addressLine2/text/optional/span12,
country/select/required/span3, state/select/required/span3, city/select/required/span3,
postalCode/text/required/span3, in orders 10 through 60. Geographic references are
`countries`, `states`, `cities`. No authoring correction or production JSON copy is
needed. Captured/extended definitions under `test/fixtures` are tests only.

## Hybrid Business Profile

DA defines supported fields, labels, placeholders, order, spans, visibility, defaults
and generic validation. The separate pure Address profile enforces at least five
unconditional required fields: addressLine1/text, country/select, state/select,
city/select, postalCode/text. Nonempty mandatory defaults reject. Geographic options
must match the local provider. If present, addressLine2 must be optional text.

Additional supported address-purpose text/email/tel/select/radio/checkbox fields
initialize, render, update and validate without State ID or renderer changes. The
extended fixture adds landmark, a boolean reception preference and conditional notes.
Authored rules still apply. The generic schema contract has no dependency extension.

`prepareAddressSchema(schema)` returns normalized, detached frozen configuration;
`validateAddressDetails(values, preparedSchema)` returns frozen `{valid, errors, values}`.
The profile itself derives applicable runtime options and validates membership, so
disabled controls or values supplied outside normal UI cannot bypass business rules.
`resolveAddressRuntime` is a pure view derivation, not another values store.

Both address lines allow reasonable Unicode, numbers, whitespace and punctuation,
at most 500 UTF-16 units with no Unicode Cc control characters. Required line 1 also
rejects whitespace-only content. Optional empty line 2 is valid. Values are not stripped,
truncated or coerced. IN PIN is six ASCII digits beginning 1-9; US ZIP is five ASCII
digits or `12345-6789`. Leading zeros in ZIP remain strings. A country without a postal
rule fails closed. These are demonstration format checks, not real-address verification
or delivery eligibility. Defaults fill address-line1/2, country, address-level1/2 and
postal-code autocomplete when absent; street-address is also a generic supported token.

## Geography and Dependencies

`scripts/config/address-geography.js` imports existing IN/India/+91 and
US/United States/+1 records from `countries.js`. No duplicate country definitions.
It owns frozen `states: {id,countryId,name}[]` and `cities: {id,stateId,name}[]`:

| Country/state | Cities |
| --- | --- |
| IN / IN-KA Karnataka | IN-KA-BLR Bengaluru; IN-KA-MYS Mysuru |
| IN / IN-MH Maharashtra | IN-MH-MUM Mumbai; IN-MH-PNQ Pune |
| US / US-CA California | US-CA-LAX Los Angeles; US-CA-SFO San Francisco |
| US / US-NY New York | US-NY-NYC New York City; US-NY-BUF Buffalo |

These records are retained only for schema compatibility and explicit saved-ID lookup,
not active dropdown options or verification. IN-KA-MYS maps to the provider's Mysore.
New state/city values use API names. The shared Location Service obtains countries,
states and cities using CountriesNow GET endpoints, caches successful/in-flight lookups,
and permits retry after failures. Supported IN/US codes are configurable; additional
countries need applicable postal and national-phone rules.

The immutable schema retains existing sheet references. Runtime maps use only verified
API options for the current parents, except disabled saved-choice placeholders while
loading. Country/state/city start blank unless restored. State/City enable only after
their corresponding lookup succeeds. Loading/error messages and Retry remain separate
from field validation. Responses are bounded to 2 MiB and 5,000 entries, without silent
truncation. No country is inferred from Contact, currency, locale or location.

Changing country clears state/city; changing state clears city. Changed parents take
precedence over descendants supplied in the same patch. IDs/types are checked first;
effective unsupported nonempty geographic selections reject atomically. No-op parents
retain valid descendants. Postal/address lines and extra fields survive parent changes.
Schema is never reloaded on selection changes. Per-instance generations prevent stale
responses from updating another selection. Draft geography is retained while loading
or after failures, but mandatory values cannot validate before matching API options.
No customer contact information or street address is sent to the provider.

## State and Ownership

The readonly snapshot is `checkoutDetails: {contact: FormValues, deliveryAddress: FormValues}`.
Both records start empty and initialize dynamically. Values are string/boolean, never
`any`. Existing `checkout` remains preference-only. No authoritative validity is stored.

- `initializeDeliveryAddressDetails(schema, ownerSymbol)` source/profile-checks,
  initializes/reconciles values, checks geographic consistency and registers the owner.
- `getDeliveryAddressSchema()` returns active immutable schema/null.
- `setDeliveryAddressDetails(patch)` applies known IDs/types, parent resets and geographic
  validation before one publication. Incomplete/format-invalid address/postal drafts
  remain editable. No-op commands preserve snapshot identity.
- `resetDeliveryAddressDetails()` resets only Address to current initialized defaults.
- `releaseDeliveryAddressDetails(ownerSymbol)` releases ownership, retaining drafts.

Contact and Address have independent schema/owner metadata. Every initialization,
update/reconciliation/reset preserves the unchanged sibling reference. Release changes
neither draft. Compatible instances share values but not IDs/touched UI/focus. Canonical
prepared schema equality includes presentation, rules and option order. Concurrent
incompatible instances show conflict without replacing State. A sole/replacement owner
can reconcile: retain surviving IDs, initialize additions, drop removals. Incompatible
string/boolean changes reject atomically. Geographic reconciliation also rejects invalid
combinations. No speculative registry/shared block controller was introduced.

## Runtime API, UI and Lifecycle

See `scripts/forms/README.md` for generic `normalizeFieldRuntime` and
`mountFields(...,{runtime})` / `handle.update({values,runtime,errors})` semantics.
Each runtime entry allows `{options?,disabled?,help?}`. Runtime options may be empty;
static options remain strict. Authored help is retained and runtime guidance disappears
when no longer applicable. The renderer contains no Address or geography logic.

Address reuses Contact's surface, border/radius/padding, typography, tokens and shared
controls/errors. Block container queries stack below 600px, widen narrow spans to six
tracks at 600-1049px and honor authored spans from 1050px. Lines stay full width; the
four geographic/postal controls become one/two/four columns. Row subgrid aligns controls
under wrapped labels. Additional fields participate normally, including conditional
fields. No fixed child-count selectors, CSS reordering or JavaScript resize listener.

Native labels, required/disabled semantics, 44px controls, visible focus, associated
help/errors and keyboard order are retained; the redundant visible error summary is
omitted consistently with Contact. Native closed selects may
truncate a long selected label to fit; full option names remain in the native menu.
Initial required errors are not displayed. Blur reviews one field; explicit validation
reviews all and focuses the first enabled invalid control. Country changes revalidate
reviewed postal codes without changing their input. Unrelated focus/caret stays intact.

Stage 3 shares the aligned field subgrid and four-pixel helper/error spacing with
Contact. Disabled State/City controls show neither required errors nor red borders,
and no prerequisite instructional text. Mandatory validation still blocks checkout
until those selections are enabled and verified. API-loading/error/retry messages remain.
If an external parent change disables the focused child, only that instance focuses
its nearest enabled parent. Other instances/unrelated controls do not lose focus.

Loading/error/retry, generation and connectivity guards precede State initialization
and mounting. Removal/redecoration aborts local listeners, unsubscribes, destroys the
renderer and releases ownership. Late responses cannot initialize removed blocks.
Exports `validateDeliveryAddress(block)` and `resetDeliveryAddress(block)` are available
to consumers; production blocks add no Validate/Reset buttons and prevent submission.

## Privacy and Deferred Work

Drafts, including dynamic optional values, never enter localStorage, sessionStorage,
commerce v2/preferences payloads, URLs, logs, analytics or submission requests. A refresh
clears them; same-document BFCache retention is not draft recovery. Configuration GETs
contain no customer values. The shared sensitive-purpose guard is defense in depth,
not semantic authorization: authors must review additions for Address purposes and
never place private data in public defaults, labels, help, options or placeholders.

A future separately approved shared source/version-scoped Checkout draft mechanism can
restore both branches through initialization, reconciliation and business validation.
No independent Address storage service, expiry timer or shared draft service exists.
Billing, Shipping, combined Checkout validation, full composition, Proceed/Payment
navigation, Payment and Confirmation remain excluded. No DA writes or deployment.

## Preview and Verification

Working preview: `http://localhost:4176/test/delivery-address.html`.
It offers current captured six-field and extended nine-field fixtures, Validate/Reset
and 400/500/600/700px container widths. Test controls never enter production block code.
Independent Windows CMD command (choose another free port if necessary):

```bat
cd /d "C:\Users\mahala\EDS-block\EDS-block-product"
"C:\Program Files\nodejs\node.exe" test\order-summary-preview.mjs 4182
```

Open `http://localhost:4182/test/delivery-address.html`; leave CMD running, Ctrl+C stops
the server. No installation needed. This existing static preview server enables no
production Checkout composition or navigation. Tests use the existing Playwright:

```text
node --experimental-vm-modules --test test/*.test.mjs
node node_modules/typescript/bin/tsc -p tsconfig.forms.json
node node_modules/typescript/bin/tsc -p tsconfig.product-discovery.json
node test/delivery-address-journey.mjs <existing-playwright-module-directory>
```

Also run scoped ESLint/Stylelint, tracked/untracked whitespace checks, generic forms,
Contact, Cart and Order Summary browser journeys. Address checks current/extended at
320/390/600/768/900/1024/1280/1600px and constrained 400/500/600/700px, initial disabling,
selected values/errors, dynamic fields, long labels/guidance/options, keyboard/caret,
ownership, retry, cleanup, delayed responses and privacy. Screenshots are OS-temporary.
Reduced available widths are tested; actual toolbar zoom/legacy-browser support is not
claimed. Strict checking covers pure forms/profile/geography/models, not newly the
whole legacy State or EDS decorator. Native VM graphs include new pure dependencies.

Verified Block 12.2 results:

- 845 native tests passed, zero failed/skipped; both strict projects passed.
- Scoped JavaScript ESLint, Address Stylelint and touched-file whitespace passed.
- Generic Forms: 44 assertions, 11 browser checks at each of three viewports,
  ten reload checks. Contact: 161 assertions / 41 layout states.
- Address: 252 assertions / 74 layout states, zero page errors/forbidden requests.
  Four temporary mobile/desktop/constrained/long-label screenshots were inspected.
- Cart: 81 assertions. Order Summary: 203 assertions. All five browser journeys
  reported no page errors. Order ran with a bounded test-owned browser cleanup wrapper;
  this run needed no forced termination. This does not claim that the original Order
  CLI's previously observed shutdown timing issue has been fixed.
- Fresh cache-bypassed actual Address JSON, library plain HTML, Checkout plain HTML and
  Checkout HTML all returned 200. Actual library/Checkout Address hyperlinks were valid.
  An isolated local-code browser harness used those delivered blocks and the freshly
  fetched actual Contact (five rows) and Address (six rows) sheets, not fixtures. IN/US
  validation, atomic child clearing, postal retention, Contact preservation during
  Address edits/reset, Address preservation during Contact reset, zero storage entries
  and zero page errors passed. This is local implementation compatibility verification,
  not a production deployment or approval of the remaining Checkout blocks.

## Exact Change Manifest

Created (13):

```text
blocks/delivery-address/delivery-address.js
blocks/delivery-address/delivery-address.css
blocks/delivery-address/README.md
scripts/checkout/address.js
scripts/checkout/field-policy.js
scripts/config/address-geography.js
scripts/forms/runtime.js
test/delivery-address.test.mjs
test/delivery-address.html
test/delivery-address-preview.js
test/delivery-address-journey.mjs
test/fixtures/forms-da-address.json
test/fixtures/forms-address-extended.json
```

Modified (16):

```text
scripts/forms/schema.js
scripts/forms/validation.js
scripts/forms/renderer.js
scripts/forms/README.md
scripts/models/forms.d.ts
scripts/models/contact.d.ts
scripts/checkout/contact.js
scripts/state/app-state.js
test/forms.test.mjs
test/forms.browser.js
test/app-state.test.mjs
test/product-selectors.test.mjs
test/product-contracts.ts
tsconfig.forms.json
blocks/contact-information/README.md
.github/skills/product-discovery-development/SKILL.md
```

The generic loader, shared CSS, existing country records, Contact decorator/CSS,
commerce persistence/runtime and navigation code remain unchanged. `contactSchemaKey`
continues its public API through the generic canonical helper; the sensitive-purpose
guard is the only other Contact extraction. No production field-definition JSON added.
