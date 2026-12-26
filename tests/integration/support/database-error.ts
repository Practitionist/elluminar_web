/**
 * The text Postgres raised. @prisma/adapter-pg 7.10 turns SQLSTATE 23001, which the ledger triggers
 * use, into a generic foreign-key error and keeps the database's own message only in the metadata.
 */
export function databaseMessage(err: unknown): string {
  const meta = (err as { meta?: { driverAdapterError?: { cause?: { originalMessage?: string } } } })
    ?.meta;
  return meta?.driverAdapterError?.cause?.originalMessage ?? (err as Error)?.message ?? "";
}
