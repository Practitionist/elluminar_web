import { notFound } from "next/navigation";
import { z } from "zod";

const uuidSchema = z.uuid();

/** True when `value` is a UUID that a `@db.Uuid` column will accept. */
export function isUuid(value: unknown): value is string {
  return uuidSchema.safeParse(value).success;
}

/**
 * A route segment that names a row by id, or a 404. Ids are `@db.Uuid` columns,
 * so a malformed segment reaching Prisma fails the Postgres cast and surfaces as
 * a 500 (and Sentry noise) instead of "not found".
 */
export function parseUuidParam(value: string): string {
  if (!isUuid(value)) notFound();
  return value;
}
