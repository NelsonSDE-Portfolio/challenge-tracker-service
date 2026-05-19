import type { MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from '../app.js';

/**
 * Claims attached to the request by API Gateway's JWT authorizer.
 * The authorizer has already verified signature, expiry, audience,
 * and issuer — we trust whatever it surfaces and never re-verify here.
 */
export interface Claims {
  /** Cognito user ID — stable, UUID. Primary user key. */
  sub: string;
  /** Verified email, when the `email` scope was granted. */
  email?: string;
  /** Cognito-internal username (often the email or a UUID). */
  'cognito:username'?: string;
  /** ISO timestamp the token was issued. */
  iat?: number;
  exp?: number;
  iss?: string;
  aud?: string;
  /** Any custom claims you add later. */
  [key: string]: unknown;
}

export const claimsMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  // API Gateway HTTP API surfaces JWT claims under
  // `event.requestContext.authorizer.jwt.claims`.
  const event = c.env.event as {
    requestContext?: { authorizer?: { jwt?: { claims?: Claims } } };
  };
  const claims = event?.requestContext?.authorizer?.jwt?.claims;

  if (!claims?.sub) {
    // Should be unreachable in normal operation — the authorizer would
    // have already returned 401. Defense in depth for misconfigurations.
    throw new HTTPException(401, { message: 'Missing JWT claims' });
  }

  c.set('claims', claims);
  await next();
};
