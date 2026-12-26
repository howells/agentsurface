/**
 * Idempotency for Next.js route handlers via the Idempotency-Key header + Redis
 * Draft: https://datatracker.ietf.org/doc/draft-ietf-httpapi-idempotency-key-header/ (-08, active, not an RFC)
 * Reference implementation: https://stripe.com/docs/api/idempotent_requests
 * Use: Deduplicate POST/PATCH/PUT/DELETE requests so agents can safely retry
 *
 * What makes this safe, not just cached:
 * - The key is reserved atomically (SET NX) before the handler runs, so two
 *   concurrent requests with the same key cannot both execute
 * - Keys are namespaced by authenticated principal and route, so one client
 *   can never replay another client's cached response. The principal comes from
 *   a resolver you pass in, backed by verified auth, never from a request header
 *   the client controls
 * - The query string and body are fingerprinted; a reused key with a different
 *   request is rejected with 422, and a duplicate that arrives mid-flight gets 409
 * - The in-flight reservation is a lease owned by one request and renewed while
 *   the handler runs, so a slow handler cannot be overlapped by a retry. Only the
 *   owner can record the outcome (a fenced compare-and-set)
 * - Outcomes are recorded, failures included, so a retry never turns a
 *   permanent error into a different result. A thrown error is logged and
 *   recorded as an unknown outcome, because effects may already have happened.
 *   A handler that knows nothing happened (for example, pre-write validation
 *   failure or an ingress 429 before any side effect) can release the key
 *   explicitly with releaseIdempotencyKey(). Do not auto-release on 503/5xx
 *   after a handler has started executing, because a downstream write may
 *   already have committed
 * - Replays return the original status, headers and body bytes, JSON or not,
 *   marked with `Idempotency-Replayed: true`. Reauthorize the caller against
 *   the current tenant, principal and operation before serving any replay
 * - Limitation: a Redis lease guards overlapping HTTP requests, not a crash
 *   between committing a write and storing the Redis entry. For local DB
 *   writes, store the idempotency row in the same DB transaction; for external
 *   writes, persist an operation record and forward a stable downstream
 *   idempotency key with reconciliation on unknown outcomes
 *
 * <CUSTOMISE>
 * - Set IDEMPOTENCY_TTL_SECONDS to your published retention window (24h is common)
 * - Pass getPrincipalId, resolving the caller (tenant + actor) from verified
 *   auth and authorization checks. Run auth + authz before this wrapper so
 *   revoked principals cannot read replayed responses
 * - Set REDIS_URL
 * </CUSTOMISE>
 */

import { createHash, randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { Redis } from "ioredis";

const IDEMPOTENCY_TTL_SECONDS = 86_400; // published retention window
const LEASE_RENEW_MS = 10_000; // keep ownership refreshed while executing
const IDEMPOTENCY_KEY_HEADER = "idempotency-key";
const IDEMPOTENCY_REPLAY_HEADER = "Idempotency-Replayed";
const RELEASE_HEADER = "x-idempotency-release"; // internal; stripped before responding

let redis: Redis | null = null;

function getRedisClient(): Redis {
  if (!redis) {
    const url = process.env.REDIS_URL;
    if (!url) {
      throw new Error("REDIS_URL is not set; idempotency needs a Redis connection string");
    }
    redis = new Redis(url, { retryStrategy: (times) => Math.min(times * 50, 2000) });
  }
  return redis;
}

/**
 * Authenticates AND authorizes the caller for this route before any replay
 * lookup, then returns a stable tenant-and-actor principal key (never from a
 * client-controlled header). Throw or reject on auth/authz failure so a
 * revoked or unauthorized caller cannot read a replayed response.
 */
export type PrincipalResolver = (req: NextRequest) => string | Promise<string>;

type IdempotencyEntry =
  | { state: "in_flight"; fingerprint: string; owner: string }
  | {
      state: "done";
      fingerprint: string;
      status: number;
      headers: Record<string, string>;
      bodyBase64: string;
    };

/**
 * Fenced writes: each script acts only while the stored entry is still the
 * in-flight lease owned by ARGV[1]. A request whose lease expired (and was
 * taken over) can no longer renew it or overwrite the new owner's result.
 */
const OWNED_BY = `
  local raw = redis.call("GET", KEYS[1])
  if not raw then return 0 end
  local entry = cjson.decode(raw)
  if entry.state ~= "in_flight" or entry.owner ~= ARGV[1] then return 0 end
`;
const RENEW_SCRIPT = `${OWNED_BY} return redis.call("PEXPIRE", KEYS[1], ARGV[2])`;
const COMPLETE_SCRIPT = `${OWNED_BY} redis.call("SET", KEYS[1], ARGV[2], "EX", ARGV[3]) return 1`;
const RELEASE_SCRIPT = `${OWNED_BY} return redis.call("DEL", KEYS[1])`;

/**
 * Call from a handler when the request certainly had no effect (for example,
 * validation failed before any write, or an upstream refused the call). The
 * wrapper then releases the key so a retry with the same key runs again,
 * instead of replaying this response.
 */
export function releaseIdempotencyKey(response: NextResponse): NextResponse {
  response.headers.set(RELEASE_HEADER, "1");
  return response;
}

/**
 * The draft defines the header as a Structured Fields string ("..."); many
 * providers also accept unquoted values, so accept both.
 */
function parseIdempotencyKey(raw: string | null): string | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  const unquoted =
    trimmed.startsWith('"') && trimmed.endsWith('"') ? trimmed.slice(1, -1) : trimmed;
  return unquoted.length > 0 ? unquoted : null;
}

function problem(status: number, type: string, title: string, detail: string, retriable: boolean) {
  return NextResponse.json(
    { detail, is_retriable: retriable, status, title, type },
    { headers: { "Content-Type": "application/problem+json" }, status },
  );
}

async function serializeResponse(response: NextResponse) {
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    if (key !== "content-encoding" && key !== "content-length" && key !== RELEASE_HEADER) {
      headers[key] = value;
    }
  });

  // Store raw bytes so non-JSON bodies (text, CSV, binary) replay exactly
  const bodyBase64 = Buffer.from(await response.clone().arrayBuffer()).toString("base64");

  return { bodyBase64, headers, status: response.status };
}

/** Statuses whose responses must not carry a body; `new Response(body, { status })` throws for them. */
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

function replayResponse(entry: Extract<IdempotencyEntry, { state: "done" }>): NextResponse {
  const body = NULL_BODY_STATUSES.has(entry.status)
    ? null
    : Buffer.from(entry.bodyBase64, "base64");
  const response = new NextResponse(body, {
    headers: entry.headers,
    status: entry.status,
  });
  response.headers.set(IDEMPOTENCY_REPLAY_HEADER, "true");
  return response;
}

function unknownOutcome(): NextResponse {
  return problem(
    500,
    "https://api.example.com/errors/outcome-unknown",
    "Outcome unknown",
    "The request failed part-way and may have taken effect. Check the resource's state before sending a new request with a new Idempotency-Key.",
    false,
  );
}

/**
 * HOF wrapper for route handlers with built-in idempotency
 *
 * Usage:
 * ```typescript
 * export const POST = withIdempotency(
 *   async (req: NextRequest) => {
 *     const body = await req.json();
 *     const result = await createResource(body);
 *     return NextResponse.json(result, { status: 201 });
 *   },
 *   {
 *     getPrincipalId: async (req) => {
 *       const claims = await verifyAccessToken(req);
 *       // Enforce current operation authorization BEFORE any replay lookup
 *       await assertAuthorized(claims, "resources:create");
 *       return JSON.stringify([claims.tenant_id, claims.sub]);
 *     },
 *   },
 * );
 * ```
 */
export function withIdempotency(
  handler: (req: NextRequest) => Promise<NextResponse>,
  options: { getPrincipalId: PrincipalResolver },
): (req: NextRequest) => Promise<NextResponse> {
  return async (req: NextRequest) => {
    if (!["POST", "PATCH", "PUT", "DELETE"].includes(req.method)) {
      return await handler(req);
    }

    const idempotencyKey = parseIdempotencyKey(req.headers.get(IDEMPOTENCY_KEY_HEADER));
    if (!idempotencyKey) {
      return problem(
        400,
        "https://api.example.com/errors/missing-idempotency-key",
        "Missing Idempotency Key",
        `The Idempotency-Key header is required for ${req.method} requests`,
        false,
      );
    }

    const route = `${req.method} ${req.nextUrl.pathname}`;
    const principal = await options.getPrincipalId(req);
    if (!principal.trim()) {
      throw new Error("An authenticated principal is required for idempotency");
    }
    const cacheKey = `idempotency:${JSON.stringify([principal, route, idempotencyKey])}`;
    const rawBody = new Uint8Array(await req.clone().arrayBuffer());
    // Fingerprint query string, effective mutation mode, preconditions, and body so
    // ?dry_run=true, Validate-Only: true, or a different If-Match cannot replay a real write.
    const validateOnly = req.headers.get("validate-only") ?? "";
    const ifMatch = req.headers.get("if-match") ?? "";
    const fingerprint = createHash("sha256")
      .update(req.nextUrl.search)
      .update("\n")
      .update(validateOnly)
      .update("\n")
      .update(ifMatch)
      .update("\n")
      .update(rawBody)
      .digest("hex");
    const client = getRedisClient();
    const owner = randomUUID();

    // Atomically reserve the key for the full retention window rather than a short
    // disappearing TTL, so an expired/crashed worker can never silently vanish and admit
    // a duplicate write. Pair with DB transaction fencing or a stable downstream key.
    const reserved = await client.set(
      cacheKey,
      JSON.stringify({ fingerprint, owner, state: "in_flight" } satisfies IdempotencyEntry),
      "EX",
      IDEMPOTENCY_TTL_SECONDS,
      "NX",
    );

    if (reserved !== "OK") {
      const existing = await client.get(cacheKey);
      const entry = existing ? (JSON.parse(existing) as IdempotencyEntry) : null;

      if (entry && entry.fingerprint !== fingerprint) {
        return problem(
          422,
          "https://api.example.com/errors/idempotency-key-reused",
          "Idempotency key reused",
          "This Idempotency-Key was already used with a different query string, mode, precondition, or request body",
          false,
        );
      }
      if (!entry || entry.state === "in_flight") {
        return problem(
          409,
          "https://api.example.com/errors/request-in-progress",
          "Request in progress",
          "A request with this Idempotency-Key is still in flight or left unresolved after a crash. Reconcile resource state before retrying with a new key.",
          true,
        );
      }
      return replayResponse(entry);
    }

    // Keep the reservation timestamp refreshed while the handler and finalization run
    // The final compare-and-set checks ownership even if a renewal request timed out.
    const renewal = setInterval(() => {
      client
        .eval(RENEW_SCRIPT, 1, cacheKey, owner, String(IDEMPOTENCY_TTL_SECONDS * 1000))
        .then((res) => {
          if (res !== 1) {
            console.error(`idempotency ownership lost during renewal for ${cacheKey}`);
          }
        })
        .catch((error: unknown) => {
          console.error(`idempotency lease renewal failed for ${cacheKey}`, error);
        });
    }, LEASE_RENEW_MS);

    try {
      let response: NextResponse;
      try {
        response = await handler(req);
      } catch (error) {
        // Effects may already have happened, so do not release the key: record an
        // unknown outcome that retries with this key replay.
        console.error(`handler threw under idempotency key ${cacheKey}`, error);
        response = unknownOutcome();
      }

      // Only release the key when the handler explicitly certifies that no side
      // effect occurred (via releaseIdempotencyKey). Never auto-release on 503/5xx
      // because a downstream write may have committed before the error returned.
      if (response.headers.get(RELEASE_HEADER)) {
        response.headers.delete(RELEASE_HEADER);
        try {
          await client.eval(RELEASE_SCRIPT, 1, cacheKey, owner);
        } catch (error) {
          // Handler certified no side effect occurred; log the cleanup error rather
          // than letting a Redis outage mask the handler's clean pre-write error.
          console.error(`idempotency key release failed for ${cacheKey}`, error);
        }
        return response;
      }

      // Record every outcome, failures included, so a retry gets the same answer
      try {
        const entry: IdempotencyEntry = {
          fingerprint,
          state: "done",
          ...(await serializeResponse(response)),
        };
        const recorded = await client.eval(
          COMPLETE_SCRIPT,
          1,
          cacheKey,
          owner,
          JSON.stringify(entry),
          String(IDEMPOTENCY_TTL_SECONDS),
        );
        if (recorded !== 1) {
          console.error(`idempotency ownership lost before finalization for ${cacheKey}`);
          return unknownOutcome();
        }
      } catch (error) {
        // Finalization failed after the handler ran; fail closed with outcome-unknown.
        console.error(`idempotency finalization failed for ${cacheKey}`, error);
        return unknownOutcome();
      }

      return response;
    } finally {
      clearInterval(renewal);
    }
  };
}

/**
 * Why idempotency matters for agents:
 *
 * Agents may retry requests due to:
 * - Network timeouts
 * - Rate limiting (429)
 * - Transient server errors (5xx)
 *
 * Without idempotency, a single user request could result in:
 * - Duplicate charge on a payment API
 * - Duplicate user account
 * - Duplicate task or message
 *
 * Idempotency-Key ensures: same key + same request → same response, for as long
 * as the published retention window. Once a key expires, it may execute again.
 *
 * Agent usage:
 * 1. Agent generates a random key once per logical operation: `crypto.randomUUID()`
 * 2. Includes it on every attempt: `headers: { 'Idempotency-Key': `"${key}"` }`
 * 3. On 409, 429 or 503, waits and retries with the same key
 * 4. On 422, checks the original request and outcome before starting a different operation
 * 5. On an outcome-unknown 500, checks the resource's state before deciding
 *    whether to send the operation again under a new key
 */
