import { NextRequest, NextResponse } from "next/server";
import { afterEach, expect, test, vi } from "vitest";
import { jwtProxy } from "../templates/errors-and-auth/jwt-validate.ts";
import { withIdempotency } from "../templates/errors-and-auth/idempotency-middleware.ts";

const redis = vi.hoisted(() => ({ set: vi.fn(), eval: vi.fn() }));
vi.mock("ioredis", () => ({
  Redis: class {
    set = redis.set;
    eval = redis.eval;
  },
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

test("anonymous health checks discard caller-supplied identity", async () => {
  const fields = ["x-user-id", "x-user-claims", "x-actor-id", "x-agent-id", "x-client-id"];
  const response = await jwtProxy(
    new NextRequest("https://example.test/api/health", {
      headers: Object.fromEntries([...fields, "accept"].map((name) => [name, "from-client"])),
    }),
  );
  expect(response.headers.get("x-middleware-override-headers")).toBe("accept");
  expect(response.headers.get("x-middleware-request-accept")).toBe("from-client");
});

test("missing server configuration is not a rejected token", async () => {
  vi.stubEnv("EXPECTED_AUDIENCE", "");
  vi.stubEnv("EXPECTED_TOKEN_TYP", "at+jwt");
  const request = new NextRequest("https://example.test/api/data", {
    headers: { authorization: "Bearer test" },
  });
  await expect(jwtProxy(request)).rejects.toThrow("EXPECTED_AUDIENCE is not set");
});

function write(path, key) {
  return new NextRequest(`https://example.test/${path}`, {
    method: "POST",
    headers: { "Idempotency-Key": key },
    body: "{}",
  });
}

test("route and key boundaries cannot overlap", async () => {
  vi.stubEnv("REDIS_URL", "redis://example.test");
  redis.set.mockResolvedValue("OK");
  redis.eval.mockResolvedValue(1);
  const post = withIdempotency(async () => NextResponse.json({ ok: true }), {
    getPrincipalId: () => "customer",
  });
  await post(write("orders", "a:b"));
  await post(write("orders:a", "b"));
  expect(redis.set.mock.calls[0][0]).not.toEqual(redis.set.mock.calls[1][0]);
});

test.each([
  [1, 201],
  [0, 500],
])("completion checks ownership after a renewal timeout (owned=%i)", async (owned, status) => {
  vi.stubEnv("REDIS_URL", "redis://example.test");
  vi.useFakeTimers();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  redis.set.mockResolvedValue("OK");
  redis.eval.mockRejectedValueOnce(new Error("timeout")).mockResolvedValueOnce(owned);
  const post = withIdempotency(
    async () => {
      await vi.advanceTimersByTimeAsync(10_000);
      return NextResponse.json({ ok: true }, { status: 201 });
    },
    { getPrincipalId: () => "customer" },
  );
  const response = await post(write("orders", "abc"));
  expect(log).toHaveBeenCalled();
  expect(redis.eval).toHaveBeenCalledTimes(2);
  expect(response.status).toBe(status);
  expect(vi.getTimerCount()).toBe(0);
});

test("the stdio template accepts the advertised revision and searches its index", async () => {
  const { Client } = await import("@modelcontextprotocol/client");
  const { StdioClientTransport } = await import("@modelcontextprotocol/client/stdio");
  const client = new Client(
    { name: "stdio-test", version: "1.0.0" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["templates/mcp-and-api/mcp-server-ts-stdio.ts"],
        stderr: "pipe",
      }),
    );
    const search = async (query) =>
      client.callTool({ name: "search_docs", arguments: { query, limit: 1 } });
    expect((await search("no-such-guide")).structuredContent).toEqual({ results: [], total: 0 });
    const result = await search("design");
    expect(result.structuredContent.total).toBe(2);
    expect(result.structuredContent.results).toHaveLength(1);
    expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
  } finally {
    await client.close();
  }
});
