import { handle } from 'hono/aws-lambda';
import { app } from './app.js';

/**
 * Single Lambda entry. Hono `app` is constructed at module scope so it
 * survives warm invocations — cold start pays for it once, every
 * subsequent invocation reuses it.
 */
export const handler = handle(app);
