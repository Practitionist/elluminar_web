import type { BetterAuthOptions, DBAdapter } from "better-auth";

/** Blocked by staff. A block with an end date is over once that has passed, whatever `banned` still says. */
export const isBlocked = (user: { banned?: boolean | null; banExpires?: Date | null }, now = new Date()) =>
  user.banned === true && !(user.banExpires && user.banExpires < now);

type Closable = Parameters<typeof isBlocked>[0] & { erasedAt?: Date | null };

const isClosed = (user: Closable) => Boolean(user.erasedAt) || isBlocked(user);

/**
 * A session of a blocked or erased person is not there. Every reader, better-auth's own endpoints included, gets a
 * session by its token together with its user through this one query of the adapter, so the answer comes from the
 * database row and costs no query of its own.
 */
export function withoutClosedAccounts(create: (options: BetterAuthOptions) => DBAdapter) {
  const guard = <A extends Pick<DBAdapter, "findOne">>(adapter: A): A => ({
    ...adapter,
    findOne: async <T>(query: Parameters<DBAdapter["findOne"]>[0]): Promise<T | null> => {
      const row = await adapter.findOne<T & { user?: Closable | null }>(query);
      return query.model === "session" && row?.user && isClosed(row.user) ? null : row;
    },
  });
  return (options: BetterAuthOptions): DBAdapter => {
    const adapter = create(options);
    return {
      ...guard(adapter),
      transaction: (run) => adapter.transaction((tx) => run(guard(tx))),
    };
  };
}
