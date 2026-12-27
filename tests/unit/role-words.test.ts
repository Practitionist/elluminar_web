import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { ORGANIZATION_ROLE_LABEL } from "@/lib/auth/roles";
import { inviteMemberSchema } from "@/lib/validation/tenant";

/**
 * People are called student, instructor, author, mentor, college or company, never "creator" or
 * "school" (docs/product/01-product-direction.md). Only string literals and JSX text are read, so
 * comments, identifiers and import paths are free to keep the code's names.
 */
const OLD_WORDS = /\b(creators?|schools?)\b/i;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "generated" ? [] : sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

function textIn(path: string): string[] {
  const file = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateLiteralToken(node)) {
      found.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe("the words for roles", () => {
  it("keeps creator and school out of text people read", () => {
    const offenders = sources(join(process.cwd(), "src")).flatMap((path) => {
      const name = relative(process.cwd(), path).split(sep).join("/");
      return textIn(path)
        .filter((text) => OLD_WORDS.test(text))
        .map((text) => `${name}: ${text.trim()}`);
    });
    expect(offenders).toEqual([]);
  });

  // A comparison with a word the database no longer has is simply never true, and the compiler does not see it
  // in raw SQL or where the type is a plain string.
  it("keeps the role values from before 3 January 2027 out of code and raw SQL", () => {
    const offenders = sources(join(process.cwd(), "src")).flatMap((path) =>
      textIn(path)
        .filter((text) => /(^|')(OWNER|INSTRUCTOR|MEMBER|SUPPORT)('|$)/.test(text))
        .map((text) => `${relative(process.cwd(), path)}: ${text.trim()}`),
    );
    expect(offenders).toEqual([]);
  });

  it("shows words for an organization's roles, never the database value", () => {
    expect(ORGANIZATION_ROLE_LABEL).toEqual({
      ORG_OWNER: "owner",
      ORG_ADMIN: "admin",
      ORG_INSTRUCTOR: "instructor",
      ORG_STUDENT: "member",
    });
  });

  it("lets a studio invite colleagues with a task only", () => {
    const invite = (role: string) =>
      inviteMemberSchema.safeParse({ tenantSlug: "studio", email: "a@example.test", role }).success;
    expect(["ORG_ADMIN", "ORG_INSTRUCTOR"].map(invite)).toEqual([true, true]);
    expect(["ORG_STUDENT", "ORG_OWNER", "MEMBER"].map(invite)).toEqual([false, false, false]);
  });
});
