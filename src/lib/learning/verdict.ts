/**
 * The verdict that counts for a MENTOR_FINAL or DEFENSE: the completed review nothing has superseded.
 * An appeal is a new review that supersedes the one it answers; a second mark is only an opinion.
 */
export function currentVerdictWhere<K extends "MENTOR_FINAL" | "DEFENSE">(kind: K) {
  return {
    kind,
    status: "COMPLETED" as const,
    secondMarkOfId: null,
    supersededBy: { is: null },
  };
}
