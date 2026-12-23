# Tool Design

Dimension 7: the quality of tool definitions an agent chooses between and
calls, in any framework.

## Contents

- Rubric
- Evidence to gather
- Build: inventory, names, descriptions, schemas, output, shape, annotations,
  curation, adapters
- Provider gotchas
- Templates

## Rubric

- **0**: Functions with no tool schema or description (no `registerTool`,
  `tool()`, `createTool()`, `@tool`).
- **1**: Schemas exist but it isn't clear what each tool is for, or allowed
  values and limits are only in prose or examples.
- **2**: Descriptions that say plainly what the tool does and when to use it;
  every allowed value and limit in the schema; distinct, consistent names, with
  a choosing rule for similar tools; a small active set loaded per turn (about
  10 or fewer, or dynamic discovery for large catalogs).
- **3**: Level 2 plus described return values, output trimmed for the model
  (`toModelOutput` or the equivalent), annotations, confirmation enforced
  outside the model for actions that can't be undone, and dynamic selection or
  `search → inspect versioned schema → invoke` discovery for large sets
  (`activeTools`, tool search, rediscovery on schema mismatch).

Not scored: `verb_noun` names, examples on every parameter, a description on
fields that explain themselves, one definition shared across frameworks. Longer
descriptions raised success about 6 points but took 67% more steps and made one
case in six worse (arXiv 2602.14878), so don't score by word count.

## Evidence to gather

- Definitions: MCP `registerTool` (v1 `server.tool`), AI SDK `tools: {}`, OpenAI
  Agents `tool()`, Mastra `createTool()`, LangChain, Gemini
  `functionDeclarations`.
- Whether each description states a purpose; sibling tools without a stated
  choosing rule.
- Values the handler rejects that the schema allows; `additionalProperties:
false` where strict mode is on.
- Responses: bare IDs with no lookup tool, unbounded lists, missing
  `next_cursor`/`has_more`.
- Tool count per agent context.

## Build

Create or improve the tool in the project's chosen framework, editing existing
definitions in place. Add MCP exposure only when asked. Done when every tool in
the inventory meets each part below and a routing test (testing.md) selects the
right tool with the right arguments on representative tasks.

**Inventory first.** List every registration site with its name, description
word count, undescribed fields, annotations and response shape. That list is
the work.

**Names.** Lowercase `snake_case`: a verb and the noun a user would say
(`find_palette_ideas`, `add_samples_to_cart`). This is the house convention;
MCP allows other casings and some model adapters are stricter. Namespace only
when the agent must tell real services or destinations apart, not to mirror a
backend. Keep provider abbreviations, cache choices and connectivity checks out
of tool names unless managing them is the agent's job. Use a `search_` prefix
for queries and `create_`, `update_` or `delete_` for mutations. Rename registration keys and every
executable reference together. Canonical:
https://agentsurface.dev/docs/tool-design/naming-and-descriptions.

**Descriptions.** Lead with what it does and when to use
it, then what to use instead, then preconditions and side effects (auth,
limits, mutations, pagination). 30 words suits a simple tool and 200 is the
house ceiling; add words only where they carry guidance. For near-siblings,
state the choosing rule in each ("to create an issue use `create_issue`").
Descriptions are sent with every request, so link longer documentation with a
`doc_uri` rather than inlining it.

**Schemas.** One or two levels of nesting at most (house advice; OpenAI strict
allows 10 levels and 5,000 properties). Fields described
wherever the name and type leave doubt, and bounds or a format (`uuid`, `email`, `date-time`, `uri`) where one
applies. Enums wherever the server enforces a closed set, with meanings
(`low=cosmetic, critical=outage`). Reject unknown properties. The same name
for the same thing everywhere (`user_id`, never `userId` in one tool).

**Output.** Names alongside IDs, so the agent needn't look each one up. Paginate
by default with `next_cursor`/`has_more`; offer `response_format: concise |
detailed` on heavy reads. Compress large results into a summary plus
structured refs (the AI SDK's `toModelOutput`; elsewhere do it in the tool
result). Errors are returned, not thrown, with `is_retriable` false for
validation failures (error-handling.md).

**Shape.** Prefer one `upsert` over create-plus-update, keyed by a stable
identity (a natural key or a client-supplied ID) so a retry addresses the same
entity; without that key it isn't idempotent. Add a batch variant of a tool
agents call five or more times per task.

**Annotations** (MCP): a create deduplicated by a client `request_id` is
`readOnlyHint: false, destructiveHint: false, idempotentHint: true`; without
the dedup key it isn't idempotent. Rules are in mcp-servers.md. Annotations are
hints, never authorization.

**Curation.** Under about 10 tools per agent context. Past about 20 (a house
review threshold, not a limit), consolidate near-duplicates, split contexts or
gate by permission, test routing on representative tasks, and load definitions
on demand (`activeTools`, tool search).

**One definition, many adapters.** Keep name, description, Zod schema, output
schema and handler in a neutral registry and emit adapters: MCP
`registerTool(name, { description, inputSchema, outputSchema, annotations })`
returning `structuredContent`; AI SDK `tool({ description, inputSchema,
execute })` in a record keyed by name; OpenAI Agents `tool({ name, description,
parameters, execute })`.

## Provider gotchas

- **OpenAI strict mode** is on by default in the Agents SDK. Every property must
  be in `required`, so `.default()` and `.optional()` fields need a strict
  variant with `.nullable()` (or `strict: false` and validation in `execute`).
  It rejects root-level `anyOf` and unbounded `any`; nested `anyOf` is fine. A
  new schema can add first-request latency, so reuse identical schemas. GPT-6
  tool calling needs the Responses API; the open-source Agents SDK is not the
  OpenAI Agents API (public beta since 2026-09-10).
- **Claude strict tool use** is per tool and allows genuinely optional
  properties, but a request caps at 20 strict tools, 24 optional parameters and
  16 union-typed parameters across strict schemas, with a 180 s compile timeout.
  Spend strictness where a malformed call is costly.
- **Claude forced tool choice:** Opus 5.6, Sonnet 5.6 and Fable 5.2 reject
  `tool_choice` `any` and `tool` with a 400; use `auto` with `strict: true` or
  structured outputs.
- **Claude API version `2026-10-21`** (the default in the new major SDKs)
  removes `temperature`, `top_p` and `top_k`; sending them is a 400.
- **Claude capabilities** come from the Models API, not model names:
  `capabilities.server_tools.code_execution` for the server tool, top-level
  `capabilities.code_execution` for programmatic calling of the request's other
  tools.
- **Tool search** (`defer_loading: true`; `deferLoading` and `toolSearchTool()`
  in OpenAI Agents JS) loads only matching definitions, and only loaded ones
  cost tokens. MCP itself has no lazy loading: `tools/list` returns everything.
  Claude inline tool definitions (beta `inline-tools-2026-09-15`) add a tool
  mid-conversation without breaking the cache.
- **Programmatic tool calling** (Claude `code_execution_20260120` or later with
  `allowed_callers`; OpenAI Agents JS `programmaticToolCallingTool()` with
  `allowedCallers`) keeps intermediate results out of context.
- **Gemini** takes an OpenAPI subset (`parameters`) or raw JSON Schema
  (`parametersJsonSchema`), never both; very large or deep schemas are
  rejected. Don't copy OpenAI's strict rules into a Gemini adapter. Return
  function-call parts with their thought signatures unchanged.
- **Zod to JSON Schema:** Zod 4's `z.toJSONSchema()`. `zod-to-json-schema` is
  unmaintained and Zod 3 only.

## Templates

- `templates/tools/tool-definition.ts` (shared schema with MCP, AI SDK and
  OpenAI Agents adapters)
- `templates/tools/tool-registry.ts`
