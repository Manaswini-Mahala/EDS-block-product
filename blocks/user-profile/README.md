# User Profile (Gate 9C)

The Personal Information card uses Account Controller's derived profile and the
existing generic form engine. Auth State remains canonical for name/email; Account
State stores only extended profile fields. No direct API calls, second form engine,
browser persistence, block-to-block communication or new events are introduced.

## DA.live block table

| User Profile | |
| --- | --- |
| Card Heading | Personal Information |
| Full Name Label | Full Name |
| Mobile Label | Mobile Number |
| Email Label | Email Address |
| DOB Label | Date of Birth |
| Edit Label | Edit |
| Save Label | Save Changes |
| Cancel Label | Cancel |

Rows are optional, with these defaults. Unknown, duplicate, empty, extra-cell or
over-200-character settings show a configuration error. Other feedback/help text
is centralized in `scripts/config/profile-forms.js`.
Mobile/DOB editing instructions are supplied through existing runtime help only
in edit mode; their accessible descriptions disappear in read-only mode.
Valid, unfocused read-only fields use token-derived neutral borders without
changing error, focus or disabled states.

Initially controls are read-only. Full Name is required and editable; Email is
always read-only. Mobile and DOB are optional. Save submits only changed editable
fields. Empty optional values explicitly map to null. Mobile accepts +91/+1 using
the shared customer validator, removing display spaces, parentheses and hyphens.
DOB remains a `YYYY-MM-DD` calendar string, validated by the existing customer rules;
it is never converted through local timestamps. Native date presentation is
browser/locale-dependent and therefore may differ from the manager screenshot.

## Editing and lifecycle

Drafts exist only in this block's memory, bound to customer, authentication epoch
and account activation generation. Same-owner authoritative changes replace only
untouched draft fields; dirty fields remain, and the comparison baseline advances.
Unsaved values never enter canonical state or event payloads.

- Duplicate local/domain mutations are excluded.
- Rejected saves retain edits and show an error.
- Uncertain saves retain edits but block another Save until an **explicit**
  authoritative review succeeds. Review never replays the mutation. Review failure
  keeps Save locked; Cancel discards the draft.
- Committed saves exit editing even if later profile/session reconciliation fails.
  Feedback distinguishes confirmed save from verification failure. A session becoming
  unavailable retires private data while retaining only safe committed-save feedback.
- Dirty departure links and native beforeunload are guarded. Cancel and explicit
  Logout intentionally discard drafts; retirement removes guards before redirects.
  Modified/new-tab links leave the current editing document intact.
- Auth loss, customer switching, protected lifecycle retirement, pagehide and
  disconnection clear private controls/drafts and retire delayed completions.

`decorate` is idempotent and returns an instance with `destroy`.
`readProfileSettings` validates authoring. Shared pure helpers are
`profileFormValues`, `validateProfileForm` and `changedProfilePatch`; `createProfileSchema`
supplies generic form configuration. Account/Auth Controllers and Event Bus retain
all business workflows and canonical synchronization.

## Account page authoring

Create `/account/profile` only after the normal authoring approval. Use one section,
in this order:

1. Account Navigation block.
2. H1 **My Profile**, followed by **Manage your personal information**.
3. User Profile block.
4. Future independently approved content blocks, in authored order.
5. Section Metadata table:

| Section Metadata | |
| --- | --- |
| Style | account-layout, account-background |

`account-layout` is required for this composition; `account-background` is optional.
Use only these comma-separated styles in this metadata table. Navigation must be
first, with one navigation block and one authored metadata table. DA.live converts
this table into classes on the section before delivery; no metadata block needs
to remain in the delivered HTML. Raw metadata is also supported for local fixtures.
Malformed account layout
fails closed through the existing protected page initialization.

The owned, idempotent `prepareAccountLayout` adapter runs after block decoration
and before loading; it preserves existing wrapper/node identities, authored order
and EDS block/section status. It groups the first navigation wrapper and remaining
independent content into sidebar/content columns. It does not depend on User Profile
or Saved Addresses and does not modify vendored `aem.js` or other page layouts.
The optional gradient uses section-level design tokens, not decorative block assets.

Page metadata:

| Metadata | |
| --- | --- |
| Title | My Profile - TechStore |
| Description | Manage your personal information |
| nav | /nav |
| robots | noindex, nofollow |

Do not add Product Source metadata. `/account/profile` and its clean Login `returnTo`
are source-independent. The existing Header automatically exposes the enabled
Profile destination without markup/style changes.

Below 900px the navigation and content stack; fields use one column below 768px,
two at 768px and above. Additional right-column blocks require no adapter change.
Saved Delivery Addresses and all other account UI remain outside Gate 9C.

The actual localhost authored page delivers `account-layout account-background`
classes without a raw Section Metadata block. The synthetic `test/account-ui.html`
now represents this delivery shape and uses the real EDS lifecycle and Header,
with in-memory fetch responses; no actual customer backend mutation occurs.
Authenticated verification of the actual localhost page is performed manually.
No DA.live content has been created or published.
