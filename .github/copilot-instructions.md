# Repository Instructions

This repository uses Adobe Edge Delivery Services (EDS), DA.live authoring,
vanilla JavaScript ES modules, HTML, and CSS. It also contains a Product Discovery
application; unrelated blocks do not inherit that application's architecture.

## Skill Routing

- Use [eds-block-development](skills/eds-block-development/SKILL.md) for any EDS
	block: requirements, repository inspection, authoring, implementation, and validation.
	For a new block, invoke `/eds-block-development` with its requirements; use its
	plan-and-approval workflow before implementing.
- Also use [product-discovery-development](skills/product-discovery-development/SKILL.md)
	only for catalogue, search/filter, comparison, recommendation, or other Product
	Discovery integration work. It supplements the generic skill rather than replacing it.
- Load other applicable skills when present. Do not apply domain-specific services,
	state, or business rules to unrelated work.

## Repository Rules

- Follow root `AGENTS.md` and nearby implementations. There is no build step;
	do not introduce a framework, build system, or dependency without approval.
- Keep block assets under `blocks/<block-name>/`. Put genuinely shared logic under
	`scripts/`, not in new cross-block imports; preserve the established fragment exception.
- `scripts/aem.js` is vendored: do not edit it. Page auto-blocking can transform
	authored markup before a decorator receives it.
- EDS configuration is managed at tools.aem.live; do not introduce retired
	`fstab.yaml`, `helix-query.yaml`, or `paths.json` configuration.
- Keep changes within the request. Preserve existing work and production data;
	explain the impact and obtain approval before expanding scope or changing contracts.
- Never expose credentials in client code. Treat remote data and authored URLs as
	untrusted, and do not invent domain data.
- Inspect available scripts and tests before running checks. Do not install tools
	implicitly; report actual results and any unavailable validation.
- Keep feature/authoring documentation current. All committed files may be served:
	respect `.hlxignore`, and never commit secrets or unintended test assets for delivery.