/**
 * MCP Server (stdio) - Minimal canonical implementation
 *
 * Canonical spec: https://modelcontextprotocol.io/specification/2026-07-28
 * SDK: @modelcontextprotocol/server (v2, implements the 2026-07-28 spec)
 * Transport: stdio (local, single connection, trusted)
 * Authentication: OS-level (trust delegated to host process)
 *
 * 2026-07-28 dropped the initialize/notifications/initialized handshake and
 * the Mcp-Session-Id concept everywhere, including stdio - every request now
 * carries its own protocol version in `_meta`. Servers must implement
 * `server/discover` (McpServer answers it for you) so a client can probe
 * supported versions up front; clients may skip calling it. This example
 * rejects clients that open with the retired handshake.
 *
 * When to use:
 * - Local development and testing
 * - Desktop agent integrations (Claude Desktop, ChatGPT desktop)
 * - Deployment as npm package or script
 * - Scenarios where single connection is acceptable
 *
 * When NOT to use:
 * - Multi-client, multi-tenant scenarios → use Streamable HTTP instead
 * - Horizontally scaled services → use Streamable HTTP instead
 * - Remote agents across network boundaries → use Streamable HTTP instead
 *
 * Customization checklist:
 * ✓ Update server name and version
 * ✓ Add/remove tools in createServer()
 * ✓ Update resource URIs and MIME types in createServer()
 * ✓ Add prompts if needed
 * ✓ Set ISSUE_TRACKER_API_URL and CI_API_URL and replace the local document index
 * ✓ Add structured logging
 * ✓ Test with InMemoryTransport.createLinkedPair()
 */

import { setTimeout as sleep } from "node:timers/promises";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import type { ServerContext, TextContent } from "@modelcontextprotocol/server";
import { z } from "zod";

// ===== Structured Logging =====

class Logger {
  private readonly context: string;

  constructor(context: string) {
    this.context = context;
  }

  info(message: string, data?: Record<string, unknown>): void {
    console.error(
      JSON.stringify({
        context: this.context,
        level: "INFO",
        message,
        timestamp: new Date().toISOString(),
        ...(data && { data }),
      }),
    );
  }

  error(message: string, error?: Error, data?: Record<string, unknown>): void {
    console.error(
      JSON.stringify({
        context: this.context,
        error: error?.message,
        level: "ERROR",
        message,
        stack: error?.stack,
        timestamp: new Date().toISOString(),
        ...(data && { data }),
      }),
    );
  }
}

const logger = new Logger("mcp-server");

// ===== Input Schemas (Zod) =====

const searchDocsSchema = z.object({
  limit: z.number().int().min(1).max(50).default(10).describe("Maximum results to return"),
  query: z.string().trim().min(1).describe("Search term (any string)"),
});

const createIssueSchema = z.object({
  assignee: z.string().optional().describe("User ID of assignee (optional)"),
  description: z.string().describe("Detailed description of the issue"),
  priority: z
    .enum(["low", "medium", "high", "critical"])
    .default("medium")
    .describe("Issue priority level"),
  title: z.string().min(1).describe("Issue title"),
});

// Clients give up on a request after 60 seconds by default, so the wait is
// capped below that. A build that needs longer returns "still running" and the
// model calls again; use the tasks extension for anything it should not poll.
const waitForBuildSchema = z.object({
  build_id: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/)
    .describe("Build identifier"),
  timeout_seconds: z
    .number()
    .int()
    .min(5)
    .max(50)
    .default(45)
    .describe("Maximum seconds to wait, at most 50"),
});

// ===== Tool Handlers =====

// A small, local index. Replace these entries with your project's documentation.
const documents = [
  { title: "MCP server design", url: "https://agentsurface.dev/docs/mcp-servers" },
  { title: "Tool design", url: "https://agentsurface.dev/docs/tool-design" },
];
const searchDocsOutputSchema = z.object({
  results: z.array(z.object({ title: z.string(), url: z.string() })),
  total: z.number().int(),
});

async function handleSearchDocs(input: z.infer<typeof searchDocsSchema>) {
  const query = input.query.toLowerCase();
  const matches = documents.filter((doc) => doc.title.toLowerCase().includes(query));
  const payload = { results: matches.slice(0, input.limit), total: matches.length };
  return {
    content: [{ text: JSON.stringify(payload), type: "text" as const }],
    structuredContent: payload,
  };
}

/**
 * create_issue: Non-idempotent write tool
 *
 * Demonstrates:
 * - destructiveHint: false (it only adds; nothing is deleted or overwritten)
 * - idempotentHint: false (each call creates a new issue; only advertise
 *   idempotentHint: true if the handler really deduplicates repeat calls)
 * - Validation before execution
 * - RFC 9457-style error payload
 */
async function handleCreateIssue(input: z.infer<typeof createIssueSchema>): Promise<{
  content: TextContent[];
  isError?: boolean;
}> {
  logger.info("create_issue called", {
    priority: input.priority,
    title: input.title,
  });

  // Fail loudly until wired to a real issue tracker rather than fabricating an ID.
  if (!process.env.ISSUE_TRACKER_API_URL) {
    return {
      content: [
        {
          text: JSON.stringify({
            detail:
              "ISSUE_TRACKER_API_URL is not configured. Wire handleCreateIssue to your issue tracker before calling it.",
            is_retriable: false,
            status: 501,
            title: "Issue Tracker Not Configured",
            type: "https://api.example.com/errors/not-configured",
          }),
          type: "text",
        },
      ],
      isError: true,
    };
  }

  try {
    const res = await fetch(`${process.env.ISSUE_TRACKER_API_URL}/issues`, {
      body: JSON.stringify(input),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
    if (!res.ok) {
      throw new Error(`Tracker returned HTTP ${res.status}`);
    }
    const created = (await res.json()) as Record<string, unknown>;
    return {
      content: [{ text: JSON.stringify(created), type: "text" }],
    };
  } catch (error) {
    logger.error("create_issue failed", error as Error);
    return {
      content: [
        {
          type: "text",
          // The cause is in the log. Not retriable: the issue may have been created.
          text: JSON.stringify({
            type: "https://api.example.com/errors/internal-error",
            title: "Issue Creation Failed",
            status: 500,
            detail:
              "The issue tracker failed part-way. Check whether the issue exists before trying again.",
            is_retriable: false,
          }),
        },
      ],
      isError: true,
    };
  }
}

/**
 * wait_for_build: Long-running tool, hand-rolled polling loop
 *
 * This tool blocks inside the handler and polls with exponential backoff.
 * As of 2026-07-28, the spec-native way to model a long-running operation is
 * the io.modelcontextprotocol/tasks extension: a tool call returns a task
 * handle, the client polls it with tasks/get, and can push input with
 * tasks/update. Reach for that extension when a client needs to observe
 * progress or cancel independently; this in-handler loop is the simpler
 * option when the client is content to just wait for the final result.
 *
 * The loop stops as soon as the client cancels the request, so an abandoned
 * call does not keep polling the build system.
 */
async function handleWaitForBuild(
  input: z.infer<typeof waitForBuildSchema>,
  ctx: ServerContext,
): Promise<{
  content: TextContent[];
  isError?: boolean;
}> {
  logger.info("wait_for_build called", {
    build_id: input.build_id,
    timeout_seconds: input.timeout_seconds,
  });

  if (!process.env.CI_API_URL) {
    return {
      content: [
        {
          text: JSON.stringify({
            detail:
              "CI_API_URL is not configured. Wire handleWaitForBuild to your CI status endpoint before calling it.",
            is_retriable: false,
            status: 501,
            title: "CI Backend Not Configured",
            type: "https://api.example.com/errors/not-configured",
          }),
          type: "text",
        },
      ],
      isError: true,
    };
  }

  const timeout = AbortSignal.timeout(input.timeout_seconds * 1000);
  const signal = AbortSignal.any([ctx.mcpReq.signal, timeout]);
  const startTime = Date.now();
  const deadline = startTime + input.timeout_seconds * 1000;

  let pollCount = 0;
  let backoffMs = 500;

  try {
    while (Date.now() < deadline && !signal.aborted) {
      pollCount++;
      logger.info("build_poll", {
        build_id: input.build_id,
        elapsed_ms: Date.now() - startTime,
        poll_count: pollCount,
      });

      const res = await fetch(
        `${process.env.CI_API_URL}/builds/${encodeURIComponent(input.build_id)}`,
        {
          signal,
        },
      );
      if (!res.ok) {
        return {
          content: [
            {
              text: JSON.stringify({
                detail: `CI backend returned HTTP ${res.status} while polling ${input.build_id}.`,
                is_retriable: res.status >= 500 || res.status === 429,
                status: res.status,
                title: "Build Status Lookup Failed",
                type: "https://api.example.com/errors/ci-status-failed",
              }),
              type: "text",
            },
          ],
          isError: true,
        };
      }

      const build = z
        .object({
          status: z.enum(["queued", "pending", "in_progress", "running", "completed", "failed"]),
          artifacts: z.array(z.unknown()).optional(),
        })
        .parse(await res.json());
      if (build.status === "completed" || build.status === "failed") {
        return {
          content: [
            {
              text: JSON.stringify({
                artifacts: build.artifacts ?? [],
                build_id: input.build_id,
                duration_seconds: Math.round((Date.now() - startTime) / 1000),
                status: build.status,
              }),
              type: "text",
            },
          ],
          ...(build.status === "failed" ? { isError: true } : {}),
        };
      }

      // Wait, doubling each time (500ms, 1s, 2s ... capped at 10s), never past
      // the deadline, and wake at once if the client cancels.
      const waitMs = Math.min(backoffMs, deadline - Date.now());
      backoffMs = Math.min(backoffMs * 2, 10_000);
      await sleep(waitMs, undefined, { signal });
    }
  } catch (error) {
    if (!signal.aborted) {
      logger.error("build_poll failed", error as Error);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              type: "https://api.example.com/errors/ci-status-failed",
              status: 502,
              title: "Build status unavailable",
              detail: "The CI service did not return a usable build status.",
              is_retriable: true,
              suggestions: ["Call wait_for_build again with the same build_id."],
            }),
          },
        ],
        isError: true,
      };
    }
  }
  ctx.mcpReq.signal.throwIfAborted();

  // Still running: not a failure of the build, so say what to do next
  return {
    content: [
      {
        text: JSON.stringify({
          type: "https://api.example.com/errors/timeout",
          title: "Build status timed out",
          status: 504,
          detail: `No final status was received for build ${input.build_id} within ${input.timeout_seconds}s.`,
          is_retriable: true,
          suggestions: ["Call wait_for_build again with the same build_id."],
        }),
        type: "text",
      },
    ],
    isError: true,
  };
}

// ===== Server Factory =====

// `serveStdio` calls this once per connection.
// Tasks moved out of core into the io.modelcontextprotocol/tasks extension;
// declare it under `extensions` rather than a core `tasks` capability, and
// only when you actually implement tasks/get + tasks/update polling.
function createServer(): McpServer {
  const server = new McpServer({
    name: "example-agent-api",
    version: "1.0.0",
  });

  // ===== Tool Registration =====

  server.registerTool(
    "search_docs",
    {
      description:
        "Search documentation titles by keyword. Use to find a guide. Returns matching titles and URLs in index order, plus the total match count.",
      inputSchema: searchDocsSchema,
      outputSchema: searchDocsOutputSchema,
      annotations: {
        openWorldHint: false,
        readOnlyHint: true,
      },
    },
    handleSearchDocs,
  );

  server.registerTool(
    "create_issue",
    {
      description:
        "Create a new issue in the project tracker. Use when you need to report a bug, request a feature, or log a task. Do not use for general communication. Each call creates a new issue; issues cannot be edited through this server.",
      inputSchema: createIssueSchema,
      annotations: {
        destructiveHint: false,
        idempotentHint: false,
        readOnlyHint: false,
      },
    },
    handleCreateIssue,
  );

  server.registerTool(
    "wait_for_build",
    {
      description:
        "Poll and wait for a CI/CD build to complete. Use when you need to monitor long-running build processes. Returns build status, duration, and artifact URLs. Blocks until completion or timeout (at most 50 seconds); on timeout, call it again with the same build_id. This tool polls internally rather than using the io.modelcontextprotocol/tasks extension - reach for that extension instead when a client should be able to check progress independently.",
      inputSchema: waitForBuildSchema,
      annotations: {
        openWorldHint: true,
        readOnlyHint: true,
      },
    },
    handleWaitForBuild,
  );

  // ===== Resource Handlers =====

  /**
   * Resources: Static data exposed via stable URIs.
   * Agents can query these without tool invocation.
   */
  server.registerResource(
    "api-docs",
    "config://api-docs",
    { description: "API Documentation Overview", mimeType: "text/markdown" },
    async () => {
      const docs = `# API Documentation

## Tools

### search_docs
Search project documentation.

### create_issue
Create a new issue.

### wait_for_build
Monitor CI/CD builds.

## Resources

- config://api-docs - this document
- config://schemas - JSON Schema definitions

## Prompts

- analyze_thread - analyze a discussion thread

See https://modelcontextprotocol.io/specification/2026-07-28 for spec details.
`;

      return {
        contents: [
          {
            mimeType: "text/markdown",
            text: docs,
            uri: "config://api-docs",
          },
        ],
      };
    },
  );

  server.registerResource(
    "schemas",
    "config://schemas",
    { description: "Tool input schemas (JSON Schema)", mimeType: "application/json" },
    async () => {
      // Generated from the Zod schemas the tools validate with, so they cannot drift
      const schemas = {
        CreateIssueInput: z.toJSONSchema(createIssueSchema),
        SearchDocsInput: z.toJSONSchema(searchDocsSchema),
        WaitForBuildInput: z.toJSONSchema(waitForBuildSchema),
      };

      return {
        contents: [
          {
            mimeType: "application/json",
            text: JSON.stringify(schemas, null, 2),
            uri: "config://schemas",
          },
        ],
      };
    },
  );

  // ===== Prompt Handlers =====

  /**
   * Prompts: Re-usable workflow templates parameterized by client.
   */
  server.registerPrompt(
    "analyze_thread",
    {
      description:
        "Analyze a discussion thread for sentiment, consensus, and action items. Use when you need to summarize multi-person conversations.",
      argsSchema: z.object({
        max_messages: z.string().optional().describe("Maximum messages to analyze (default 100)"),
        thread_id: z.string().describe("The unique identifier of the thread"),
      }),
    },
    async (args) => ({
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: `Analyze thread ${args.thread_id} (up to ${args.max_messages ?? "100"} messages) for: 1) overall sentiment, 2) consensus points, 3) open action items, 4) key blockers. Format as markdown with sections.`,
          },
        },
      ],
    }),
  );

  return server;
}

// ===== Connection & Transport =====

serveStdio(createServer, {
  legacy: "reject",
  onerror: (error) => {
    logger.error("server error", error);
  },
});
logger.info("serving on stdio");
