import { readFileSync } from "node:fs";

export type SchemaModel = {
  model: string;
  table: string;
  /** Every column with text in it, by its Prisma name, and its name in the database. Ids of our own rows are not text. */
  texts: Map<string, string>;
  /** Columns that point to a person: to `User`, or to what belongs to one. */
  people: string[];
};

/** A key to one of these is a key to a person. */
const PERSON = ["User", "Membership", "MentorProfile", "ChatAccount", "PortfolioProfile"];

/** What `prisma/schema.prisma` says about every table, for tests that must notice a new one. */
export function readSchema(): SchemaModel[] {
  const schema = readFileSync("prisma/schema.prisma", "utf8");
  return [...schema.matchAll(/^model (\w+) \{\n(.*?)^\}/gms)].map(([, model, body]) => {
    const texts = new Map<string, string>();
    const people = new Set<string>();
    for (const line of body!.split("\n")) {
      const field = /^\s+(\w+)\s+(\w+)(\[\]|\?)?\s*(.*)$/.exec(line);
      if (!field) continue;
      const [, name, type, , rest] = field;
      if (type === "String" && !rest!.includes("@db.Uuid")) {
        texts.set(name!, /@map\("(\w+)"\)/.exec(rest!)?.[1] ?? name!);
      }
      const keys = PERSON.includes(type!) && /fields: \[([\w, ]+)\]/.exec(rest!)?.[1];
      // Of a key through an organization, the person is the other column.
      if (keys) for (const key of keys.split(", ")) if (key !== "organizationId") people.add(key);
    }
    return { model: model!, table: /@@map\("(\w+)"\)/.exec(body!)![1]!, texts, people: [...people].sort() };
  });
}
