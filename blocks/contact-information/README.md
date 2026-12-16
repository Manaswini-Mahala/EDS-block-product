# Contact Information (Block 12.1)

## Stage 3 Contact Fields (Current)

The schema profile adapts the existing Full Name row into required First Name and
Last Name rows. No DA.live edit is required to use the current sheet, and no inputs
are hardcoded in the block. The following explicit sheet structure is also supported
if authors later choose to update `data/forms/contact-fields` (not changed by this work):

| id | label | type | required | order | span | placeholder | optionsRef | autocomplete |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| firstName | First Name | text | true | 10 | 6 | Enter first name | | given-name |
| lastName | Last Name | text | true | 20 | 6 | Enter last name | | family-name |
| email | Email Address | email | true | 30 | 6 | Enter email address | | email |
| dialCountry | Country Code | select | true | 40 | 2 | | dial-countries | country |
| mobile | Mobile Number | tel | true | 50 | 4 | Enter mobile number | | tel-national |

Replace the old fullName row; do not retain it alongside firstName/lastName.
Other supported authored fields can follow with unique orders above 50.
Core spans are normalized by the business profile so the Email and combined Phone
columns have equal overall width. On narrow containers fields stack, but the native
country selector and mobile input stay beside each other.

Both names use the existing Unicode/space/apostrophe/hyphen/period rules with a
200-character limit each. Legacy draft names are retained verbatim and displayed for
reference, never split into guessed values; customers complete the two new fields.
Existing consumers receive a composed fullName only at the compatibility boundary.
Phone errors remain beneath their own controls, with shared compact error spacing.
These current rules supersede historical Full Name/layout contracts below.

An independently authorable EDS block using the generic form foundation. No complete
Checkout page, Address, Shipping Method, Payment, navigation gate or submission is
implemented. Customer-entered values live only in the existing App State.

## Authoring

| Contact Information | |
| --- | --- |
| Heading | Contact Information |
| Description | We'll use this to share order updates. |
| Schema version | 1 |
| Fields | A real hyperlink to `/data/forms/contact-fields.json` |

Reuse `/docs/library/blocks/contact-information` and the existing Contact sheet.
The decorator requires exactly these unique two-cell rows, version 1, and one real
Fields link. Missing/duplicate/unknown rows, plain-text paths, unsafe references or
invalid configuration show an error and explicit retry, never fallback fields.
Heading and description are authored; field copy comes from the linked sheet.

Require exactly one explicit `product-source` custom metadata key/value pair, with
`local` or `dummyjson`, consistent with the document's locked State resolver. No
source query parameter, default-country inference or geolocation is used. Contact
does not activate Order Context, initialize catalogue loading or request pricing.
It can be used on another explicitly sourced document without a Checkout route.

Read-only delivery checks on 2026-12-08 found the library Fields hyperlink correct.
The author subsequently corrected `/checkout`; read-only checks on 2026-12-09 found
its real Fields hyperlink and a five-row sheet including optional `alternateMobile`.
The actual live sheet returned HTTP 200 and rendered all four fields in a same-origin
browser fixture using the delivered library markup, local module/style interception,
and the real, unintercepted sheet request. No DA content/code was deployed or changed.

## Hybrid Contract

DA defines field IDs, types, labels, placeholders, order, spans, optional visibility,
supported defaults and generic rules. `scripts/forms` owns loading, normalization,
initialization, rendering, error associations and generic validation. The separate
`scripts/checkout/contact.js` business profile requires at least:

| ID | Type | Business requirement |
| --- | --- | --- |
| firstName | text | Required, never conditionally hidden; Unicode name format, at most 200 characters. |
| lastName | text | Required, never conditionally hidden; same name rules. |
| email | email | Required, never conditionally hidden; generic email format check. |
| dialCountry | select | Required, never conditionally hidden; `dial-countries`, no initial selection. |
| mobile | tel | Required, never conditionally hidden; national-number demo format for the selected country. |

Mandatory IDs/types cannot change or become optional. Nonempty mandatory defaults
are rejected. Business checks always apply alongside authored generic constraints;
authors cannot replace them with executable validation. Missing autocomplete is
filled with `name`, `email`, `country` for ISO country values, and `tel-national`.
Additional email/tel controls receive the corresponding default when absent.

India requires ten ASCII digits starting 6-9. US requires ten ASCII digits with
NANP area/exchange starts 2-9. Values remain unmodified strings; whitespace, prefixes
and punctuation are not silently stripped. These checks do not establish ownership,
deliverability or a number's allocation. A name may be a single word and use Unicode
letters/marks, spaces, apostrophes, hyphens and periods; no Western two-name rule.

`prepareContactSchema(schema)` returns a normalized, detached, frozen profile-checked
schema. `validateContactDetails(values, preparedSchema)` returns frozen
`{ valid, errors, values }`, reusing generic validation and omitting hidden optional
values from its result. Later consumers must prepare their schema and derive current
validity through this interface, not a stored validity flag. Combined validation is
not implemented.

## Additional Contact Fields and Privacy

There is no optional-field-ID allowlist and no fixed four-field renderer. Supported
types are text, email, tel, select, checkbox and radio. Permitted purposes are alternate
contact channels, callback availability and related communication preferences only.
Supported generic constraints, required flags, defaults and same-form visibility
conditions apply to these additional fields. Preserve meaningful labels and do not
collect secrets in placeholders, help, defaults or options: all configuration is public.

Passwords, authentication secrets, payment credentials, government identifiers,
bank details, medical/biometric information and other unrelated sensitive collection
are prohibited. The profile rejects common prohibited-purpose identifiers/labels/help
as a defense in depth, not a complete semantic/privacy classifier. An author must
review the purpose of every addition; generic schema validity does not authorize
arbitrary data collection. There is deliberately no promise that a keyword guard
can identify every sensitive purpose or prevent a shopper typing secrets into text.

New fields automatically initialize/render/update/validate without State or block
code changes. A test-only eight-field configuration demonstrates another telephone,
radio preference/default, boolean checkbox and conditionally visible text field.

## App State and Schema Lifecycle

The public readonly snapshot contains `checkoutDetails: { contact: FormValues }`.
It starts with an empty contact record, then initializes dynamically through generic
`initializeValues`. `FormValues` is a string/boolean record, never `any`. Future
Block 12.2 adds a separate dynamic `deliveryAddress: FormValues` sibling. Contact
initialization, updates and reset preserve that sibling reference; Address commands
preserve Contact. Existing `checkout` remains preference-only.

- `initializeContactDetails(schema, ownerSymbol)` validates source/profile, reconciles
  values and registers a non-DOM Contact instance token. Equal effective schemas
  share values and preserve snapshot identity when no values change.
- `setContactDetails(patch)` rejects unknown own keys (including symbols), wrong value
  types or use before initialization. It accepts incomplete/format-invalid drafts.
  No-op updates preserve identity. Successful changes publish one frozen snapshot.
- `getContactSchema()` returns the active immutable schema or null.
- `releaseContactDetails(ownerSymbol)` releases only instance ownership, not drafts.
- `resetContactDetails()` resets only Contact to current validated defaults; required
  customer fields/country become blank. Cart/preferences are unaffected.

There is one active Contact schema, not a general form registry. Compatibility means
equal canonical prepared configuration, including field presentation/options/rules.
Incompatible concurrently active instances fail explicitly without replacing values.
A sole owner, or a replacement after owners disconnect, can activate a changed schema:
retain values for remaining IDs, initialize additions, and drop removed IDs. Incompatible
string/boolean type changes reject atomically rather than coerce. Existing type-compatible
but now format-invalid drafts remain editable and must be revalidated. Defaults never
overwrite existing values during ordinary updates/retry. Schema itself and ownership
tokens are nonpersistent State-module metadata, not a second customer-values store.

Every block uses an async generation guard before State initialization/mounting.
Removal/redecoration aborts local listeners, unsubscribes, destroys the renderer and
releases ownership. Old asynchronous responses cannot mount or replace newer State.
Multiple compatible instances share values intentionally, with independent touched
sets, unique IDs, focus, error presentation and disposal. Unrelated State changes and
checkout-preference restoration preserve the Contact branch.

## UI and Interaction

The card reuses storefront tokens and shared controls, with a white surface, subtle
border, standard radius/padding and visible focus. Container queries respond to the
block's width, not just viewport width. Below 600px groups stack; at 600px narrow
authored spans widen to at least six tracks; at 1050px authored spans apply directly.
Additional fields use the same grid without child-count or fixed-row assumptions.

When dialCountry immediately precedes mobile, their existing renderer nodes form a
related group using their combined span (maximum 12). The authored Mobile label and
each inline error node remains inside its own field wrapper; the country label remains accessible but
visually hidden. Controls keep separate IDs/names and share aligned rows through CSS
subgrid. Other authored orders are preserved without forced CSS/DOM reordering.
Native select options retain country names and dialing codes. The compact closed control
shows an adjacent flag and dialing code, with an ISO-code fallback for image failures.
The native select keeps its accessible name, keyboard behavior and 44px target.

Errors appear on blur or explicit validation, then update as reviewed fields change.
There is no visible top-of-form error summary; field errors and accessible associations
remain. API/schema failures retain their separate status and Retry controls.
Country changes revalidate a reviewed mobile field. Controls stay stable across State
updates; generic rendering preserves focus/caret. Form submission is always prevented.
The block exports `validateContactInformation(block)` and
`resetContactInformation(block)` for explicit consumer/preview actions. No production
Validate/Reset buttons or navigation/coordinator are generated.

## Countries and Loading

`scripts/services/location-service.js` supplies ISO2/ISO3, country names, dialing codes
and HTTPS flag URLs using CountriesNow GET endpoints. IN/US remain the supported scope,
configured through `supportedCountryCodes` in `scripts/config/countries.js`.
The static `dialCountryOptions` provider remains solely for unchanged sheet/schema
compatibility. Display and mandatory-country validation use verified service options.
Country-loading failures disable the selector and retain entered text with Retry.
First/Last names use the existing name conventions; national-mobile validation is unchanged.

The generic loader accepts `optionProviders`; the country provider resolves the
existing `dial-countries` reference without another authored row/sheet or duplicate
production fields document. Providers are validated/frozen before asynchronous work.
Equivalent contents reuse schema results; different contents have separate identities.
URL-level pending request coalescing remains independent. Conflicting authored/provider
definitions reject, and normalization failures are evicted for explicit retry.

## Memory Only

Contact and all dynamic additional values never enter commerce v2, checkout-preference
storage, localStorage, sessionStorage, catalogue data, URLs, analytics, logs or submission
requests. Refreshing the document clears values. BFCache can retain the same live document;
no cross-document recovery is claimed. Configuration GETs contain no customer values.

A future separately approved shared Checkout draft service may use source/version-scoped
sessionStorage with a fixed 30-minute expiry, structural/business revalidation, expiry/
reset cleanup and truthful storage failure handling. It must support Contact and later
Address details through one mechanism. sessionStorage is script-accessible, not secure
storage. No draft service, expiry timer or recovery architecture is implemented here.

## Standalone Preview and Checks

Open `http://localhost:4173/test/contact-information.html` on the existing local server.
The preview supplies current/extended configuration selection, constrained container
widths, and preview-only Validate/Reset commands. It uses the captured actual DA response
and an extended local test fixture, never a production copy of the field definitions.
Values carry across compatible fixture changes; removing fields removes their values.

Independent Windows CMD instructions:

```bat
cd /d "C:\Users\mahala\EDS-block\EDS-block-product"
"C:\Program Files\nodejs\node.exe" test\order-summary-preview.mjs 4175
```

Open `http://localhost:4175/test/contact-information.html`. Keep CMD open; Ctrl+C stops
the server. If occupied, choose a free port in both command and URL. No installation
is needed. No production Checkout page composition is enabled by this test server.

```text
node --experimental-vm-modules --test test/*.test.mjs
node node_modules/typescript/bin/tsc -p tsconfig.forms.json
node node_modules/typescript/bin/tsc -p tsconfig.product-discovery.json
node test/contact-information-journey.mjs <existing-playwright-module-directory>
node test/forms-journey.mjs <existing-playwright-module-directory>
node test/shopping-cart-journey.mjs <existing-playwright-module-directory>
node test/order-summary-journey.mjs <existing-playwright-module-directory>
```

Use scoped ESLint/Stylelint and check tracked/untracked text whitespace. Journeys reuse
the existing Edge/Playwright harness without adding dependencies. Contact checks all
eight requested viewport widths, both configurations, 400/500/600/700px containers,
errors/long labels, keyboard/caret, State ownership, dynamic values, conflicts, reset,
retry, cleanup and delayed responses. Screenshots go to the OS temporary directory,
not tracked files. Styles use modern container queries/subgrid supported by current
evergreen browsers; legacy-browser support has not been claimed. No reference screenshot
was supplied, so visual checks compare the result to existing storefront styles.

### Verification Record

- Native suite: 840 passed, no failures or skips, including 18 generic-form tests and
  three Contact profile tests.
- Strict forms and product-discovery typechecks passed. Scoped ESLint and Stylelint
  passed; tracked and new text files were checked for whitespace errors.
- Contact browser journey: 161 assertions across 41 layout states, no page errors or
  forbidden requests. Both configurations cover 320/390/600/768/900/1024/1280/1600px
  viewports and constrained 400/500/600/700px containers. Five screenshots were reviewed.
  Reduced available width was checked, not actual browser-toolbar zoom.
- Generic forms: 44 assertions, ten checks at each of three viewports, and ten reloads.
  Cart: 81 assertions. Both runners exited successfully with no reported page errors.
- Order Summary: all 203 assertions completed with no reported page errors, but the
  isolated runner exceeded its deadline awaiting `browser.close()` after test/context
  completion. Its CLI shutdown is not verified as successful; no commerce runtime or
  runner changes were made to conceal this teardown limitation.
- The independent port-4175 command above returned HTTP 200 and rendered four current
  and eight extended fields. Its temporary server/browser were closed afterward; the
  existing port-4173 preview remains the working preview link.

## Change Manifest

Created:

```text
blocks/contact-information/contact-information.js
blocks/contact-information/contact-information.css
blocks/contact-information/README.md
scripts/config/countries.js
scripts/checkout/contact.js
scripts/models/contact.d.ts
test/contact-information.test.mjs
test/contact-information.html
test/contact-information-preview.js
test/contact-information-journey.mjs
test/fixtures/forms-contact-extended.json
```

Modified:

```text
scripts/forms/schema.js
scripts/forms/loader.js
scripts/forms/README.md
scripts/state/app-state.js
scripts/models/product-discovery.d.ts
test/forms.test.mjs
test/app-state.test.mjs
test/product-selectors.test.mjs
test/product-contracts.ts
tsconfig.forms.json
.github/skills/product-discovery-development/SKILL.md
```

The existing VM test graphs were updated for State's new pure imports. Strict form
checking now includes the country/profile modules and Contact model; the legacy State
and full EDS block are not newly claimed to be fully strict-checked. Dynamic readonly
value coverage also lives in the existing product type contracts. Generic renderer,
validation engine, field schema contract, shared form CSS, Order Context, routes,
persistence services, Hero and other commerce behavior are unchanged.