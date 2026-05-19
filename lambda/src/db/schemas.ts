import { z } from 'zod';
import type { ObjectId } from 'mongodb';

/**
 * Workouts collection. Matches the shape the existing portfolio
 * frontend already produces — same date convention (YYYY-MM-DD local
 * string), same `activityType` enum, same optional `note`/`photoUrl`/
 * `metadata` triplet. `userId` here is the Cognito `sub` (UUID-shaped
 * string), NOT the legacy Mongo `_id` from the Nest service.
 */

export const ACTIVITY_TYPES = [
  'running',
  'gym',
  'cycling',
  'swimming',
  'yoga',
  'walking',
  'other',
] as const;

export const workoutCreateSchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD'),
  activityType: z.enum(ACTIVITY_TYPES),
  note: z.string().max(500).optional(),
  photoUrl: z.string().url().optional(),
  /**
   * Free-form numeric metadata (distance, duration, etc.). Frontend
   * controls which keys exist per activity; we don't whitelist here
   * because the set evolves quickly. Use small enough keys to keep
   * documents under Atlas M0's 16MB limit.
   */
  metadata: z.record(z.string(), z.number()).optional(),
});

export const workoutPatchSchema = workoutCreateSchema.partial();

export const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(), // opaque, base64 of last `_id`
});

export type WorkoutCreate = z.infer<typeof workoutCreateSchema>;
export type WorkoutPatch = z.infer<typeof workoutPatchSchema>;
export type ListQuery = z.infer<typeof listQuerySchema>;

export interface WorkoutDoc extends WorkoutCreate {
  _id: ObjectId;
  /** Cognito `sub` of the owning user. */
  userId: string;
  createdAt: Date;
  updatedAt: Date;
}

/** Wire shape for responses — Date and ObjectId become strings. */
export interface WorkoutResponse extends WorkoutCreate {
  id: string;
  userId: string;
  createdAt: string;
  updatedAt: string;
}

export const toResponse = (doc: WorkoutDoc): WorkoutResponse => ({
  id: doc._id.toHexString(),
  userId: doc.userId,
  date: doc.date,
  activityType: doc.activityType,
  note: doc.note,
  photoUrl: doc.photoUrl,
  metadata: doc.metadata,
  createdAt: doc.createdAt.toISOString(),
  updatedAt: doc.updatedAt.toISOString(),
});
