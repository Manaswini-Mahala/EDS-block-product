# Saved Addresses

Place `saved-addresses` on `/account/addresses` inside the unchanged generic account
layout. The block uses AccountController derived views, the canonical Auth identity,
and protected navigation. It does not contact APIs or retain browser-persistent drafts.
Cards show only authoritative `addressesView`; phone numbers come solely from
`profileView.mobile`. Address and profile reads start in parallel, on demand.

## Authoring

All rows are optional, unique two-cell rows. Unknown, duplicate or malformed rows
produce a safe configuration error. Omitted labels use central configuration defaults.

| Row | Default / value |
| --- | --- |
| Card Heading | Saved Addresses |
| Schema version | `1` only |
| Fields | Actual hyperlink to `/data/forms/address-fields.json` |
| Label Label | Address label |
| Add Label | Add Address |
| Edit Label | Edit |
| Delete Label | Delete |
| Save Label | Save Address |
| Cancel Label | Cancel |
| Default Label | Default |
| Default Selection Label | Use as default address |
| Confirm Delete Label | Confirm Delete |
| Cancel Delete Label | Keep Address |

The default Fields reference is `/data/forms/address-fields.json`. If authored, use
a real hyperlink, not text. Fields use the shared version-1 address schema and
geography providers, not a separate saved-address geography definition.

## Behavior and reuse

Native radios select a default, with a visible badge and highlighted card. Labels
are custom text, never interpreted as Home/Office icon choices. Deletion requires
inline confirmation. The configured Account policy allows 20 addresses and labels
of at most 40 Unicode code points. Saved constraints do not change Checkout.

The shared `mountFields` engine renders editors. Shared Checkout preparation,
geography patching, mapping, runtime and validation helpers remain authoritative.
Saved-specific pure helpers are `savedAddressLabel`, `savedAddressInput`,
`changedSavedAddressPatch`, `validateSavedAddressForm`, `savedAddressDetailsValues`,
and `createSavedAddressSchema`.
Payloads also pass AccountService shared validators. Changed delivery details send
a complete replacement; untouched values merge from the latest same-owner baseline,
while dirty fields survive refreshes.
An explicit empty Address Line 2 clears it; if that optional field is not configured,
edits preserve the latest authoritative second line.

Only one mutation is available per instance/domain. A confirmed commit remains
success even if refreshing fails; no stale list is displayed. Rejection retains
edits and offers reload. Uncertain results lock mutations until an explicit
authoritative review succeeds; review discards the editor, never replays the write
or infers a successful creation from matching content.

Owner/epoch changes, unavailable access, disconnect and pagehide retire private
cards and editor drafts. Async schema/geography work is consumer-locally cancelled.
Dirty editors use the existing profile-style departure guard. Cancel explicitly
discards drafts. Multiple instances have separate radio groups and lifecycles.

CSS is scoped and mobile-first, with wrapping controls and a wider layout at 768px.
Manual browser verification at 375/768/1440 remains an integration responsibility.
