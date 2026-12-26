import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * People are called student, instructor, author, mentor, college or company, never "creator" or
 * "school" (docs/product/01-product-direction.md). Only string literals and JSX text are read, so
 * comments, identifiers and import paths are free to keep the code's names.
 */
const OLD_WORDS = /\b(creators?|schools?)\b/i;

/** The stored enum value is not something a person reads. */
const CODE_VALUES = new Set(["CREATOR"]);

/** Legal wording changes only when the owner approves it. */
const WAITING_FOR_OWNER = ["src/app/(marketing)/terms/", "src/app/(marketing)/privacy/"];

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
      if (WAITING_FOR_OWNER.some((prefix) => name.startsWith(prefix))) return [];
      return textIn(path)
        .filter((text) => !CODE_VALUES.has(text) && OLD_WORDS.test(text))
        .map((text) => `${name}: ${text.trim()}`);
    });
    expect(offenders).toEqual([]);
  });
});
