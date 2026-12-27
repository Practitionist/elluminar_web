/**
 * Proves that two databases on this machine are built the same: the old chain of migrations and the one
 * that replaced it (ADR 0035). Only reads, and only from localhost.
 *
 *   OLD_DATABASE_URL=… NEW_DATABASE_URL=… node scripts/ci/compare-databases.mts
 *
 * Everything comes from Postgres' own catalogs, so a rule Prisma does not know is seen as well. Names count.
 * The order of the columns inside a table is reported but does not fail: nothing in the code or the SQL reads
 * a column by its place.
 */
import { pathToFileURL } from "node:url";

import { Client } from "pg";

type Row = Record<string, unknown>;
export type Query = (sql: string) => Promise<Row[]>;
export type Description = {
  /** `kind name` to everything known about it. */
  facts: Record<string, string>;
  /** Table to its columns, in order. */
  columnOrder: Record<string, string>;
};

/** Schemas that are ours: not Postgres' own. */
const OURS = `n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema'`;

/** Who may do what, as text. No list of its own means Postgres' default, so both are written out the same way. */
const access = (acl: string, type: string, owner: string) => `coalesce((
  SELECT string_agg(g.line, ', ' ORDER BY g.line) FROM (
    SELECT coalesce(nullif(x.grantee, 0::oid)::regrole::text, 'PUBLIC') || ' ' ||
           string_agg(x.privilege_type || CASE WHEN x.is_grantable THEN ' (may grant)' ELSE '' END, '+'
                      ORDER BY x.privilege_type) AS line
      FROM aclexplode(coalesce(${acl}, acldefault('${type}', ${owner}))) x GROUP BY x.grantee) g), 'nobody')`;

/** Each query returns `name` and `fact`. A name is unique within its kind. */
const KINDS: Record<string, string> = {
  schema: `
    SELECT n.nspname AS name,
           format(E'owner %s\\naccess: %s', n.nspowner::regrole, ${access("n.nspacl", "n", "n.nspowner")}) AS fact
      FROM pg_namespace n WHERE ${OURS}`,
  extension: `
    SELECT e.extname AS name, format('version %s in schema %s', e.extversion, e.extnamespace::regnamespace) AS fact
      FROM pg_extension e`,
  enum: `
    SELECT n.nspname || '.' || t.typname AS name,
           format(E'values: %s\\nowner %s\\naccess: %s',
             (SELECT string_agg(e.enumlabel, ', ' ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = t.oid),
             t.typowner::regrole, ${access("t.typacl", "T", "t.typowner")}) AS fact
      FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typtype = 'e' AND ${OURS}`,
  // Tables, partitioned and foreign ones, views and materialized views.
  table: `
    SELECT n.nspname || '.' || c.relname AS name,
           format(E'kind %s, persistence %s, replica identity %s, options %s\\nowner %s\\nrow security %s, forced %s\\naccess: %s\\nview: %s',
             c.relkind, c.relpersistence, c.relreplident, coalesce(c.reloptions::text, 'none'), c.relowner::regrole,
             c.relrowsecurity, c.relforcerowsecurity, ${access("c.relacl", "r", "c.relowner")},
             CASE WHEN c.relkind IN ('v', 'm') THEN pg_get_viewdef(c.oid) ELSE 'no' END) AS fact
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind IN ('r', 'p', 'f', 'v', 'm') AND ${OURS}`,
  // `pg_attver` in the options is a stamp of the server that differs between two equal databases. All other options count.
  column: `
    SELECT n.nspname || '.' || c.relname || '.' || a.attname AS name,
           format(E'%s, %s, default %s\\ngenerated %s, identity %s\\ncollation %s, storage %s, compression %s, statistics %s, options %s\\nextra access: %s',
             format_type(a.atttypid, a.atttypmod), CASE WHEN a.attnotnull THEN 'not null' ELSE 'null' END,
             coalesce(pg_get_expr(d.adbin, d.adrelid), 'none'), coalesce(nullif(a.attgenerated::text, ''), 'no'),
             coalesce(nullif(a.attidentity::text, ''), 'no'), a.attcollation::regcollation, a.attstorage,
             coalesce(nullif(a.attcompression::text, ''), 'default'), coalesce(a.attstattarget::int, -1),
             coalesce((SELECT string_agg(o, ', ' ORDER BY o) FROM unnest(a.attoptions) o WHERE o NOT LIKE 'pg_attver=%'), 'none'),
             ${access("a.attacl", "c", "c.relowner")}) AS fact
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
     WHERE a.attnum > 0 AND NOT a.attisdropped AND c.relkind IN ('r', 'p', 'f', 'v', 'm', 'c') AND ${OURS}`,
  // Postgres 18 also lists NOT NULL here; \`column\` has it already.
  constraint: `
    SELECT n.nspname || '.' || c.relname || '.' || k.conname AS name,
           format(E'%s\\ndeferrable %s, initially deferred %s, validated %s, inherited %s',
             pg_get_constraintdef(k.oid), k.condeferrable, k.condeferred, k.convalidated, NOT k.connoinherit) AS fact
      FROM pg_constraint k
      JOIN pg_class c ON c.oid = k.conrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE k.contype <> 'n' AND ${OURS}`,
  index: `
    SELECT n.nspname || '.' || i.relname AS name,
           format(E'%s\\nvalid %s, ready %s, clustered %s, replica identity %s', pg_get_indexdef(x.indexrelid),
             x.indisvalid, x.indisready, x.indisclustered, x.indisreplident) AS fact
      FROM pg_index x
      JOIN pg_class i ON i.oid = x.indexrelid
      JOIN pg_namespace n ON n.oid = i.relnamespace
     WHERE ${OURS}`,
  // The definition has the language, volatility, security, settings and body.
  function: `
    SELECT n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS name,
           format(E'owner %s\\naccess: %s\\n%s', p.proowner::regrole, ${access("p.proacl", "f", "p.proowner")},
             CASE WHEN p.prokind IN ('f', 'p') THEN pg_get_functiondef(p.oid) ELSE 'kind ' || p.prokind::text END) AS fact
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE ${OURS}`,
  trigger: `
    SELECT n.nspname || '.' || c.relname || '.' || t.tgname AS name,
           format(E'%s\\nenabled %s', pg_get_triggerdef(t.oid), t.tgenabled) AS fact
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE NOT t.tgisinternal AND ${OURS}`,
  policy: `
    SELECT n.nspname || '.' || c.relname || '.' || p.polname AS name,
           format(E'for %s, permissive %s, to %s\\nusing %s\\nwith check %s', p.polcmd, p.polpermissive,
             (SELECT string_agg(CASE WHEN r = 0::oid THEN 'PUBLIC' ELSE r::regrole::text END, ', ' ORDER BY r::regrole::text)
                FROM unnest(p.polroles) r),
             coalesce(pg_get_expr(p.polqual, p.polrelid), 'none'),
             coalesce(pg_get_expr(p.polwithcheck, p.polrelid), 'none')) AS fact
      FROM pg_policy p
      JOIN pg_class c ON c.oid = p.polrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE ${OURS}`,
  sequence: `
    SELECT n.nspname || '.' || c.relname AS name,
           format(E'%s from %s to %s, start %s, step %s, cache %s, cycle %s\\nused by %s\\nowner %s\\naccess: %s',
             format_type(s.seqtypid, NULL), s.seqmin, s.seqmax, s.seqstart, s.seqincrement, s.seqcache, s.seqcycle,
             coalesce((SELECT string_agg(pg_describe_object(d.refclassid, d.refobjid, d.refobjsubid), ', ')
                         FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid
                          AND d.deptype IN ('a', 'i')), 'nothing'),
             c.relowner::regrole, ${access("c.relacl", "s", "c.relowner")}) AS fact
      FROM pg_sequence s
      JOIN pg_class c ON c.oid = s.seqrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE ${OURS}`,
  // What a table or function made later starts with.
  "default access": `
    SELECT format('for %s, schema %s, type %s', d.defaclrole::regrole,
             CASE WHEN d.defaclnamespace = 0::oid THEN 'any' ELSE d.defaclnamespace::regnamespace::text END,
             d.defaclobjtype) AS name,
           ${access("d.defaclacl", "r", "d.defaclrole")} AS fact
      FROM pg_default_acl d`,
  comment: `
    SELECT pg_describe_object(d.classoid, d.objoid, d.objsubid) AS name, d.description AS fact
      FROM pg_description d WHERE d.objoid >= 16384::oid OR d.classoid = 'pg_namespace'::regclass`,
  // Whatever lives in our schemas, also of a kind that is not listed above: a domain, an operator, statistics.
  object: `
    SELECT DISTINCT pg_describe_object(d.classid, d.objid, d.objsubid) AS name, 'exists' AS fact
      FROM pg_depend d JOIN pg_namespace n ON n.oid = d.refobjid
     WHERE d.refclassid = 'pg_namespace'::regclass AND d.deptype = 'n' AND ${OURS}
     UNION ALL SELECT 'rule ' || r.rulename || ' on ' || r.schemaname || '.' || r.tablename, r.definition
       FROM pg_rules r JOIN pg_namespace n ON n.nspname = r.schemaname WHERE ${OURS}
     UNION ALL SELECT 'event trigger ' || e.evtname, format('%s %s %s', e.evtevent, e.evtfoid::regproc, e.evtenabled)
       FROM pg_event_trigger e
     UNION ALL SELECT 'publication ' || p.pubname, format('all tables %s', p.puballtables) FROM pg_publication p`,
};

/** A database without these was not built, so finding it equal to another would prove nothing. */
const EXPECTED = ["table", "column", "constraint", "index", "enum", "function", "trigger"];

/** Its rows say which migrations ran, which is what differs. */
const HISTORY = "public._prisma_migrations";

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** Rows as sorted text. An id made up while migrating and a time only say that there is one. */
export function rowFacts(rows: Row[], madeUp: ReadonlySet<string>): string {
  return rows
    .map((row) =>
      JSON.stringify(
        Object.fromEntries(
          Object.entries(row)
            .map(([key, value]) => [key, value !== null && madeUp.has(key) ? "(made up)" : value])
            .sort(([a], [b]) => (String(a) < String(b) ? -1 : 1)),
        ),
      ),
    )
    .sort()
    .join("\n");
}

export async function describeDatabase(query: Query): Promise<Description> {
  const facts: Record<string, string> = {};
  for (const [kind, sql] of Object.entries(KINDS)) {
    for (const { name, fact } of await query(sql)) {
      const key = `${kind} ${String(name)}`;
      if (key in facts) throw new Error(`Two things are called "${key}".`);
      facts[key] = String(fact);
    }
  }

  const columnOrder: Record<string, string> = {};
  const tables = await query(`
    SELECT n.nspname AS schema, c.relname AS table,
           string_agg(a.attname, ', ' ORDER BY a.attnum) AS columns,
           coalesce(json_agg(a.attname) FILTER (WHERE a.atttypid = 'timestamptz'::regtype
             OR (a.atttypid = 'uuid'::regtype AND a.attname = 'id')), '[]') AS "madeUp"
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
     WHERE c.relkind IN ('r', 'p') AND ${OURS}
     GROUP BY n.nspname, c.relname`);
  for (const t of tables) {
    const [schema, table] = [String(t.schema), String(t.table)];
    const name = `${schema}.${table}`;
    columnOrder[name] = String(t.columns);
    if (name === HISTORY) continue;
    const rows = await query(`SELECT to_jsonb(t) AS row FROM ${quoted(schema)}.${quoted(table)} t`);
    if (rows.length > 0)
      facts[`rows of ${name}`] = rowFacts(
        rows.map((r) => r.row as Row),
        new Set(t.madeUp as string[]),
      );
  }
  return { facts, columnOrder };
}

/** The kinds of which a database has none at all, although every build of ours has some. */
export function missingKinds({ facts }: Description): string[] {
  const names = Object.keys(facts);
  return EXPECTED.filter((kind) => !names.some((name) => name.startsWith(`${kind} `)));
}

/** Only the lines that differ, so a long function shows the place. */
function changedLines(before: string, after: string): string[] {
  const [old, now] = [before.split("\n"), after.split("\n")];
  const lines = [
    ...old.filter((line) => !now.includes(line)).map((line) => `    - ${line}`),
    ...now.filter((line) => !old.includes(line)).map((line) => `    + ${line}`),
  ];
  return lines.length > 0 ? lines : ["    the same lines in another order or number"];
}

const indented = (text: string, sign: string) =>
  text.split("\n").map((line) => `    ${sign} ${line}`);

/** What differs, one readable entry each; and the tables whose columns only stand in another order. */
export function compareDescriptions(before: Description, after: Description) {
  const differences: string[] = [];
  for (const name of [
    ...new Set([...Object.keys(before.facts), ...Object.keys(after.facts)]),
  ].sort()) {
    const [old, now] = [before.facts[name], after.facts[name]];
    if (old === now) continue;
    if (now === undefined) differences.push([`MISSING ${name}`, ...indented(old!, "-")].join("\n"));
    else if (old === undefined) differences.push([`NEW ${name}`, ...indented(now, "+")].join("\n"));
    else differences.push([`CHANGED ${name}`, ...changedLines(old, now)].join("\n"));
  }
  const reordered = Object.keys(before.columnOrder)
    .filter((table) => {
      const [old, now] = [before.columnOrder[table]!, after.columnOrder[table]];
      return now !== undefined && now !== old;
    })
    .sort();
  return { differences, reordered };
}

async function describeAt(variable: string): Promise<Description> {
  const url = process.env[variable] ?? "";
  // Never the address itself: a log is public.
  if (!URL.canParse(url) || !["localhost", "127.0.0.1"].includes(new URL(url).hostname))
    throw new Error(`${variable} must be the address of a database on this machine.`);
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const found = await describeDatabase(async (sql) => (await client.query<Row>(sql)).rows);
    const missing = missingKinds(found);
    if (missing.length > 0) throw new Error(`${variable} has no ${missing.join(", no ")}.`);
    return found;
  } finally {
    await client.end();
  }
}

async function main() {
  const before = await describeAt("OLD_DATABASE_URL");
  const after = await describeAt("NEW_DATABASE_URL");
  const { differences, reordered } = compareDescriptions(before, after);
  if (reordered.length > 0)
    console.log(
      `The columns stand in another order, which nothing depends on, in ${reordered.length} tables: ${reordered.join(", ")}.\n`,
    );
  if (differences.length > 0) {
    console.error(differences.join("\n\n"));
    console.error(
      `\n${differences.length} differences. "-" is the old chain, "+" the new migration.`,
    );
    process.exitCode = 1;
    return;
  }
  const counts = new Map<string, number>();
  for (const name of Object.keys(before.facts)) {
    const kind = Object.keys(KINDS).find((k) => name.startsWith(`${k} `)) ?? "tables with rows";
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  console.log(`No difference. Compared: ${[...counts].map(([k, n]) => `${n} ${k}`).join(", ")}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
