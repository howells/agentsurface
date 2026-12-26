/**
 * JWT validation using jose v6 + JWKS caching
 * Canonical spec: https://datatracker.ietf.org/doc/html/rfc7519
 * Use: Validate access tokens from OAuth 2.0 or OIDC providers
 *
 * <CUSTOMISE>
 * - Set JWKS_URI, EXPECTED_ISSUER and EXPECTED_AUDIENCE to your IdP
 * - Configure the algorithm allowlist per your security posture
 * - The default token type is `at+jwt` (RFC 9068). Check your issuer’s profile.
 * </CUSTOMISE>
 */

import { errors, jwtVerify, createRemoteJWKSet } from "jose";
import type { JWTPayload } from "jose";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

/**
 * JWT claims with agent-specific fields
 */
interface ActorClaim {
  sub: string;
  act?: ActorClaim;
}

interface AgentJWTPayload extends JWTPayload {
  iss: string; // issuer
  aud: string | string[]; // audience
  exp: number; // expiry (UNIX timestamp)
  nbf?: number; // not before
  iat?: number; // issued at
  sub: string; // subject (user ID)
  azp?: string; // authorized party (OAuth client ID, not a delegated actor)
  act?: ActorClaim; // RFC 8693 delegation chain
  cnf?: {
    jkt?: string; // RFC 9449 DPoP key thumbprint; Bearer endpoints must reject tokens carrying this
  };
  scope?: string; // space-separated scopes
}

/**
 * JWT validator. createRemoteJWKSet fetches, caches and refreshes the key set
 * itself, so one instance is kept for the life of the validator.
 */
export class JWTValidator {
  private readonly expectedIssuer: string;
  private readonly expectedAudience: string | string[];
  private readonly expectedTyp: string | null;
  private readonly allowedAlgorithms: string[];
  private readonly jwks: ReturnType<typeof createRemoteJWKSet>;

  constructor(opts: {
    jwksUri: string;
    expectedIssuer: string;
    expectedAudience: string | string[];
    /** Defaults to RFC 9068 `"at+jwt"`. Pass `null` only if your IdP omits `typ`. */
    expectedTyp?: string | null;
    allowedAlgorithms?: string[];
  }) {
    this.expectedIssuer = opts.expectedIssuer;
    this.expectedAudience = opts.expectedAudience;
    if (
      opts.expectedTyp !== undefined &&
      opts.expectedTyp !== null &&
      opts.expectedTyp.trim().length === 0
    ) {
      throw new Error(
        "expectedTyp must be a non-empty string, or pass null explicitly to disable typ validation",
      );
    }
    this.expectedTyp = opts.expectedTyp === undefined ? "at+jwt" : opts.expectedTyp;
    this.allowedAlgorithms = opts.allowedAlgorithms ?? ["RS256", "ES256"];
    this.jwks = createRemoteJWKSet(new URL(opts.jwksUri));
  }

  /**
   * Validate a Bearer JWT. jwtVerify checks the signature, the algorithm
   * allowlist, `iss`, `aud`, `exp`, `nbf`, and optional `typ`. Rejects
   * sender-constrained (`cnf.jkt`) tokens on the Bearer path per RFC 9449 §7.2
   * so a DPoP-bound token cannot be downgraded to Bearer.
   */
  async validateToken(token: string): Promise<AgentJWTPayload> {
    const { payload } = await jwtVerify(token, this.jwks, {
      algorithms: this.allowedAlgorithms,
      audience: this.expectedAudience,
      issuer: this.expectedIssuer,
      requiredClaims: ["sub", "exp"],
      ...(this.expectedTyp !== null ? { typ: this.expectedTyp } : {}),
    });
    const claims = payload as AgentJWTPayload;
    if (typeof claims.sub !== "string" || claims.sub.length === 0) {
      throw new errors.JWTInvalid("Access token is missing a non-empty sub claim");
    }
    if (claims.cnf?.jkt) {
      throw new errors.JWTInvalid(
        "DPoP-bound access token cannot be presented with the Bearer scheme",
      );
    }
    return claims;
  }
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set`);
  }
  return value;
}

/**
 * Singleton validator instance, configured from JWKS_URI, EXPECTED_ISSUER and
 * EXPECTED_AUDIENCE. Defaults `expectedTyp` to RFC 9068 `"at+jwt"`. Set
 * EXPECTED_TOKEN_TYP to a non-empty string if your IdP uses another `typ`;
 * an empty EXPECTED_TOKEN_TYP fails loudly rather than silently disabling the
 * check (instantiate `new JWTValidator({ ..., expectedTyp: null })` explicitly
 * only when your IdP omits `typ`).
 */
let globalValidator: JWTValidator | null = null;

export function getJWTValidator(): JWTValidator {
  if (!globalValidator) {
    const rawTyp = process.env.EXPECTED_TOKEN_TYP;
    if (rawTyp !== undefined && rawTyp.trim().length === 0) {
      throw new Error(
        'EXPECTED_TOKEN_TYP cannot be empty; unset it for "at+jwt" or pass expectedTyp: null to JWTValidator explicitly',
      );
    }
    globalValidator = new JWTValidator({
      expectedAudience: requireEnv("EXPECTED_AUDIENCE"),
      expectedIssuer: requireEnv("EXPECTED_ISSUER"),
      expectedTyp: rawTyp === undefined ? "at+jwt" : rawTyp.trim(),
      jwksUri: requireEnv("JWKS_URI"),
    });
  }
  return globalValidator;
}

/** RFC 6750 challenge for a missing or rejected bearer token. */
function unauthorized(detail: string, error?: "invalid_token"): NextResponse {
  return NextResponse.json(
    {
      detail,
      is_retriable: false,
      status: 401,
      title: "Unauthorized",
      type: "https://api.example.com/errors/unauthorized",
    },
    {
      headers: {
        "Content-Type": "application/problem+json",
        "WWW-Authenticate": error ? `Bearer error="${error}"` : "Bearer",
      },
      status: 401,
    },
  );
}

/** The token from an `Authorization: Bearer <token>` header; the scheme is case-insensitive. */
function bearerToken(req: NextRequest): string | null {
  const match = /^Bearer +(\S+)$/i.exec(req.headers.get("Authorization") ?? "");
  return match?.[1] ?? null;
}

/** Validate the request's token, or return the 401 to send. The reason is logged, not returned. */
async function authenticate(req: NextRequest): Promise<AgentJWTPayload | NextResponse> {
  const token = bearerToken(req);
  if (!token) {
    return unauthorized("Authorization header with a Bearer token is required");
  }
  const validator = getJWTValidator();
  try {
    return await validator.validateToken(token);
  } catch (error) {
    // A broken key service or bad server configuration cannot be fixed by signing in again.
    if (
      !(
        error instanceof errors.JWTInvalid ||
        error instanceof errors.JWTExpired ||
        error instanceof errors.JWTClaimValidationFailed ||
        error instanceof errors.JWSInvalid ||
        error instanceof errors.JOSEAlgNotAllowed ||
        error instanceof errors.JOSENotSupported ||
        error instanceof errors.JWSSignatureVerificationFailed ||
        error instanceof errors.JWKSNoMatchingKey
      )
    ) {
      throw error;
    }
    console.warn("[JWT] token rejected", error.code);
    return unauthorized("The access token is invalid or expired", "invalid_token");
  }
}

/**
 * Next.js 16 proxy to validate JWT from Authorization header.
 * Next.js 16 renamed the `middleware.ts` convention to `proxy.ts`; the function receives only
 * the request and returns a response (there is no `next` callback to chain to).
 *
 * Usage in proxy.ts (project root, or src/ next to app/):
 * ```typescript
 * import { jwtProxy } from '@/lib/jwt-validate';
 *
 * export const proxy = jwtProxy;
 * export const config = {
 *   matcher: ['/api/:path*'],
 * };
 * ```
 */
export async function jwtProxy(req: NextRequest): Promise<NextResponse> {
  // Strip untrusted identity headers even on routes that allow anonymous requests.
  const requestHeaders = new Headers(req.headers);
  for (const header of ["x-user-claims", "x-user-id", "x-client-id", "x-actor-id", "x-agent-id"]) {
    requestHeaders.delete(header);
  }
  if (req.nextUrl.pathname === "/api/health") {
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  const claims = await authenticate(req);
  if (claims instanceof NextResponse) {
    return claims;
  }

  // Attach validated claims to request headers for downstream routes. Every
  // identity header is set or deleted here, so a value the client sent never
  // reaches a route handler. Keep OAuth client (`client_id`/`azp`) distinct
  // from a delegated agent actor (`act.sub`).
  requestHeaders.set("x-user-claims", JSON.stringify(claims));
  requestHeaders.set("x-user-id", claims.sub);
  const clientId = typeof claims.client_id === "string" ? claims.client_id : claims.azp;
  if (clientId) {
    requestHeaders.set("x-client-id", clientId);
  }
  if (claims.act?.sub) {
    requestHeaders.set("x-actor-id", claims.act.sub);
  }

  return NextResponse.next({ request: { headers: requestHeaders } });
}

/**
 * Route handler with JWT validation
 *
 * Usage:
 * ```typescript
 * export const GET = withJWTValidation(async (req: NextRequest, claims) => {
 *   const userId = claims.sub;
 *   const actorId = claims.act?.sub; // delegated agent actor (never fall back to azp)
 *   const clientId = typeof claims.client_id === "string" ? claims.client_id : claims.azp;
 *   console.log(`Client ${clientId} (actor ${actorId ?? "direct"}) acting for ${userId}`);
 *
 *   return NextResponse.json({ data: '...' });
 * });
 * ```
 */
export function withJWTValidation(
  handler: (req: NextRequest, claims: AgentJWTPayload) => Promise<NextResponse>,
): (req: NextRequest) => Promise<NextResponse> {
  return async (req: NextRequest) => {
    const claims = await authenticate(req);
    return claims instanceof NextResponse ? claims : handler(req, claims);
  };
}

/**
 * Critical JWT validation checklist:
 *
 * ✓ Verify signature against IdP's public keys (JWKS)
 * ✓ Validate issuer (iss) matches expected IdP
 * ✓ Validate audience (aud) includes your service
 * ✓ Check expiry (exp) is in the future
 * ✓ Check not-before (nbf) is in the past (token not yet valid)
 * ✓ Whitelist algorithms (RS256, ES256) - reject 'none' and symmetric downgrades
 * ✓ Reject if algorithm in header (alg) doesn't match whitelisted set
 *
 * Anti-patterns:
 * ✗ Trusting the 'alg' header without validation (critical vulnerability)
 * ✗ Accepting HS256 if you expect RS256 (allows HMAC forgery)
 * ✗ Skipping signature validation
 * ✗ Accepting 'alg: none'
 */
