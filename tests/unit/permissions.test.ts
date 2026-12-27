import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { OrganizationRole } from "@/generated/prisma/enums";
import { invitableRoles, type Right, RIGHTS, roleMay, rolesWith } from "@/lib/auth/permissions";

/**
 * The table, written out a second time on purpose: a change of rights has to be made here as well, where a
 * reviewer reads it. O owner, A admin, I instructor, S student.
 */
const EXPECTED: Record<Right, [side: string, roles: string, approval: boolean]> = {
  "content.edit": ["sell", "OAI", false],
  "cohorts.cancel": ["sell", "OA", false],
  "pictures.upload": ["sell", "OAI", true],
  "prices.set": ["sell", "OAI", false],
  "names.choose": ["sell", "OA", false],
  "students.teach": ["sell", "OAI", false],
  "work.grade": ["sell", "OAI", false],
  "coupons.view": ["sell", "OA", false],
  "coupons.create": ["sell", "OA", true],
  "reviews.answer": ["sell", "OA", false],
  "earnings.view": ["sell", "OA", false],
  "studio.edit": ["sell", "OA", false],
  "team.invite": ["sell", "OA", true],
  "team.view": ["whole", "OA", false],
  "team.manage": ["whole", "O", false],
  "team.resend": ["whole", "O", true],
  "application.view": ["whole", "O", false],
  "admins.invite": ["whole", "O", true],
  "portal.view": ["buy", "OA", false],
  "people.import": ["buy", "OA", true],
  "contracts.request": ["buy", "OA", true],
  "programs.edit": ["buy", "OA", true],
  "reports.view": ["buy", "OA", false],
  "billing.view": ["buy", "OA", false],
  "billing.edit": ["buy", "O", false],
};

const LETTER: Record<OrganizationRole, string> = {
  ORG_OWNER: "O",
  ORG_ADMIN: "A",
  ORG_INSTRUCTOR: "I",
  ORG_STUDENT: "S",
};
const ROLES = Object.values(OrganizationRole);
const ALL = Object.keys(RIGHTS) as Right[];

describe("the permission table", () => {
  it.each(ALL)("%s: side, approval and every role", (right) => {
    const [side, roles, approval] = EXPECTED[right];
    expect(RIGHTS[right]).toMatchObject({ side, approval });
    for (const role of ROLES) {
      expect(roleMay(role, right), `${role} ${right}`).toBe(roles.includes(LETTER[role]));
    }
    expect(rolesWith(right).map((r) => LETTER[r]).join("")).toBe(roles);
    expect([roleMay(null, right), roleMay(undefined, right)]).toEqual([false, false]);
  });

  it("gives a student nothing, and an owner everything", () => {
    expect(ALL.filter((r) => roleMay("ORG_STUDENT", r))).toEqual([]);
    expect(ALL.filter((r) => !roleMay("ORG_OWNER", r))).toEqual([]);
  });
});

describe("who may invite an admin", () => {
  it.each<[OrganizationRole | undefined, boolean, string[]]>([
    ["ORG_OWNER", false, ["ORG_ADMIN", "ORG_INSTRUCTOR"]],
    ["ORG_ADMIN", false, ["ORG_INSTRUCTOR"]],
    // Platform staff, who belong to no organization.
    [undefined, true, ["ORG_ADMIN", "ORG_INSTRUCTOR"]],
  ])("%s (platform admin: %s) may invite %j", (membershipRole, isPlatformAdmin, roles) => {
    expect(invitableRoles({ membershipRole, isPlatformAdmin })).toEqual(roles);
  });
});

const SRC = join(process.cwd(), "src");
const ACTIONS = join(SRC, "actions");
const TABLE = "src/lib/auth/permissions.ts";

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "generated" ? [] : sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

const short = (path: string) => relative(process.cwd(), path).split(sep).join("/");
const parse = (path: string) =>
  ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);

function walk(node: ts.Node, visit: (node: ts.Node) => void) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

/** The texts of every string in a file, imports aside. */
function strings(file: ts.SourceFile): string[] {
  const found: string[] = [];
  walk(file, (n) => {
    if (ts.isStringLiteralLike(n) && !ts.isImportDeclaration(n.parent)) found.push(n.text);
  });
  return found;
}

/** The rights a file names in calls to one of these functions. */
function rightsAskedFor(file: ts.SourceFile, callees: string[]): string[] {
  const found: string[] = [];
  walk(file, (n) => {
    if (!ts.isCallExpression(n) || !callees.includes(n.expression.getText(file))) return;
    for (const arg of n.arguments) if (ts.isStringLiteral(arg) && arg.text in RIGHTS) found.push(arg.text);
  });
  return found;
}

/** `a.use(x).inputSchema(y).action(z)` and `a("right").action(z)` both start at `a`. */
function root(node: ts.Expression): ts.Expression {
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
    return root(node.expression.expression);
  }
  return node;
}

/** Clients of `src/lib/safe-action.ts` for actions that are not done as a member of an organization. */
const OTHER_CLIENTS = [
  "openActionClient",
  "actionClient",
  "authActionClient",
  "ownerActionClient",
  "unconfirmedActionClient",
  "adminActionClient",
];

describe("every organization action names a right", () => {
  it.each(readdirSync(ACTIONS).filter((f) => f.endsWith(".ts")))("%s", (name) => {
    const file = parse(join(ACTIONS, name));
    const locals = new Map<string, ts.Expression>();
    const exported: Array<[string, ts.Expression]> = [];
    for (const statement of file.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      const isExport = statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      for (const d of statement.declarationList.declarations) {
        if (!d.initializer) continue;
        locals.set(d.name.getText(file), d.initializer);
        if (isExport) exported.push([d.name.getText(file), d.initializer]);
      }
    }
    for (const [action, initializer] of exported) {
      let client = root(initializer);
      while (ts.isIdentifier(client) && locals.has(client.text)) client = root(locals.get(client.text)!);
      if (ts.isIdentifier(client)) {
        expect(OTHER_CLIENTS, `${action} is built on ${client.text}`).toContain(client.text);
        // An action that acts in an organization by its slug belongs on `tenantActionClient`.
        expect(initializer.getText(file), action).not.toContain("parsedInput.tenantSlug");
        continue;
      }
      if (!ts.isCallExpression(client)) throw new Error(`${action}: cannot tell its client`);
      expect(client.expression.getText(file), action).toBe("tenantActionClient");
      const [right] = client.arguments;
      expect(right && ts.isStringLiteral(right) && right.text in RIGHTS, `${action} names no right`).toBe(true);
    }
  });
});

describe("every organization page names a right", () => {
  const pages = ["(studio)/studio/[tenantSlug]", "(org)/org/[tenantSlug]"].flatMap((dir) =>
    sources(join(SRC, "app", dir)).filter((p) => p.endsWith(`${sep}page.tsx`)),
  );

  it("finds the pages", () => {
    expect(pages.length).toBeGreaterThan(15);
  });

  it.each(pages.map((p) => [short(p), p]))("%s", (_name, path) => {
    const asked = rightsAskedFor(parse(path), ["requireStudioTenant", "requireOrgTenant"]);
    // The two overviews are where a refusal leads, so they check the right themselves instead of looping.
    const isOverview = path.endsWith(join("[tenantSlug]", "page.tsx"));
    expect(asked.length + (isOverview ? rightsAskedFor(parse(path), ["roleMay"]).length : 0)).toBeGreaterThan(0);
  });
});

/** Code that writes or reads a role as a fact about someone, and decides no right with it. */
const ROLE_FACTS = [
  TABLE,
  "src/lib/auth/roles.ts",
  "src/lib/validation/tenant.ts",
  "src/components/team/member-controls.tsx",
  "src/app/(studio)/studio/[tenantSlug]/members/invite-member-form.tsx",
  // The last owner stays, an owner is created with the organization, a learner's invitation lasts longer.
  "src/lib/auth/members.ts",
  "src/lib/auth/organizations.ts",
  "src/actions/enterprise-tenant.ts",
  "src/app/(admin)/admin/tenants/page.tsx",
  // Who is counted: a team is not, the people an organization brings in to learn are.
  "src/lib/numbers/people.ts",
  // Learners come and go with their seats.
  "src/actions/roster.ts",
  "src/lib/enterprise/departures.ts",
  "src/lib/enterprise/person-invitations.ts",
  "src/lib/enterprise/roster.ts",
  "src/lib/enterprise/waiting-invitations.ts",
];

describe("the table is the only place that decides", () => {
  const files = sources(SRC).map((path) => ({ name: short(path), text: readFileSync(path, "utf8"), path }));

  it("lists roles nowhere else", () => {
    const naming = files.filter((f) => ROLES.some((r) => new RegExp(`["']${r}["']`).test(f.text)));
    expect(naming.map((f) => f.name).filter((n) => !ROLE_FACTS.includes(n))).toEqual([]);
  });

  it("has no right that nothing asks for", () => {
    const used = new Set(files.filter((f) => f.name !== TABLE).flatMap((f) => strings(parse(f.path))));
    // Grading and inviting an admin are asked for through a helper beside the table.
    const helpers = rightsAskedFor(parse(join(process.cwd(), TABLE)), ["roleMay"]);
    expect(ALL.filter((r) => !used.has(r) && !helpers.includes(r))).toEqual([]);
  });
});
