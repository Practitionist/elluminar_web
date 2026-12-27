import { AsyncLocalStorage } from "node:async_hooks";

/** Who the next action call runs as. `null` = signed out. */
type Actor = {
  id: string;
  email: string;
  name: string;
  role?: string | null;
  /** Of a real row, for what hangs on the session. */
  sessionId?: string;
  /** Left out: confirmed. `null`: not yet, so the age gate applies. */
  adultConfirmedAt?: Date | null;
};

let actor: Actor | null = null;

export function actAs(user: Actor | null) {
  actor = user;
}

const actorHere = new AsyncLocalStorage<Actor>();

/** Runs one call as this person whatever else is running, so two people can act at the same moment. */
export function runAs<T>(user: Actor, call: () => Promise<T>): Promise<T> {
  return actorHere.run(user, call);
}

/** Shape `auth.api.getSession` returns; only the fields the guards read. */
export function currentSession() {
  const who = actorHere.getStore() ?? actor;
  if (!who) return null;
  const now = new Date();
  return {
    session: {
      id: who.sessionId ?? `sess_${who.id}`,
      token: `tok_${who.id}`,
      userId: who.id,
      expiresAt: new Date(now.getTime() + 3_600_000),
      createdAt: now,
      updatedAt: now,
      ipAddress: null,
      userAgent: null,
    },
    user: {
      ...who,
      role: who.role ?? "USER",
      adultConfirmedAt: who.adultConfirmedAt === undefined ? now : who.adultConfirmedAt,
    },
  };
}

/** In-memory cookie jar standing in for `next/headers` cookies(). */
const jar = new Map<string, string>();
export const cookieJar = {
  get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
  set: (name: string, value: string) => void jar.set(name, value),
  delete: (name: string) => void jar.delete(name),
  clear: () => jar.clear(),
};
