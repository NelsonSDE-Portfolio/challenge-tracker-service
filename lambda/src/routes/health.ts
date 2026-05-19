import { Hono } from 'hono';
import type { AppEnv } from '../app.js';

const health = new Hono<AppEnv>();

health.get('/', (c) =>
  c.json({
    ok: true,
    stage: process.env.STAGE ?? 'unknown',
    timestamp: new Date().toISOString(),
  }),
);

export default health;
