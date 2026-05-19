import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { zValidator } from '@hono/zod-validator';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import type { AppEnv } from '../app.js';
import { getDb } from '../db/mongo.js';
import {
  listQuerySchema,
  toResponse,
  workoutCreateSchema,
  workoutPatchSchema,
  type WorkoutDoc,
} from '../db/schemas.js';

const workouts = new Hono<AppEnv>();

const COLLECTION = 'workouts';

const parseObjectId = (raw: string): ObjectId => {
  if (!ObjectId.isValid(raw)) {
    throw new HTTPException(400, { message: 'Invalid workout id' });
  }
  return ObjectId.createFromHexString(raw);
};

// --- POST /workouts -------------------------------------------------
workouts.post('/', zValidator('json', workoutCreateSchema), async (c) => {
  const body = c.req.valid('json');
  const sub = c.get('claims').sub;
  const db = await getDb();
  const now = new Date();

  const doc: Omit<WorkoutDoc, '_id'> = {
    userId: sub,
    ...body,
    createdAt: now,
    updatedAt: now,
  };

  const { insertedId } = await db.collection<Omit<WorkoutDoc, '_id'>>(COLLECTION).insertOne(doc);
  return c.json(toResponse({ _id: insertedId, ...doc } as WorkoutDoc), 201);
});

// --- GET /workouts (paginated list) ---------------------------------
workouts.get('/', zValidator('query', listQuerySchema), async (c) => {
  const { limit, cursor } = c.req.valid('query');
  const sub = c.get('claims').sub;
  const db = await getDb();

  const filter: Record<string, unknown> = { userId: sub };
  if (cursor) {
    try {
      const after = ObjectId.createFromHexString(
        Buffer.from(cursor, 'base64url').toString('utf8'),
      );
      filter._id = { $lt: after };
    } catch {
      throw new HTTPException(400, { message: 'Invalid cursor' });
    }
  }

  const items = await db
    .collection<WorkoutDoc>(COLLECTION)
    .find(filter)
    .sort({ _id: -1 })
    .limit(limit + 1)
    .toArray();

  const hasMore = items.length > limit;
  const page = hasMore ? items.slice(0, limit) : items;
  const nextCursor = hasMore
    ? Buffer.from(page[page.length - 1]._id.toHexString()).toString('base64url')
    : null;

  return c.json({
    items: page.map(toResponse),
    nextCursor,
  });
});

// --- GET /workouts/:id ----------------------------------------------
workouts.get(
  '/:id',
  zValidator('param', z.object({ id: z.string() })),
  async (c) => {
    const { id } = c.req.valid('param');
    const sub = c.get('claims').sub;
    const db = await getDb();

    const doc = await db
      .collection<WorkoutDoc>(COLLECTION)
      .findOne({ _id: parseObjectId(id), userId: sub });

    if (!doc) {
      throw new HTTPException(404, { message: 'Workout not found' });
    }
    return c.json(toResponse(doc));
  },
);

// --- PATCH /workouts/:id --------------------------------------------
workouts.patch(
  '/:id',
  zValidator('param', z.object({ id: z.string() })),
  zValidator('json', workoutPatchSchema),
  async (c) => {
    const { id } = c.req.valid('param');
    const patch = c.req.valid('json');
    const sub = c.get('claims').sub;

    if (Object.keys(patch).length === 0) {
      throw new HTTPException(400, { message: 'Empty patch' });
    }

    const db = await getDb();
    const result = await db
      .collection<WorkoutDoc>(COLLECTION)
      .findOneAndUpdate(
        { _id: parseObjectId(id), userId: sub },
        { $set: { ...patch, updatedAt: new Date() } },
        { returnDocument: 'after' },
      );

    if (!result) {
      throw new HTTPException(404, { message: 'Workout not found' });
    }
    return c.json(toResponse(result));
  },
);

// --- DELETE /workouts/:id -------------------------------------------
workouts.delete(
  '/:id',
  zValidator('param', z.object({ id: z.string() })),
  async (c) => {
    const { id } = c.req.valid('param');
    const sub = c.get('claims').sub;
    const db = await getDb();

    const result = await db
      .collection<WorkoutDoc>(COLLECTION)
      .deleteOne({ _id: parseObjectId(id), userId: sub });

    if (result.deletedCount === 0) {
      throw new HTTPException(404, { message: 'Workout not found' });
    }
    return c.body(null, 204);
  },
);

export default workouts;
