import { Hono } from 'hono';
import type { LambdaEvent, LambdaContext } from 'hono/aws-lambda';
import { requestLogger } from './middleware/logger.js';
import { errorHandler } from './middleware/errors.js';
import { claimsMiddleware } from './middleware/claims.js';
import healthRoute from './routes/health.js';
import workoutsRoute from './routes/workouts.js';
import type { Claims } from './middleware/claims.js';

/**
 * App-level Hono type. Two things to know:
 *   - `Bindings.event` is the API Gateway v2 event injected by
 *     `hono/aws-lambda`. We extract JWT claims from it.
 *   - `Variables.claims` is what `claimsMiddleware` writes back to the
 *     context after extraction. Route handlers read it via
 *     `c.get('claims')`.
 */
export type AppEnv = {
  Bindings: {
    event: LambdaEvent;
    lambdaContext: LambdaContext;
  };
  Variables: {
    claims: Claims;
    requestId: string;
  };
};

export const app = new Hono<AppEnv>();

// Middleware order is significant. Logger first to time the whole
// request including the error handler.
app.use('*', requestLogger);
app.onError(errorHandler);

// Public route — no claims middleware. Lives before the catch-all
// `claimsMiddleware` so the JWT extractor isn't required.
app.route('/health', healthRoute);

// Everything past this point requires an authenticated user. API
// Gateway has already verified the JWT — we just read the claims.
app.use('*', claimsMiddleware);

app.route('/workouts', workoutsRoute);

// Default 404 — Hono's built-in 404 already does this, but the
// explicit one returns a JSON shape that matches the rest of the API.
app.notFound((c) => c.json({ error: 'Not found' }, 404));
