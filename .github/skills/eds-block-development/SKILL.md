---
name: eds-block-development
description: 'Create any new Adobe Edge Delivery Services (EDS) block, or modify, debug, review, and test an existing block. Use for block requirements, authoring schemas, decorators, responsive CSS, accessibility, lifecycle, repository integration, and validation. Provides a reusable inspect-plan-approve-implement workflow without assuming a domain or shared architecture.'
argument-hint: 'Block name, purpose, authored content, data sources, interactions, and constraints'
user-invocable: true
---

# EDS Block Development

Use this workflow for any EDS block. Follow repository instructions and load domain
skills only when the requested functionality needs them. A static content block may
need no service, state store, selector, remote data, or interaction logic.

## New Block Workflow

For the account Wishlist, author Account Navigation first and Wishlist second in one
`account-layout, account-background` section. Use paired custom product-source metadata.
Keep component presentation in Product Card, toolbar/layout in Wishlist, and business
selection/commands outside the DOM. Clear private cards and pending feedback on ownership
retirement, pagehide and teardown. Exact tables are documented in the application README.

### Phase 1: Understand Requirements

Identify the block name/purpose, user-facing behavior, authoring requirements, data
sources, interactions, responsive behavior, accessibility, and integration needs.
Ask concise questions only about important unresolved requirements; otherwise state
reasonable assumptions. Do not turn a clear request into a questionnaire.

### Phase 2: Explore the Repository

Start with repository guidance, a representative nearby block, and its loading path.
Inspect relevant shared services, utilities, state, selectors, data structures, tests,
and documentation where present. Read `package.json` and lint configuration if used.
Trace how authored content reaches the decorator, including auto-blocking and any
section transformations. Inspect rendered source (for example a known page's
`.plain.html`) when available; do not invent page paths or authoring contracts.
Keep exploration proportional to the block and identify reusable logic before coding.

### Phase 3: Propose a Plan

For a new block or significant feature, describe the block/files, authoring structure,
existing logic to reuse, new logic, dependencies, impact on other blocks, and tests.
Wait for user approval before implementing; an already approved specific plan need
not be approved again. Keep simple changes lightweight. Read-only requests remain
read-only, and inspection must distinguish placeholders from defects.

### Phase 4: Implement

Follow the approved scope and the practices below. Make small, testable changes and
run a focused check before expanding the implementation. Avoid unrelated refactors.
Explain and obtain approval for dependency additions or changes beyond the agreed scope.

### Phase 5: Validate

Check functionality, authoring, accessibility, responsiveness, integration, and
regression risks using the validation guidance below. Fix defects in the touched
behavior before proceeding; separate existing unrelated failures from new failures.

### Phase 6: Report

Summarize behavior, files changed, logic reused versus introduced, authoring/configuration,
tests and lint commands actually executed with results, outstanding issues, and
manual verification still needed. Update relevant feature/authoring documentation.
Never claim a check passed if it was not run.

## Block Fundamentals And Lifecycle

- The usual structure is `blocks/<block-name>/<block-name>.js` and matching `.css`.
  Inspect the repository's naming, variants, and loading conventions before adding files.
- Export a default `decorate(block)` function from the block module; it may be async
  when the existing loader supports it. Operate on the supplied block element.
- Inspect how the loader imports CSS/JS and manages block/section status. Avoid
  holding decoration open for unrelated work or duplicating initialization. Do not
  assume CSS has finished loading before the decorator starts.
- Typical EDS markup is a block root containing row divs and cell divs, inside a
  wrapper and section. These are rendered authoring tables, not necessarily HTML
  `<table>` elements. Verify the actual DOM and any earlier transformations.
- Keep behavior scoped to each instance. Support multiple instances, unique control
  IDs where needed, and repeated decoration without duplicate listeners or markup.
- Add cleanup for subscriptions, observers, timers, and listeners when lifecycle
  requirements demand it. Do not assume EDS supplies a teardown hook or prescribe
  an observer framework for a block that does not need one.

## Authoring And Content

- Derive the authoring schema from requirements and existing content, not a fixed
  template. Document required/optional rows, cells, variants, defaults, and examples.
- Read and preserve needed nodes before replacing content. Retain authored headings,
  rich text, links, images/pictures, and their semantics unless transformation is
  explicitly required. Do not flatten rich content to text indiscriminately.
- Interpret rows/cells defensively: empty blocks, omitted/extra cells, repeated rows,
  whitespace, and unexpected nesting must not cause crashes or silent content loss.
- Only consume configuration rows when the agreed schema identifies them. Keep
  display content distinct from configuration; validate values and define defaults,
  duplicate-key behavior, and handling of unknown/malformed settings as applicable.
- Inspect link targets, image alternatives, URL protocols, and relative URL bases.
  Reuse responsive-image helpers where appropriate and provide broken-media fallbacks.
- Authoring-library registration and runtime decoration are separate concerns. Verify
  the project's authoring system before adding metadata or library entries.

## Responsibility Boundaries And Reuse

- Use MVC-inspired boundaries where useful: views render and collect input; models
  and pure selectors express data/rules; services own external I/O; existing contexts
  or controllers coordinate workflows. These are responsibilities, not mandatory files.
  Do not add a controller, global state, or domain infrastructure to a simple block.
- Reuse existing components, services, selectors, and cohesive utilities before adding
  logic. Extract shared behavior when a real caller or responsibility justifies it,
  not to create forwarding wrappers, generic base classes, or a framework.
- Keep dependencies directed toward reusable contracts and lower-level functions.
  Services and domain rules must not import consuming blocks. Pure selectors must
  not fetch, persist, or mutate shared state. Respect repository import boundaries.
- Coordinate independent components through established APIs/events rather than
  reaching into another block's DOM. Keep local UI state local; shared ownership and
  any cross-component layout coordinator must be explicit.
- Follow existing language and style conventions. Use meaningful domain names, small
  readable functions, and comments only for non-obvious intent. Document public and
  authoring contracts once; do not repeat implementations or maintain historical logs.

### Shared UI Components

- Place reusable views under `components/<name>/` with their JavaScript, stylesheet
  and UI-only contract together. Use `<name>.types.d.ts` for contract-only types:
  a same-named `.d.ts` can shadow the JavaScript implementation during checking.
  Update imports, strict-profile paths and protected baseline identities when moving
  implementations; retain integrity checks and do not leave forwarding wrappers.
- Components own internal markup, typography, media sizing, controls and responsive
  layout. Scope styles to a component root and reuse shared design tokens. Parents
  own collection layout, placement, spacing and orchestration. Any optional
  cross-component alignment contract must be explicit, with a working standalone default.
- Do not depend on a consuming block's selectors, ancestor grid tracks or inherited
  dimensions. Document shared design-system styles that consumers must load.
  Load component CSS from the consumer or standalone page, not globally to support
  copied markup. Components are ES modules, not individually decorated EDS blocks.
- Keep components independent of consuming blocks, application stores and business
  workflows. Accept prepared display inputs and callbacks; leave subscriptions,
  eligibility, financial calculations and business actions with existing owners.
- Preserve controlled updates, stable focused nodes and instance-local listeners.
  Provide idempotent connect/disconnect when lifecycle cleanup is required; release
  listeners and other owned resources without cancelling another consumer's work.
- Validate components on an isolated page without consumer CSS: multiple instances,
  supported presentations, narrow/wide layouts, media fallbacks, accessible controls,
  callbacks and cleanup. Also run consumer regressions; standalone success alone
  does not prove collection alignment or application integration.

### Named Events And Snapshot Subscriptions

- For shared transient coordination, reuse the independent
  [Event Bus factory](../../../scripts/events/event-bus.js). Keep application names,
  typed DTOs, runtime allowlists and the shared instance outside the generic factory.
  Do not couple the generic module to blocks, DOM utilities, stores or business services.
- Events are not a second store, persistence layer or replay mechanism. Retain
  snapshot-based initial rendering; deliberately migrate only selected notification
  concerns and remove their equivalent old paths to avoid duplicate rendering.
- Use minimal immutable plain-data payloads and opaque registration scope/trigger
  IDs instead of DOM nodes, callbacks, complete snapshots or personal/secret data.
  Publish facts once from their authoritative owner; register only implemented contracts.
- Own and dispose subscriptions through returned cleanup or an AbortSignal. Do not
  share callback ownership across independent instances or rely on duplicate registration.
  Preserve registration order, removal during delivery and repeated-decoration guards.
- Use delivery-context publication for causal follow-ups after awaits. Document
  queued delivery, cycle rejection and configured processing bounds; do not claim
  durable exactly-once behavior or universal detection of independent async roots.
  Handle publication errors explicitly and isolate subscriber/reporting failures.
- Commerce views use the existing domain-specific subscription coordinator and
  Order Context's live projection, not another financial implementation or generic
  observer framework. Keep workflow decisions synchronous, independent of queued
  render notifications. Rapid interactions read committed state rather than stale
  rendered values; focus cleanup must account for deferred removal without stealing
  focus from newer user activity.

## Configuration And External Integration

- Reuse canonical constants and configuration before defining values. Put meaningful
  shared fixed values and substantial fictional demonstration data in small domain
  constants modules; keep configurable behavior in configuration and authored content
  in DA.live. Keep simple implementation-specific literals local where clearer.
  Preserve nested immutability; avoid unnecessary constants files or abstractions.
  Never put actual credentials or sensitive customer data in frontend constants.
- Make genuinely variable content, presentation choices, and supported behavior
  configurable through validated authoring/configuration. Derive values from data
  when appropriate; retain ordinary presentation constants locally. Do not turn
  every literal into configuration or accept executable expressions.
- Put provider-specific URLs, payload mapping, and response validation behind an
  adapter/service. Components consume the application's validated contract, not raw
  provider fields. Preserve optional-data semantics and reject invalid required data.
- Inject replaceable I/O, clocks, or lifecycle dependencies where tests or actual
  integration choices need them. Prefer function/factory parameters; no dependency
  injection container or abstraction for every helper.
- Prefer `createElement`, `textContent`, and moving existing nodes. Never inject
  untrusted HTML through string interpolation; validate remote content and URLs.
- Preserve existing validation, persistence, security, and recovery contracts.
  Explain affected consumers and obtain scope approval before changing shared APIs.
- Avoid dependencies, frameworks, globals, and core-loader changes unless justified
  and approved. Never expose credentials in browser code.
- Where applicable, handle loading, success, empty, and error states independently;
  preserve useful content on failure, catch async failures, and provide recovery
  appropriate to the feature. Do not silently substitute stale or fabricated data.
  Static blocks need not fetch data or manufacture states.

## Asynchronous Ownership And Performance

- Associate async work with its originating instance/activation. After awaits, check
  ownership before publishing, rendering, focusing, navigating, or starting more work.
  Retired completions and finalizers must not overwrite newer state or request handles.
- Dispose subscriptions, observers, timers, listeners, and temporary waiters when their
  owner retires. Cancelled waits must settle safely. A consumer disconnect must not
  cancel shared work still required by others; coalesce equivalent active requests.
- Use bounded requests, validated response sizes, and explicit retry/freshness policies
  appropriate to the integration. Bound retained caches and rendered collections when
  data can grow; distinguish visible pagination from bounded acquisition/computation.
- Reuse reference guards or indexes where they remove demonstrated repeated work.
  Measure representative workloads before adding workers, virtualization, or caching
  infrastructure. Report observed performance separately from architectural readiness.

## Responsive Design And Accessibility

- Scope CSS to the block root; avoid global element selectors and styles leaking
  into adjacent blocks. Reuse existing design tokens, typography, and breakpoints.
- Use mobile-first or repository-consistent layouts. Check mobile, tablet, and desktop,
  long text, variable item counts, and zoom. Avoid fixed widths and horizontal page
  overflow; adapt grids, images, tables, and controls to available space. If a table
  needs scrolling, keep it in a labeled local scroll region rather than overflowing the page.
- Stabilize media/control dimensions to avoid layout shift. Keep controls usable
  when content wraps, and respect reduced-motion preferences for relevant animation.
- Prefer semantic HTML, logical headings, native buttons/links/form controls, and
  meaningful image alternatives (empty alt for genuinely decorative images).
- Provide accessible names/labels, sufficient contrast, visible focus, and full
  keyboard operation. Do not communicate meaning through color alone.
- Use ARIA only when native semantics are insufficient. Announce loading, error,
  empty, or result changes where useful without excessive live-region updates.
- Preserve or deliberately restore focus when updates replace interactive content;
  do not steal focus from another instance. Follow established accessible interaction
  patterns for complex widgets rather than improvising keyboard behavior.

## Testing And Validation

- Inspect existing test infrastructure before choosing a harness. Reuse tests and
  fixtures; do not assume Node supplies a DOM or install a framework without approval.
- Add focused tests for normal content, empty/malformed authoring, configuration,
  missing/broken media, failure/recovery, safe DOM handling, and interactions as applicable.
- Cover integration through real existing APIs, multiple instances, repeated decoration,
  and cleanup where relevant. Mock external boundaries rather than duplicating business logic.
- Type changed shared boundaries with existing JSDoc/contracts and strict checkers.
  Inspect transitive coverage before expanding it; do not weaken compiler settings,
  add broad casts, or suppress errors to make a check pass.
- Run affected tests and relevant existing regressions, especially for shared changes.
  Run applicable strict checks and targeted ESLint/Stylelint using repository commands.
  Escalate to full suites only when requested or justified by impact. Documentation-only
  changes need no runtime checks unless documentation validation is configured.
- Verify actual rendered authoring in the local EDS environment when available; a
  synthetic fixture alone does not prove published authoring or asset delivery works.
- Check desktop/tablet/mobile layouts, overflow, keyboard/focus behavior, accessible
  names, status announcements, and browser console/network errors. Use the existing
  browser tools or harness; distinguish expected error fixtures from real failures.
- Report checks not run, environment limitations, and remaining manual verification.

## Invocation

In Copilot Agent chat, invoke `/eds-block-development` and supply the block's
requirements, for example:

```text
/eds-block-development Create a notice-panel block with an optional heading,
rich-text body, and dismiss control. Content is authored locally; no remote data.
Inspect this repository, propose the authoring/files/tests, and wait for approval.
```

The same skill also supports requests to modify, debug, or review an existing block.