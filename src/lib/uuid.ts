import { randomBytes } from "node:crypto";

/**
 * A UUIDv7, as `@default(uuid(7))` makes for the ids in the schema. For a product (`newProduct`), whose id is also that of its
 * course, project or plan, and for a row whose other columns contain its own id, such as a storage path. Every other id is left
 * to Prisma.
 */
export function uuidv7(now = Date.now()): string {
  const bytes = randomBytes(16);
  bytes.writeUIntBE(now, 0, 6);
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return bytes.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}
