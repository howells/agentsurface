/**
 * RFC 8693 Token Exchange for agent delegation
 * Canonical spec: https://datatracker.ietf.org/doc/html/rfc8693
 * Use: Exchange user token + agent token for narrowly-scoped delegated token
 *
 * <CUSTOMISE>
 * - Set the token endpoint, JWKS URI and issuer of your IdP
 * - Pass this service's OAuth client credentials; the exchange is an authenticated request
 * - Adjust scope restrictions per your security policy
 * </CUSTOMISE>
 */

import { jwtVerify, createRemoteJWKSet } from "jose";

/** RFC 8693 section 3 token-type identifier for access tokens. */
const TOKEN_TYPE_ACCESS_TOKEN = "urn:ietf:params:oauth:token-type:access_token";

/**
 * Token Exchange Request per RFC 8693 section 2.1
 */
interface TokenExchangeRequest {
  grant_type: "urn:ietf:params:oauth:grant-type:token-exchange";
  subject_token: string; // Access token (typ: at+jwt) of the user authorizing the delegation
  subject_token_type: "urn:ietf:params:oauth:token-type:access_token";
  actor_token: string; // JWT (typ: agent+jwt) of the agent acting on behalf of the user
  actor_token_type: "urn:ietf:params:oauth:token-type:jwt";
  requested_token_type: string; // token-type URN, e.g. TOKEN_TYPE_ACCESS_TOKEN
  audience: string; // Service that will accept the token
  scope: string; // Non-empty space-separated scopes (narrower than either input token)
  resource?: string; // Optional: specific resource URI
}

/**
 * Token Exchange Response per RFC 8693 section 2.2
 */
interface TokenExchangeResponse {
  access_token: string;
  issued_token_type: "urn:ietf:params:oauth:token-type:access_token";
  token_type: "Bearer";
  expires_in: number;
  scope?: string;
  refresh_token?: string;
}

/**
 * Agent token exchange client
 */
export class TokenExchangeClient {
  private readonly tokenExchangeEndpoint: string;
  private readonly expectedSubjectIssuer: string;
  private readonly expectedActorIssuer: string;
  private readonly expectedBrokerAudience: string;
  private readonly subjectTokenTyp: string;
  private readonly actorTokenTyp: string;
  private readonly allowedAlgorithms: string[];
  private readonly authorization: string;
  private readonly subjectJwks: ReturnType<typeof createRemoteJWKSet>;
  private readonly actorJwks: ReturnType<typeof createRemoteJWKSet>;

  constructor(opts: {
    tokenExchangeEndpoint: string;
    jwksUri: string;
    expectedIssuer: string;
    /** Expected audience on tokens presented to the exchange broker. Defaults to tokenExchangeEndpoint. */
    expectedBrokerAudience?: string;
    /** Optional separate JWKS and issuer for actor tokens when issued by an agent identity provider. */
    actorJwksUri?: string;
    expectedActorIssuer?: string;
    /** Expected JWT `typ` header values for the selected token profile. */
    subjectTokenTyp?: string;
    actorTokenTyp?: string;
    /** This service's OAuth client. RFC 8693 section 2.1 uses normal client authentication. */
    clientId: string;
    clientSecret: string;
    allowedAlgorithms?: string[];
  }) {
    this.tokenExchangeEndpoint = opts.tokenExchangeEndpoint;
    this.expectedSubjectIssuer = opts.expectedIssuer;
    this.expectedActorIssuer = opts.expectedActorIssuer ?? opts.expectedIssuer;
    this.expectedBrokerAudience = opts.expectedBrokerAudience ?? opts.tokenExchangeEndpoint;
    this.subjectTokenTyp = opts.subjectTokenTyp ?? "at+jwt";
    this.actorTokenTyp = opts.actorTokenTyp ?? "agent+jwt";
    this.allowedAlgorithms = opts.allowedAlgorithms ?? ["RS256", "ES256"];
    this.subjectJwks = createRemoteJWKSet(new URL(opts.jwksUri));
    this.actorJwks = opts.actorJwksUri
      ? createRemoteJWKSet(new URL(opts.actorJwksUri))
      : this.subjectJwks;
    // RFC 6749 section 2.3.1: form-encode each credential, then base64 the pair
    this.authorization = `Basic ${Buffer.from(
      `${encodeURIComponent(opts.clientId)}:${encodeURIComponent(opts.clientSecret)}`,
    ).toString("base64")}`;
  }

  /**
   * Validate a JWT before sending it to the token exchange endpoint. This is an
   * early local check; the authorization server validates both tokens, checks
   * the delegation policy, and intersects scopes again.
   */
  private async validateInputToken(
    token: string,
    jwks: ReturnType<typeof createRemoteJWKSet>,
    issuer: string,
    typ: string,
  ): Promise<string> {
    const { payload } = await jwtVerify(token, jwks, {
      algorithms: this.allowedAlgorithms,
      audience: this.expectedBrokerAudience,
      issuer,
      requiredClaims: ["sub", "exp"],
      typ,
    });
    if (typeof payload.sub !== "string" || payload.sub.length === 0) {
      throw new Error("Input token is missing a non-empty sub claim");
    }
    const cnf = payload.cnf as { jkt?: string } | undefined;
    if (cnf?.jkt) {
      throw new Error("DPoP-bound input tokens require a DPoP-aware exchange flow");
    }
    return payload.sub;
  }

  /**
   * Exchange user token + agent token for a delegated access token
   *
   * @param subjectToken Access token (`typ: at+jwt`) of the user authorizing the delegation
   * @param actorToken Agent token (`typ: agent+jwt`) acting on behalf of the user
   * @param audience Service that will consume the exchanged token
   * @param scope Required non-empty space-separated scopes (narrower than either input token)
   * @returns Delegated Bearer access token valid for the given audience
   */
  async exchangeToken(
    subjectToken: string,
    actorToken: string,
    audience: string,
    scope: string,
  ): Promise<TokenExchangeResponse> {
    if (!scope.trim()) {
      throw new Error("scope must be a non-empty space-separated list");
    }

    // Validate input tokens against their expected issuer, broker audience, and profile `typ`
    const userId = await this.validateInputToken(
      subjectToken,
      this.subjectJwks,
      this.expectedSubjectIssuer,
      this.subjectTokenTyp,
    );
    const agentId = await this.validateInputToken(
      actorToken,
      this.actorJwks,
      this.expectedActorIssuer,
      this.actorTokenTyp,
    );

    console.log(
      `[TokenExchange] Exchanging token: user=${userId}, agent=${agentId}, audience=${audience}`,
    );

    // Prepare token exchange request
    const body = new URLSearchParams({
      actor_token: actorToken,
      actor_token_type: "urn:ietf:params:oauth:token-type:jwt",
      audience,
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      requested_token_type: TOKEN_TYPE_ACCESS_TOKEN,
      scope: scope.trim(),
      subject_token: subjectToken,
      subject_token_type: TOKEN_TYPE_ACCESS_TOKEN,
    });

    // Send to token exchange endpoint
    const response = await fetch(this.tokenExchangeEndpoint, {
      body: body.toString(),
      headers: {
        Authorization: this.authorization,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      method: "POST",
    });

    if (!response.ok) {
      const errorBody = await response.text();
      throw new Error(`Token exchange failed (${response.status}): ${errorBody.slice(0, 200)}`);
    }

    const raw = (await response.json()) as Partial<TokenExchangeResponse>;
    if (
      typeof raw.access_token !== "string" ||
      raw.access_token.length === 0 ||
      raw.issued_token_type !== TOKEN_TYPE_ACCESS_TOKEN ||
      raw.token_type?.toLowerCase() !== "bearer" ||
      typeof raw.expires_in !== "number"
    ) {
      throw new Error("Token exchange returned an unexpected token type or shape");
    }

    const exchanged: TokenExchangeResponse = {
      access_token: raw.access_token,
      expires_in: raw.expires_in,
      issued_token_type: TOKEN_TYPE_ACCESS_TOKEN,
      token_type: "Bearer",
      ...(raw.scope ? { scope: raw.scope } : {}),
      ...(raw.refresh_token ? { refresh_token: raw.refresh_token } : {}),
    };

    console.log(
      `[TokenExchange] Token exchanged successfully, expires in ${exchanged.expires_in}s`,
    );

    return exchanged;
  }
}

/**
 * RFC 8693: Actor claim for delegation chains
 *
 * If an agent delegates to another service on behalf of a user,
 * the delegated token includes an 'act' claim showing the chain:
 *
 * {
 *   "iss": "https://auth.example.com",
 *   "sub": "user-123",
 *   "aud": "https://downstream-api.com",
 *   "azp": "agent-1",
 *   "act": {
 *     "sub": "agent-1"
 *   },
 *   "exp": 1681234567
 * }
 *
 * Then, if agent-1 calls agent-2, the chain becomes:
 *
 * {
 *   "iss": "https://auth.example.com",
 *   "sub": "user-123",
 *   "aud": "https://downstream-api.com",
 *   "azp": "agent-2",
 *   "act": {
 *     "sub": "agent-2",
 *     "act": {
 *       "sub": "agent-1"
 *     }
 *   }
 * }
 */

/**
 * Example: Agent service requesting a delegated token
 *
 * ```typescript
 * const tokenExchangeClient = new TokenExchangeClient({
 *   tokenExchangeEndpoint: 'https://auth.example.com/token',
 *   jwksUri: 'https://auth.example.com/.well-known/jwks.json',
 *   expectedIssuer: 'https://auth.example.com',
 *   clientId: process.env.OAUTH_CLIENT_ID,
 *   clientSecret: process.env.OAUTH_CLIENT_SECRET,
 * });
 *
 * // User has authorized this agent to act on their behalf
 * const userToken = 'eyJ...' // JWT issued to user-123
 * const agentToken = 'eyJ...' // JWT issued to agent-service
 *
 * const delegatedToken = await tokenExchangeClient.exchangeToken(
 *   userToken,
 *   agentToken,
 *   'https://downstream-api.com', // Audience: the service the agent wants to call
 *   'users:read' // Scope: narrower permissions
 * );
 *
 * // Now use the delegated token to call downstream API
 * const response = await fetch('https://downstream-api.com/users', {
 *   headers: {
 *     'Authorization': `Bearer ${delegatedToken.access_token}`,
 *   },
 * });
 * ```
 */

/**
 * Why Token Exchange matters for agents:
 *
 * Scenario: A user authorizes Agent A to fetch their data from Service B.
 *
 * Without Token Exchange:
 * - Store the user's password (insecure, centralized vulnerability)
 * - Embed the user's API key in the agent (exposed if agent is compromised)
 * - Issue a token to the agent with full user permissions (over-privileged)
 *
 * With Token Exchange (RFC 8693):
 * 1. User issues a short-lived token authorizing Agent A
 * 2. Agent A requests a narrowly-scoped token for Service B
 * 3. Service B receives a token with:
 *    - Subject: the original user (audit trail)
 *    - Actor: Agent A (authorization chain)
 *    - Scope: only 'users:read' (least privilege)
 *    - Audience: Service B only (can't be replayed elsewhere)
 * 4. If Agent A is compromised, the token has limited scope and a time window
 *
 * This is the foundation for secure multi-agent systems.
 */
