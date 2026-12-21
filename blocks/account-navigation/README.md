# Account Navigation (Gate 9C)

Canonical identity presentation and authenticated logout, with no profile fetch,
customer copy or browser persistence. The block subscribes to Auth State; existing
auth events continue to update Header. Sheet loading is independent of authentication,
Profile rendering and logout. Unverified/retired identity is immediately removed.
Unavailable sessions offer an explicit session check, not a simulated authenticated fallback.

## DA.live sheet

Create `/data/account-navigation` as a **sheet**, previewing to
`/data/account-navigation.json`:

| Label | Route ID | Enabled |
| --- | --- | --- |
| Profile | profile | true |
| Orders | orders | false |
| Returns | returns | false |
| Addresses | addresses | false |
| Wishlist | wishlist | false |

Use exactly these three columns; header whitespace/case normalizes. Enabled cells
accept booleans or exact lowercase `true`/`false`. Labels are nonblank plain text
(maximum 200 characters). Rows determine order. Duplicate/unknown route IDs,
ambiguous columns, URLs or malformed/truncated documents fail visibly.

The application route registry controls destinations, implementation availability
and access requirements. At this gate **only Profile** is available; setting
another row to true cannot enable it. Security is not an approved route ID.
Do not author URLs, icons, customer data or access rules.

## Block table

| Account Navigation | |
| --- | --- |
| Heading | My Account |
| Logout Label | Log out |

Rows are optional and default to the values above. Unknown, duplicated, empty,
extra-cell or excessively long settings show a configuration error.
Use the same block and central sheet on future approved account pages.

## Lifecycle and styling

`decorate` is idempotent per block and returns an instance with `destroy`.
`readAccountNavigationSettings` validates presentation-only rows. Cleanup removes
subscriptions, owned listeners, observers and private presentation; it does not
dispose the shared Auth Controller. Pagehide masks identity until reactivation.
Links retain node identity during name-only changes and identify the current page
with `aria-current="page"`. Native links/buttons support keyboard access.

Load the existing tokens, components and global styles through the normal EDS
page lifecycle. The matching block stylesheet owns its card only; the account
section adapter owns desktop/sidebar and mobile/stacked placement.

No DA.live document has been created or published by this gate.
