# Generic Authorable Form Foundation (Block 12.0)

Domain-neutral ES modules, with no framework, build step, dependencies, submission
service, persistence, or application store. Configuration and caller-owned values
flow through normalization, pure validation, and native field rendering. Nothing
imports Product Discovery, commerce, pricing, shipping, State, or Order Context.
No production blocks, Checkout routes, or changes to Hero/Progress/Summary are included.

## Delivery Status

Local JSON and the actual native DA Contact sheet have been verified. On 2026-12-08,
the author-created [contact-fields preview](https://main--eds-block-product--manaswini-mahala.aem.page/data/forms/contact-fields.json)
returned HTTP 200 with a complete four-row single-sheet envelope and no `columns`
array. Its string booleans/numbers, empty optional cells, field order, spans
4/4/1/3, and `dial-countries` reference normalize correctly. The captured public
configuration is `test/fixtures/forms-da-contact.json`; native tests use that
snapshot without requiring live network access.

A read-only browser fixture loaded the real fields URL on that same preview origin,
using the local modules and temporary test-only options. All four controls rendered;
cross-origin references rejected. Only the test HTML, module delivery, and temporary
options were intercepted, not the live Contact JSON request. This is not deployment
or verification of a production Contact Information block or geography provider.
Actual separate DA options-sheet delivery remains unverified. No DA documents have
been created, edited, previewed, or published by this change.

References: [DA sheet editor](https://www.aem.live/docs/ew/authoring/editing-sheets),
[preview/publish](https://www.aem.live/docs/ew/authoring/publishing), and
[EDS sheet JSON](https://www.aem.live/developer/spreadsheets).

## Authentication extensions (Phase 8D)

The generic engine additionally supports native `password` fields and the
`username`, `current-password` and `new-password` autocomplete tokens. Password
defaults must be empty; required password checks preserve whitespace exactly.
Visibility controls use native buttons, accessible Show/Hide labels and
`aria-controls`, retaining the same input/value and keyboard focus. Optional
`passwordToggleLabels` supplies the two localized verb labels. Destroy clears
password controls and releases retained values/listeners.

The adjacent [authentication validator](./auth-validation.js) is a domain-specific
caller of this core, not a generic rule extension. It owns password requirements,
Unicode/byte bounds and cross-field confirmation. The generic engine still has no
submission, persistence, authentication state, token or HTTP responsibilities.
Authentication values must never be connected to generic checkout drafts.

## Account UI extensions (Gate 9C)

Native `date` fields and `bday` autocomplete are supported. Nonempty date defaults
are forbidden. The engine preserves calendar strings without timezone conversion;
customer DOB rules remain in the shared customer validator.

Runtime `readOnly` is a boolean override for text, email, tel, password and date
inputs only. Native read-only controls reject change callbacks and cannot update
the engine's editing values through input/change events. This does not exempt fields
from validation or provide authorization. Static schemas and existing form behavior
remain unchanged; runtime readOnly is rejected on checkbox, select and radio.

## Configuration Contract

The local JSON envelope is exactly `{version: 1, fields: [...], optionSets?: {...}}`.
The normalized result always contains all three properties, sorted fields, and a
default span of 12. It is detached and deeply frozen. Unknown properties reject.
Field IDs and orders must be unique; arrays must be dense. At most 64 fields,
32 option sets, and 200 options per set are accepted.

| Column / Property | Required | Contract |
| --- | --- | --- |
| `id` | Yes | Stable, case-sensitive ID: `[A-Za-z][A-Za-z0-9_-]{0,63}`. |
| `label` | Yes | Nonblank text, at most 200 characters. |
| `type` | Yes | `text`, `email`, `tel`, `password`, `date`, `select`, `checkbox`, or `radio`. |
| `required` | Yes | JSON boolean; sheet boolean or exact lowercase `true`/`false`. Required checkbox means checked. |
| `order` | Yes | Unique nonnegative safe integer. Determines DOM and keyboard order. |
| `placeholder` | No | Text/select only; at most 500 characters. Select defaults to "Select an option". |
| `defaultValue` | No | String up to 500 characters, or boolean for checkbox. Initializes missing values only. |
| `minLength` | No | Text/email/tel/password only; integer 0-10000, not greater than maxLength. |
| `maxLength` | No | Text/email/tel/password only; integer 0-10000. Length uses UTF-16 units, matching native controls. Authentication uses separate Unicode/byte checks. |
| `validator` | No | Registered identifier `email` or `digits`, for text/email/tel fields. |
| `validatorParams` | No | Exact rule parameter object; JSON text in a sheet cell. Requires a validator. |
| `requiredMessage` | No | Nonblank plain text, at most 500 characters. |
| `invalidMessage` | No | Nonblank plain text, at most 500 characters. |
| `help` | No | Plain text, at most 500 characters. |
| `optionsRef` | Select/radio | Stable option-set ID, not a URL or expression. Forbidden for other types. |
| `autocomplete` | No | One allowlisted native token; not supported on radio groups. |
| `span` | No | Integer 1-12; default 12. Desktop field width only. |
| `visibleWhen` | No | Exactly `{ "field": "sameFormId", "equals": "value" }`, or a boolean equals for checkbox dependencies. JSON text in a sheet. |

`constructor`, `prototype`, and `__proto__` are reserved IDs/option values. Malformed
types, duplicate IDs/orders, unsafe references, unknown options/defaults, unsupported
rules/parameters, missing dependencies, cycles, and impossible choice conditions reject
the entire configuration. No partial form or fallback definition is produced.

Autocomplete tokens: `on`, `off`, `name`, `given-name`, `family-name`, `organization`,
`email`, `tel`, `tel-national`, `tel-country-code`, `street-address`, `address-line1`,
`address-line2`, `country`, `country-name`, `address-level1`, `address-level2`, `postal-code`,
`username`, `current-password`, `new-password`, `bday`.

Empty/default-false values are permitted for required fields so users can fill them.
Nonempty defaults must pass their field rules even when conditionally hidden. Nonempty
defaults for email, tel, and personal-autocomplete fields are rejected. All other
defaults are public authoring content: review them and never put customer data there.
Defaults are not reapplied when a user deliberately clears a value.

### Rules and Visibility

Required, min/max length, and choice membership checks are built in. Email controls
always receive the basic email-format check. `validator: "email"` has no parameters
(or `{}`); `validator: "digits"` requires exactly integer `minDigits` and `maxDigits`,
with `1 <= minDigits <= maxDigits <= 30`. Digits are ASCII 0-9; no punctuation or
automatic normalization. Optional empty values skip these checks. These are client
format checks, not identity, phone, address, or server-side security verification.

Conditions use exact equality, one same-form parent per field, without expressions,
regex, HTML evaluation, compound operators, or multi-step behavior. Hidden ancestors
hide their descendants. Hidden controls are disabled and their errors/output values
are omitted, but their drafts are retained. The caller must clear obsolete dependent
values where its business rules require that. Generic visibility is not permission
to hide future business-required Checkout fields; integration must enforce that.

### Local JSON Example

```json
{
  "version": 1,
  "fields": [
    { "id": "subject", "label": "Subject", "type": "text", "required": true, "order": 10, "span": 6, "defaultValue": "Website", "minLength": 3 },
    { "id": "email", "label": "Email", "type": "email", "required": true, "order": 20, "span": 6, "autocomplete": "email" },
    { "id": "topic", "label": "Topic", "type": "select", "required": true, "order": 30, "optionsRef": "topics" },
    { "id": "details", "label": "Other details", "type": "text", "required": true, "order": 40, "visibleWhen": { "field": "topic", "equals": "other" } }
  ],
  "optionSets": {
    "topics": [{ "value": "help", "label": "Support" }, { "value": "other", "label": "Other" }]
  }
}
```

Options are ordered `{value, label}` arrays with unique, nonempty, unpadded values
(maximum 128 characters) and nonblank labels (maximum 200). To reference a separate
local options document, omit inline `optionSets` and use
`{ "version": 1, "optionSets": { "topics": [...] } }` at `optionsRef` in the loader.
Inline and separate document options cannot be combined. Caller-provided
`optionProviders` are validated option-set snapshots, not functions or an API engine.
The existing direct normalizer/renderer API permits provider overrides. The loader
and document adapter instead reject conflicting authored/provider definitions; equal
definitions may coexist. No domain-specific provider belongs in these generic modules.

## Loader and Pure APIs

Block 12.3 extracts only URL resolution, bounded/coalesced JSON transport and
parameterized single-sheet envelope validation to `scripts/utils/configuration-loader.js`.
The form loader re-exports `resolveConfigurationUrl` unchanged. Field/option conversion,
provider validation and provider-aware immutable schema caches remain here. The shared
reader retains only in-flight raw requests; settled raw responses are not a domain
configuration cache. Shipping uses a separate strict presentation normalizer and cache,
never the form-field schema. Timeout still includes body reading, with redirect rejection
and the 256 KiB UTF-8 limit. Existing loader APIs and caller behavior are preserved.

- `normalizeConfiguration(raw, optionProviders?)` returns `FormSchema` or throws.
- `normalizeOptionSets(raw)` returns detached frozen validated `OptionSets` without
  needing fields; it is shared by the schema engine and loader boundary.
- `normalizeConfigurationDocuments(fieldsDocument, optionsDocument?, version = 1, optionProviders?)`
  handles local JSON or the documented sheet envelope, then uses that same normalizer.
- `resolveConfigurationUrl(reference, base)` requires same-origin HTTP(S) `.json`
  without credentials, query, fragment, backslashes, or encoded separators.
- `createConfigurationLoader({fetchImpl?, baseUrl?, timeoutMs?})` returns
  `loadConfiguration(fieldsRef, {optionsRef?, schemaVersion?, optionProviders?})`. The default export
  is a lazy document-lifetime loader. `baseUrl` defaults to the current document URL
  at call time, not the JavaScript module origin. Relative references use that base.
- Concurrent resource URLs share pending requests. Successful validated configurations
  share immutable identity per resolved fields/options/version/provider-content tuple.
  Providers validate and snapshot before asynchronous work, set keys are canonicalized,
  and option order remains meaningful. Equivalent providers share normalized results;
  different contents cannot share them. Raw pending URL requests still coalesce
  independently of providers. Conflicts reject instead of silently overriding. Failures are
  evicted; calling again is an explicit retry. No automatic retry or stale fallback.
- Requests reject redirects and use same-origin credentials. Default timeout is ten
  seconds through body reading; injectable test timeouts are integers 1-30000ms.
  Abort plus a deadline rejects even a stalled custom fetch/body implementation.
  Declared oversized bodies reject early; decoded UTF-8 content over 262144 bytes
  rejects after reading. This is not a streaming memory-limit implementation.
- A consumer must not cancel shared requests for other consumers. Ignore results after
  disposal or when a newer request generation has superseded them. The preview shows
  that owner-level guard; old renderer handles ignore updates after destruction.
- `initializeValues(schema, values = {})` returns frozen initialized values, retaining
  supplied empty strings/false. Wrong value types or unknown field IDs throw.
- `visibleFields(schema, initializedValues)` returns fields in logical display order.
- `formSchemaKey(schema)` canonically keys prepared static schemas; object-key order is
  ignored while field/option array order remains meaningful.
- `validateValues(schema, values, normalizedRuntime?)` returns frozen `{valid, errors, values}`. Its returned
  `values` include visible fields only and must be used for downstream payloads.
  The caller's full draft is never modified. No values/errors are logged or persisted.

## Renderer and Ownership

Load `styles/tokens.css`, `styles/components.css`, and `styles/forms.css` through the
consumer's existing stylesheet mechanism. Production styles are scoped to
`.generic-form`; they are not added to the global application imports in this phase.

```js
import loadConfiguration from '/scripts/forms/loader.js';
import { mountFields } from '/scripts/forms/renderer.js';
import { initializeValues, validateValues } from '/scripts/forms/validation.js';

const schema = await loadConfiguration('/data/forms/fields.json', {
  optionsRef: '/data/forms/options.json', schemaVersion: 1,
});
// The consumer owns these values and controls when errors are shown.
let values = initializeValues(schema);
const handle = mountFields(root, schema, {
  values,
  onChange(id, value) {
    values = Object.freeze({ ...values, [id]: value });
    handle.update({ values });
  },
});
const result = validateValues(schema, values);
handle.update({ errors: result.errors });
if (!result.valid) handle.focusField(Object.keys(result.errors)[0]);
// On consumer disposal: handle.destroy();
```

The example omits the consumer's async disposal guard for brevity; inspect
`test/forms-preview.js` for the complete generation/pagehide pattern. Never mount
after a consumer was removed. No generic submission endpoint or enclosing form is
created: the owner chooses a form/container and handles submit/reset/blur policies.
Use the owner's `novalidate` when custom inline validation should replace browser
popups, as in the preview; native constraints remain on each control.

`mountFields(root, schema, {values?, errors?, optionProviders?, runtime?, onChange})` appends one
owned subtree. Values/errors remain application-owned. Native edits are retained as
view drafts until the owner supplies changes. `onChange(id, value)` is synchronous;
owners should publish their updated values through `update`. There is no default
validation-on-change policy; the preview validates touched fields and submit attempts.

- `update({values?, errors?, optionProviders?, runtime?})` merges a partial value patch into
  current displayed drafts; omitted values are retained, not defaulted again. Errors
  replace the full error map. Options replace the provider snapshot. Validate updates
  before DOM mutation; a rejected update leaves the last valid view intact and throws
  for the owner to handle, not to interpret as successful readiness.
- `focusField(id)` focuses a visible enabled control (selected/first radio) and returns
  success. Unknown, hidden, detached, or destroyed targets return false.
- `destroy()` removes only the owned subtree and aborts its listeners. It is idempotent;
  later updates are inert. Owners must call it on disposal. There are no global
  observers, timers, subscriptions, or stores in the renderer.
- Repeating `mountFields` with the same root and **same schema object** reuses the
  handle/input nodes and replaces the change callback. A new schema object remounts
  intentionally. Invalid initial configuration does not create a partial subtree.
- Unchanged values/options never replace inputs. Error updates preserve focus and
  text selection. Changed radio option lists may rebuild that group while restoring
  focus to a surviving option; removed choices must be reconciled by the owner.
- Native labels, legends, required indicators, help/error IDs, `aria-invalid`, an
  error-summary link per field, and a polite live status are supplied. Hiding an
  actively focused field moves focus to a visible dependency/first field. Authored
  strings and external error messages render through text APIs, never `innerHTML`.
- Spans apply on a 12-column grid from 900px; below900px every field spans the full
  row. No CSS reordering or custom tab indices alter the normalized logical order.

### Runtime Field Configuration (Block 12.2)

`normalizeFieldRuntime(schema, input = {})`, default-exported by `runtime.js`, validates
and detaches a frozen map keyed by known schema field IDs. Each entry permits only
`{options?, disabled?, help?}`. Options are choice-field-only arrays of zero to 200
unique validated `{value, label}` entries; all nonempty option checks reuse the static
option validator. `disabled` is boolean; guidance is text of at most 500 characters.
Unknown IDs, symbol/unknown properties and incompatible types reject atomically.
Static authored option sets still cannot be empty. No authored schema column was added.

```js
const runtime = normalizeFieldRuntime(schema, {
  region: { options: [], disabled: true, help: 'Select a parent first.' },
});
handle.update({ values, runtime, errors });
const result = validateValues(schema, values, runtime);
```

Renderer mount/update normalizes runtime input automatically. Pure validation callers
must pass a normalized runtime map. Runtime choice membership supersedes static
membership for that field. Disabled fields remain visible and are still validated:
disabling an empty required field never exempts it. Hidden-field behavior is unchanged.
Consumers must separately enforce their mandatory business rules and dependencies.

Supplying `runtime` replaces the whole runtime map; `{}` removes all overrides, while
omitting it retains the current map. Authored help is preserved and runtime guidance
is appended in the same associated help node. Clearing guidance removes stale text
and `aria-describedby` references when no help remains. Select/input nodes stay stable;
radio option changes retain their established rebuild/focus behavior. Owners choose
any focus fallback needed when disabling the actively focused control.

Runtime maps never enter loader keys or static configuration. Ordinary value, error
and runtime updates do not renormalize/refetch the schema. Static `optionProviders`
remain a separate, backward-compatible API; changing them deliberately renormalizes.
The engine contains no geography, parent-field rules, store, persistence or requests.

## DA.live Authoring and Remaining Verification

The existing `data/forms/contact-fields` sheet **replaces foundation-probe-fields**.
No duplicate fields sheet is needed. Its current columns and data require no
authoring correction. `dial-countries` must resolve to an explicitly supplied set;
missing options still reject. The verification fixture supplies IN/US options only
for testing, not as a production dial-country provider. The Address/Shipping sheets,
block-library documents, and authored Checkout page remain for later phases.

The observed native DA shape is:

```json
{
  ":type": "sheet", "total": 1, "offset": 0, "limit": 1,
  "data": [{ "id": "subject", "label": "Subject", "type": "text", "required": "true", "order": "10" }]
}
```

This is a shortened illustration of the captured shape, not the full Contact content.
If `columns` metadata is absent, names are derived from row keys. If metadata is
present it must be an array, unique, and consistent with every row. In either case,
column names are allowlisted and required values must exist in every row. Null or
malformed metadata is not treated as absent. Rows must be complete, offset zero, and
`data.length === total <= limit`. Multi-sheet payloads and pagination/truncation reject.
Fields are limited to 64 rows; external options to 2000 rows (and the set limits above).
Sheet integer cells accept numbers or canonical decimal strings, not blanks, padding,
exponents, fractions, or coercible strings. Optional blank cells are omitted.
Structured cells must be valid JSON text with the exact allowed keys. Options sheets
require unique order within each set; they normalize to ordered option arrays.

To verify **actual separate DA options-sheet delivery**, one additional sheet is
needed unless an equivalent already exists. This is not needed to repeat the
completed fields verification. Do not create the old probe sheets.

1. In the DA content browser, open `data/forms`, click the add icon, choose **Sheet**,
  name it `contact-options`, and click **Create**. Keep one public `default` tab.
2. Rename the column headers using **Rename this column**; do not add headers as
  a data row. Use exactly these four columns and two verification-only rows:

| setId | value | label | order |
| --- | --- | --- | --- |
| dial-countries | IN | India (+91) | 10 |
| dial-countries | US | United States (+1) | 20 |

3. Wait for sync. Choose **Preview**, then **Update**, and share the delivered JSON
  URL, expected at `/data/forms/contact-options.json`. No publish is requested.
4. We can then inspect that real response and verify the loader's `optionsRef` with
  both live resources. Separate options are currently covered by local JSON and
  synthetic sheet tests, not by an actual authored DA options sheet.

For new field sheets, use the exact column contract above, one public tab, and the
same Preview/Update workflow. Native DA tabs are public by default; do not assume
Google/Excel `shared-*` conventions. Structured cells contain JSON text, never
JavaScript. Optional empty cells are permitted. All configuration is public: never
include customer values. Preview/publish remains an author-controlled action.

## Referencing and Reusing Content from Future EDS Blocks

This is the agreed **future authoring contract**, not an implemented production block:

| Future Form Consumer | |
| --- | --- |
| Heading | Get in touch |
| Description | Contact our team. |
| Icon | An approved authored icon, optional. |
| Schema version | 1 |
| Fields | [Fields](/data/forms/contact-fields.json) |
| Options | `/data/forms/contact-options.json`, pending manual authoring/verification |

The future decorator reads a real link's href defensively, passes the field/options
references to the loader, and verifies actual `.plain.html` before implementation.
Heading/Description/Icon belong to the consumer, not the generic field schema.
No block currently interprets this example table. Do not author it as a working block.

Use root-relative JSON references on pages so preview reads the current `aem.page`
origin and published pages read their current `aem.live`/production origin. Do not
hardcode a preview origin into live content, or use `da.live/edit` / sheet editor URLs.
Preview/publish all referenced sheets separately, then the page when appropriate.
A fresh document loads new configuration; successful cache entries last for that
document. Reload after re-previewing a changed sheet.

Several blocks/pages can reference the same configuration. Same-document consumers
share only frozen configuration/network work, never values, IDs, errors, or listeners.
Each caller owns a separate draft and handle. An optional provider supplied by an
application must be validated and must not weaken that application's mandatory fields.
Checkout business profiles, geography, shipping, and workflow gates remain later work.

## Privacy and Deferred Policy

The foundation neither submits nor persists anything. The standalone preview keeps
edits only in memory and sends no customer values over the network. Avoid PII in
public configuration/defaults, URLs, logs, analytics, commerce v2, or existing checkout
preference storage. Never store card numbers, CVV, or payment credentials here.

The approved **later Checkout policy**, not implemented here, is source-scoped,
versioned sessionStorage drafts with a fixed 30-minute expiry, structural/business
revalidation, cleanup on expiry/reset/completion, truthful storage failures, and
blocked handoff when required recovery cannot be guaranteed. sessionStorage is
script-accessible, not secure or encrypted storage. No customer localStorage policy
is approved. India/US demo geography and dependent selections also remain later work.

## Preview and Checks

Serve the repository over HTTP; existing local test servers can serve these files.
Open `/test/forms.html` for the preview or `/test/forms.html?test` for browser checks.
Two non-checkout forms cover all six types, author ordering/spans, optional/required
fields, a non-sensitive default, registered validation, help/errors, conditions,
independent instances, and local inline/separate option documents. Neither submits.

Windows CMD, using the existing repository-only preview server (no installation):

```bat
cd /d "C:\Users\mahala\EDS-block\EDS-block-product"
"C:\Program Files\nodejs\node.exe" test\order-summary-preview.mjs 4175
```

Then open `http://localhost:4175/test/forms.html`. Keep that CMD window open; Ctrl+C
stops that server. Port 4173 may already serve the same preview. If 4175 is occupied,
choose another free port and change both the command and URL. The existing server
also has Cart fixture aliases; no server or commerce implementation was changed.

The earlier preview wait timeout is not currently reproducible. Both forms resolve
their readiness promise and all configuration requests succeed. Hidden integrated
browsers can throttle animation-frame polling, but the historical cause is not
proven. The saved journey now awaits exported `ready` directly for preview pages,
uses timer polling for browser results, and checks ten reloads across desktop/mobile
with console, request, HTTP-error, interaction, and overflow assertions. No product
fallback or arbitrary delay was added.

The earlier Order Summary process timeout also did not reproduce. Its unchanged
CLI passed all 203 assertions, reported no errors, and exited with code 0 in 13.6
seconds. An instrumented run separately confirmed browser closure and normal Node
exit. No Order Summary runner correction or commerce runtime change was indicated;
the historical timeout's exact cause remains unestablished.

Final verification passed 835 native tests, both strict typechecks, scoped ESLint
and Stylelint, and the forms journey's 44 assertions plus ten browser tests at each
of 1280/768/390px. Ten reloads initialized both forms with no console, request,
HTTP, or page errors. The documented server was independently checked on port 4175:
preview HTTP 200, three JSON fixtures HTTP 200, and both forms initialized.

From the repository root (Node 24; use `npm.cmd` rather than `npm.ps1` on Windows):

```text
node --test test/forms.test.mjs
node node_modules/typescript/bin/tsc -p tsconfig.forms.json
node node_modules/typescript/bin/tsc -p tsconfig.product-discovery.json
node node_modules/eslint/bin/eslint.js scripts/forms test/forms.test.mjs test/forms-preview.js test/forms.browser.js
node node_modules/eslint/bin/eslint.js test/forms-journey.mjs
node node_modules/stylelint/bin/stylelint.mjs styles/forms.css test/forms-preview.css
node test/forms-journey.mjs <existing-playwright-module-path>
node --experimental-vm-modules --test --test-reporter=tap test/*.test.mjs
git diff --check
```

Use real browser automation for mobile/desktop widths, Tab/Shift+Tab, native radio and
checkbox keys, Enter submission validation, focus/selection, no page overflow, and
screenshots. The browser runner checks rendered contracts; it is not DA publication
evidence or a substitute for native-key/viewport checks. `.hlxignore` excludes tests,
models, Markdown, and the added `tsconfig.forms.json` from EDS delivery. Also check new
untracked files explicitly for whitespace; ordinary git diff does not include them.

The standalone Edge journey reuses an existing Playwright installation, as the other
repository journeys do; it does not add a package dependency. Pass its module directory
as the CLI argument. Journey screenshots are generated in the OS temporary directory.
Existing `test/forms-desktop.png` and `test/forms-mobile.png` remain untouched local
artifacts and are explicitly Git-ignored, not intended for commit. Commit source,
documentation, strict-check configuration, the ignore rules, and JSON fixtures
(including the captured public DA configuration), not generated screenshots/logs.
