/** Who the next action call runs as. `null` = signed out. */
type Actor = {
  id: string;
  email: string;
  name: string;
  role?: string | null;
  /** Left out: confirmed. `null`: not yet, so the age gate applies. */
  adultConfirmedAt?: Date | null;
};

let actor: Actor | null = null;

export function actAs(user: Actor | null) {
  actor = user;
}

/** Shape `auth.api.getSession` returns; only the fields the guards read. */
export function currentSession() {
  if (!actor) return null;
  const now = new Date();
  return {
    session: {
      id: `sess_${actor.id}`,
      token: `tok_${actor.id}`,
      userId: actor.id,
      expiresAt: new Date(now.getTime() + 3_600_000),
      createdAt: now,
      updatedAt: now,
      ipAddress: null,
      userAgent: null,
    },
    user: {
      ...actor,
      role: actor.role ?? "USER",
      adultConfirmedAt: actor.adultConfirmedAt === undefined ? now : actor.adultConfirmedAt,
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
