import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Every export of a "use server" file is a public HTTP endpoint: Next.js gives
 * it an id and anyone can POST to it, with or without the page that uses it.
 * So the only thing `src/actions/*.ts` may export is an action built on one of
 * the guarded clients in `src/lib/safe-action.ts`.
 *
 * This is a source-level check on purpose — it must fail in the unit run, with
 * no database and no Next.js runtime. A helper exported from an action file
 * (the cart-resolution functions were, until they moved to
 * `src/lib/commerce/cart.ts`) compiles, type-checks and works; it is only
 * wrong in a way nothing else notices.
 */
const ACTIONS_DIR = join(process.cwd(), "src", "actions");

/** `xxxClient`, `xxxClient(...)`, or a local alias of one — then `.inputSchema(` / `.action(`. */
const ACTION_EXPORT =
  /^export const (\w+) = (\w*[cC]lient)\b[^\n]*(?:\n\s+\.[^\n]*)*?\n?\s*\.(?:inputSchema|action)\(/m;

function exportsOf(source: string) {
  return [
    ...source.matchAll(
      /^export\s+(?:async\s+)?(const|function|class|let|var|type|interface|enum|default)\s+(\w+)?/gm,
    ),
  ].map((m) => ({ kind: m[1], name: m[2] ?? "default", index: m.index ?? 0 }));
}

describe("src/actions exports only guarded server actions", () => {
  const files = readdirSync(ACTIONS_DIR).filter((f) => f.endsWith(".ts"));

  it("finds the action files", () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it.each(files)("%s", (file) => {
    const source = readFileSync(join(ACTIONS_DIR, file), "utf8");
    expect(
      source.trimStart().startsWith('"use server"'),
      `${file} must start with "use server"`,
    ).toBe(true);

    const offenders: string[] = [];
    for (const exp of exportsOf(source)) {
      // Types are erased at build time and never become endpoints.
      if (exp.kind === "type" || exp.kind === "interface") continue;
      const fromHere = source.slice(exp.index);
      const match = ACTION_EXPORT.exec(fromHere);
      if (exp.kind !== "const" || !match || match.index !== 0 || match[1] !== exp.name) {
        offenders.push(`${exp.kind} ${exp.name}`);
      }
    }
    expect(
      offenders,
      `${file} exports something that is not a safe-action client action. Move helpers to src/lib/.`,
    ).toEqual([]);
  });

  it("re-exports nothing", () => {
    for (const file of files) {
      const source = readFileSync(join(ACTIONS_DIR, file), "utf8");
      expect(/^export\s*(\*|\{)/m.test(source), `${file} re-exports`).toBe(false);
    }
  });
});
