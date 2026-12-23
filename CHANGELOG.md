# Changelog

All notable changes to Agent Surface are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/), and this project adheres to [Semantic Versioning](https://semver.org/).

---

## [Unreleased]

### Added

- What the evidence says, a page that sorts the main recommendations into tested, mixed, little
  or no benefit, standards, and judgement. The home page, docs index and scorecard link to it
- Idempotency covers letting agents look up whether a write happened
- A test of the CLI guide on two agents, 120 runs on an ordinary CLI and a guided one, with
  the code and results in `experiments/cli-agent-test`
- CLI Design opens with a full guide to CLI design for AI agents: a direct answer, a table of
  what to provide and how to check it, a tested one-file example, and advice on CLI or MCP
- Public Readiness Scanners opens with a comparison table and which checker to use when
- `searchTitle` frontmatter, an optional page title for browser tabs, search results and
  share cards. The heading and sidebar label stay short
- ui-sdk: WebMCP covers component libraries that register their own tools (`snapshot`,
  `query`, `act`), Browser Agent Accessibility covers component state as the alternative to
  the accessibility tree, with the maintainers' benchmark, and Reference Links lists it

### Removed

- smolagents, Haystack, Aider, Inngest AgentKit and Letta from the tooling catalog, because
  few people use them
- `.skill.yaml`, an invented manifest format no installer reads. `.claude-plugin/plugin.json`
  drops its wrong `$schema` and its `skills` path, which escaped the plugin root

### Changed

- The scoring rubric, in the docs and the `surface` skill, gives points to the changes with
  evidence behind them. JSON-LD, Arazzo, NDJSON, JSON payload input, naming style and word
  counts are no longer scored. Scores from before 2026-12-23 can't be compared with later ones.
  The scorecard JSON format is unchanged
- The scorecard says that nobody has shown a higher score means agents do better work, and audit
  plans order fixes by evidence instead of starting with context files
- Raw Payload Input is now Flags and JSON Input, and recommends flags first. The CLI scale's
  second axis scores input without prompts instead of JSON payloads
- Structured Data says JSON-LD had no clear effect on AI citations. Tool Annotations says most
  MCP hosts don't ask for approval by default
- The calibration page's sample report is marked as invented and no longer names real companies
- WebMCP explains the draft's move to `window.toolManager` and keeps Chrome's documented API
  for working code. MCP Apps covers SDK 2.2.0, its WebMCP bridge, current client support and
  ChatGPT's new widget origins. AG-UI and A2UI are at 1.0, and MCP covers the Events extension
- Errors for agents, code execution, CLI Design, Agent Skills, AGENTS.md and Guardrails cite
  measured results from late 2026. Suggested steps in an error must be ones the caller can take
- Runtime UI Agent Bridge and the Pattern Studio demo move to ui-sdk `0.1.0-beta.26`: how
  steps report no change, which source an undo reports, and React-only benchmark figures.
  The demo now says when a staged change can't be put back
- The model list and every page, template and skill file that uses it move to the models
  current on 23 December 2026: Fable 5.2, Opus 5.6 and Sonnet 5.6; GPT-6.3 Astra and
  GPT-6.2 Sol; Gemini Carbon, Neon and Helium. The Voyage multimodal ID is corrected to
  `voyage-multimodal-3.5`, and example output limits leave room for always-on thinking
- Page titles put the subject first and the site name last, and say what each page answers.
  The home page's title, share card and structured data now carry one message, and the
  glossary, about and contact pages share with their own titles
- The site's own API errors now follow the guide: each problem `type` is a resolvable
  `/errors/<kind>` URL instead of `about:blank`, the duplicate `code`, `message` and `hint`
  members are gone, and a wrong method returns a 405 problem document with an `Allow` header.
  The MCP `get_page` error carries the same `type`
- CI runs typecheck, lint and the contract tests on every push and pull request
- Repositioned the site and skill around ADR 0002: Part 1 (the core guide) covers making an
  existing product agent-ready; Part 2 (the agent-building inventory) is a secondary,
  condensed reference for teams building their own agents. The `surface` skill's Guide,
  Audit, and Scaffold routes are now product-side and framework-neutral
- Dropped the Multi-Agent scoring dimension (11 → 10 dimensions) and renamed Data
  Retrievability to Retrievability, rescoped to the product side: search/retrieval APIs,
  retrieval contracts, and structured content, not an agent's own RAG pipeline
- Scaffold route no longer generates agent-internal architecture (agents, orchestration,
  memory, model routing, browser/sandbox tool access); it scaffolds agent surfaces (API, CLI,
  MCP, tool contracts, retrieval endpoints) and their evaluation harnesses. Browser/sandbox
  scaffolding is in scope only to build a harness that validates a surface
- Rewrote `README.md`, `skills/surface/SKILL.md`, and
  `skills/surface/references/scaffold-workflow.md` to match
- One CLI contract across the guide, skill and templates: bare data on stdout under `--json`
  (automatic when stdout is not a TTY), a structured error on stderr
  (`error`, `message`, `suggestions`, `failing_input`, optional `invalid_args` and `trace_id`),
  exit codes 0 to 5, and schema from `describe` or `--help --json`. Stray `--output json` and
  `--schema` wording is gone
- The `surface` skill is one file per dimension and runs the same way in Claude Code and
  Codex. The twenty Claude-only helper prompts in `skills/surface/agents/` are merged into
  their dimension references (each now has Rubric, Evidence to gather and Build sections) and
  deleted; `agents/` holds only `openai.yaml`. Delegation uses one brief and one result
  format in `references/audit-workflow.md`, with a `failed` status beside scored and
  not applicable
- Every file of the skill is served under `/skills/surface/`, so `SKILL.md`'s relative
  references resolve from its published URL
- One HTTP error shape across the guide, skill and templates: RFC 9457 plus `is_retriable`,
  `retry_after_ms`, `suggestions`, `doc_uri`, `trace_id`, `errors`, `next_operation` with
  `next_operation_args`, and `invalid_fields` as `{ field, reason, received?, expected? }`.
  Validation is 422 with type `/errors/validation-error`; the skill no longer shows a `code`
  member or `recovery_hint`
- The remote MCP server template is a web-standard `fetch` handler on the installed SDK with
  per-tool scope checks; the stdio template uses `serveStdio`
- `withIdempotency` takes a `getPrincipalId` resolver and requires `REDIS_URL`; templates throw
  at startup on missing configuration instead of falling back to `example.com`
- Templates are typechecked by `pnpm typecheck`, with the packages they import installed as
  dev dependencies
- The OpenTelemetry template uses `@opentelemetry/sdk-trace` 2.x with an explicit
  `AsyncLocalStorageContextManager`, in place of the deprecated `@opentelemetry/sdk-trace-node`

### Removed

- Five Mastra-flavoured skill references (`conventions.md`, `patterns.md`, `gotchas.md`,
  `house-style.md`, `workflow-composition.md`) and `model-routing.md`, plus
  `references/multi-agent.md` and the `agentic-patterns-writer`, `multi-agent-writer`, and
  `score-multi-agent` specialist prompts

### Fixed

- `/og/<slug>` no longer returns 500 for a slug containing `%`, and is cached
- `/api` returns the problem+json 404 and `/.md` the Markdown 404
- `/index.md` links to the guide pages; `/docs/agents/llms.txt` links are absolute
- MCP `get_page` accepts a URL with a trailing slash
- Docs search with `section=root` returns the docs index page
- A failed production build restores the parked `.env`
- Corrected a claim that the MCP specification encourages DPoP (RFC 9449); DPoP is a general
  OAuth mechanism, not part of the MCP authorization spec
- Corrected the CLAUDE.md/AGENTS.md relationship in Claude Code: by default Claude reads one
  or the other, not both, unless a `CLAUDE.md` imports the `AGENTS.md` or the **Project
  instructions** setting is changed

## [2.3.0] — 2026-08-27

### Added

- Canonical WebMCP guide covering the current `document.modelContext` Community Group draft, Chrome implementation status, security boundaries, remote-MCP distinction, and the separate `webmcp.dev` library
- Is Agentic coverage across the tooling catalog, scoring guidance, reference index, and distributable skill, including Agent Skills discovery v0.2, per-signal applicability, semantic capability validation, and an explicit outside-in-scan versus source-audit boundary
- August 2026 currency and relevance review (`docs/currency-review-2026-08-27.md`)

### Changed

- MCP guidance now targets the shipped `2026-07-28` revision and treats `2025-11-25` as compatibility-only; corrected Tasks extension methods and optional `server/discover`
- Google example default updated to Gemini 3.7 Flash; Anthropic Opus 4.1 retirement recorded as complete
- Compatible dependency ranges refreshed, including Next 16.3, React 19.2.8, Fumadocs 16.15, MCP SDK 1.30, Tailwind 4.3.3, and shadcn 4.19
- Confirmed stale external references migrated to current Promptfoo, LangGraph, Claude Code, Copilot, Bun, OpenAI, Google, and MCP destinations
- Agent Skills discovery now publishes canonical `skill-md` URLs with exact-byte SHA-256 digests, enforced by the docs integrity gate

### Fixed

- Removed dead A2A and MCP server-card `$schema` URLs instead of advertising schemas that no longer resolve
- Reverified the stale docs-coverage audit against the current Mastra topic map

## [2.2.0] — 2026-07-28

The July 2026 currency review: a full-repository audit and remediation on the day the MCP 2026-07-28 revision reached its scheduled final publication. Also closes out the reference-upgrade program that began 2026-07-06.

### Added

- MCP 2026-07-28 revision coverage across docs and the skill: stateless core, sessions removal, `server/discover`, `subscriptions/listen`, multi round-trip requests, Tasks and MCP Apps as official extensions, Roots/Sampling/Logging deprecations with migration paths, and the six authorization changes including the RFC 7591 DCR deprecation
- Eight ecosystem patterns: standing objectives (`runtime-boundaries/durable-execution`), signal providers (`cookbook/notification-to-conversation`, proactive-agents discipline), LSP inspection as a workspace surface (`agents/sandboxes-and-workspaces`), runtime Agent Skills consumption (`discovery/agent-skills`), Agent Client Protocol as a delegation interface (`protocols/acp`), OpenUI (`protocols/emerging-standards`), deterministic evaluation checks (`testing/metrics`), and in-framework messaging channels (`cookbook/external-app-routing`)
- Integrity gate extensions: model-ID drift check now scans `skills/surface/`; new server-card/package version-parity check; `docs:check` runs in `build` with freshness non-fatal (`--no-freshness`)
- Currency review briefing document (`docs/currency-review-2026-07-28-briefing.md`)
- Two writer agents: `tool-design-writer` and `multi-agent-writer` (`skills/surface/agents/`)
- Two templates: `errors-and-auth/rate-limit-headers.ts` and `tools-and-orchestration/memory-bank.ts`
- Template-path existence check in the docs-integrity script, so template references are verified in CI
- The 2026-07-06 reference-upgrade plan's workstream D (new 2026 coverage): agentic-ui session control and MCP Apps pages, `agents/sandboxes-and-workspaces`, `cookbook/code-execution` orchestration pattern, `testing/datasets-and-experiments`, procedural-memory guidance in `multi-agent/memory-patterns`, and Cloudflare Monetization Gateway coverage for x402 and crawler economics in `protocols/agentic-commerce`

### Changed

- Model roster refresh across docs, skill, and templates: Anthropic Opus 5 (2026-07-24), OpenAI GPT-5.6 family Sol/Terra/Luna (2026-07-09), Google Gemini 3.6 Flash (2026-07-21); ~100 stale model IDs replaced against the canonical list
- `robots-ai.txt` template now blocks training crawlers by default, matching the reference guidance and the site's own `robots.ts`, leads with a Content-Signal line, and keeps `.well-known/` discovery JSON crawlable
- Softened pricing claims in docs and skill references to ranges rather than point figures; corrected the OpenAI large-embedding price ($0.13/1M, not $0.02/1M)
- Version reconciliation: Arazzo 1.1.0, OAuth 2.1 draft-15, A2A v1.0.1, MCP TypeScript SDK 1.x (not "v2.x")
- AGENTS.md length guidance now carries two labeled numbers: <370-line audit tolerance vs ~150/<300 authoring target
- Legacy documentation URLs migrated: docs.anthropic.com → platform.claude.com / code.claude.com, sdk.vercel.ai → ai-sdk.dev, docs.cursor.sh → docs.cursor.com, tools.ietf.org → datatracker.ietf.org
- Re-pathed template references in the skill to match the kit layout under `templates/`
- Renamed the `readiness-auditing` discipline and de-orphaned it from the guide set
- Rewrote this changelog to reflect the project's actual history (see below)
- The 2026-07-06 reference-upgrade plan's workstreams B (currency sweep) and C (reorg + dedup): refreshed the tooling-catalog rows (`capability-map`, `frameworks-and-runtimes`, `browser-sandbox-and-integration`) and `discovery/well-known-endpoints` and `discovery/robots-txt` for July 2026

### Fixed

- SDK import paths in MCP templates verified against the installed package: `StreamableHTTPServerTransport` from `server/streamableHttp.js` (the previous `HttpServerTransport`/`server/http.js` never existed), `StdioServerTransport` from `server/stdio.js`, `InMemoryTransport` from package-root `inMemory.js`, `McpServer` in `mcp-server-public.ts`, and type imports from `types.js`
- Hardened the site's `/api/md` route against path traversal via a shared `src/lib/docs-fs.ts` helper
- Repaired phantom citations: the invented "toolpick" SDK docs page (now cites the real `filterActiveTools`), a fake `docs.anthropic.com/agents` URL, a mis-dated Simon Willison link, and the `claude.code.com` typo
- Removed the dead `AnimatedScorecard` component
- Wrong package name `@pinecone-client/web` → `@pinecone-database/pinecone`; unpublished `npm install -g agentsurface` instruction → `npx skills add`

---

## [2.1.0] — 2026-07-07

Site productionization and the first phase of the complete reference-upgrade program: a canonical model-ID list with CI enforcement, a `lastVerified` staleness system, and a July 2026 currency and coverage sweep across the docs, plus a homepage redesign and packaging alignment across the plugin surfaces.

### Added

- Agentic glossary with an animated card-to-overlay treatment
- Homepage redesign: navigation header, animated scorecard, agentic primitives section, theme switcher, author attribution
- Production-readiness essentials for agentsurface.dev: generated `llms.txt`, the `docs/surface` audit-history index, and full-content search shared by the search API and the MCP tool
- Canonical model-ID list (`reference-links/models.mdx`) with a model-ID integrity check in `scripts/check-docs-integrity.mjs`
- `lastVerified` frontmatter staleness enforcement and stamp rendering, applied across fast-decay pages (models, MCP, protocol statuses)

### Changed

- Aligned plugin version, naming, and install commands across `.claude-plugin/plugin.json`, `.skill.yaml`, and docs
- Refreshed framework and tooling references, and MCP/A2A/ACP protocol statuses, OTel/llms.txt/auth.md/Promptfoo statuses, and the Anthropic platform page to July 2026
- Reorganized docs to remove duplicate coverage: merged idempotency and dynamic-tool-selection into canonical homes, merged MCP auth/annotations/auto-generation into canonical homes, merged agent-extensions into `rfc-9457`, and split `emerging-standards`
- Aligned Node (`>=24.15.0`) and pnpm (`11.5.2`) versions across the workspace

### Fixed

- Formatter-stable ACP disambiguation callout
- pnpm v10 build-script allowlist (`esbuild`, `sharp`) and explicit dependencies (`zod`, `@radix-ui/react-scroll-area`) for Vercel builds

---

## [2.0.0] — 2026-04-19

Consolidated the two earlier skills (`agentify` and `agents`) into a single unified `surface` skill covering guide, audit, and scaffold workflows. Version `2.0.0` is recorded in both `.claude-plugin/plugin.json` and `.skill.yaml`.

### Added

- Unified `surface` skill (guide / audit / scaffold) replacing the separate `agentify` and `agents` skills
- Next.js + Fumadocs documentation site with 19 sections and 141 MDX pages under `src/content/docs/`
- 7 template kits under `templates/` (`cli-and-evals`, `cookbook`, `data-retrievability`, `discovery`, `errors-and-auth`, `mcp-and-api`, `tools-and-orchestration`) — 59 template files in total
- 11 scoring agents (`score-*`) and 10 writer agents under `skills/surface/agents/`
- 7 discipline guides under `disciplines/` (agentic patterns, evaluation, orchestration, proactive agents, readiness auditing, retrievability, tool design)
- Agent-discovery surfaces served by the site: an MCP server (`/mcp`), `llms.txt` and `llms-full.txt`, a served `AGENTS.md`, and `.well-known/` endpoints for agent-skills and MCP
- Agentic glossary with an animated card-to-overlay treatment
- Neutral design system applied across the homepage and docs

---

## [1.0.0] — 2026-04-17

Initial release as the `agentify` plugin: a Claude Code plugin with a cookbook, discipline guides, and agent scaffolding, plus a docs scaffold.
