import type { MiddlewareHandler } from 'hono';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import type { AppEnv } from '../app.js';

const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;
type LogLevel = (typeof LOG_LEVELS)[number];

const currentLevelIndex = (() => {
  const env = (process.env.LOG_LEVEL ?? 'info').toLowerCase() as LogLevel;
  const idx = LOG_LEVELS.indexOf(env);
  return idx === -1 ? LOG_LEVELS.indexOf('info') : idx;
})();

const shouldLog = (level: LogLevel) => LOG_LEVELS.indexOf(level) >= currentLevelIndex;

const stdout = (level: LogLevel, payload: Record<string, unknown>) => {
  if (!shouldLog(level)) return;
  // Lambda's JSON logging format ingests stdout as structured records
  // when `level` is present.
  console.log(JSON.stringify({ level, ...payload }));
};

export const log = {
  debug: (payload: Record<string, unknown>) => stdout('debug', payload),
  info: (payload: Record<string, unknown>) => stdout('info', payload),
  warn: (payload: Record<string, unknown>) => stdout('warn', payload),
  error: (payload: Record<string, unknown>) => stdout('error', payload),
};

export const requestLogger: MiddlewareHandler<AppEnv> = async (c, next) => {
  // hono/aws-lambda types `event` as a union over multiple event sources
  // (API GW REST, HTTP, ALB, Lattice). We only run behind HTTP API v2.
  const event = c.env.event as unknown as APIGatewayProxyEventV2 | undefined;
  const requestId =
    event?.requestContext?.requestId ??
    c.env.lambdaContext?.awsRequestId ??
    'unknown';
  c.set('requestId', requestId);

  const start = Date.now();
  await next();
  const durationMs = Date.now() - start;

  log.info({
    requestId,
    method: c.req.method,
    path: c.req.path,
    status: c.res.status,
    durationMs,
  });
};
