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

## Implementation And Integration

- Follow the repository's language, module, utility, and style conventions. Keep
  block-specific rendering local, with small helpers where they reduce complexity.
- Prefer `createElement`, `textContent`, and moving existing nodes. Never inject
  untrusted HTML through string interpolation; validate remote content and URLs.
- Inspect existing services, state, selectors, utilities, data models, and relevant
  block behavior only as needed. Reuse appropriate stable APIs; do not duplicate
  business logic or invent a particular shared architecture.
- Coordinate through established APIs/events rather than mutating another block's
  DOM. Respect repository cross-block import boundaries. Keep purely local UI state local.
- Do not create shared abstractions prematurely or change shared contracts merely
  for convenience. If a genuine requirement demands it, explain affected consumers,
  obtain necessary scope approval, and include regression tests for existing blocks.
- Avoid dependencies, frameworks, globals, and core-loader changes unless justified
  and approved. Never expose credentials in browser code.
- Where applicable, handle loading, success, empty, and error states independently;
  preserve useful content on failure, catch async failures, and provide recovery
  appropriate to the feature. Static blocks need not fetch data or manufacture states.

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
- Run affected tests and relevant existing regressions, especially for shared changes.
  Run targeted ESLint and Stylelint when configured, using repository-supported commands.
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