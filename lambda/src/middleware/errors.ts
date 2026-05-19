import type { ErrorHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { ZodError } from 'zod';
import { log } from './logger.js';
import type { AppEnv } from '../app.js';

/**
 * Maps Zod validation errors and HTTPExceptions to clean JSON responses.
 * Everything unrecognized becomes a 500 with a stable shape and a logged
 * stack trace — never echoed to the client.
 */
export const errorHandler: ErrorHandler<AppEnv> = (err, c) => {
  const requestId = c.get('requestId') ?? 'unknown';

  if (err instanceof ZodError) {
    return c.json(
      {
        error: 'ValidationError',
        message: 'Request payload failed validation.',
        details: err.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
          code: i.code,
        })),
        requestId,
      },
      400,
    );
  }

  if (err instanceof HTTPException) {
    return c.json(
      {
        error: err.name,
        message: err.message,
        requestId,
      },
      err.status,
    );
  }

  log.error({
    requestId,
    message: 'Unhandled error',
    error: err.message,
    stack: err.stack,
  });

  return c.json(
    {
      error: 'InternalServerError',
      message: 'Something went wrong on our end.',
      requestId,
    },
    500,
  );
};
