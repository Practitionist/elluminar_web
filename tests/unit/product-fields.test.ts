import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * A course, a project and a plan keep these on their product. The compiler refuses them where they are written out,
 * but not where they come in through a spread, a constant or a helper: the query then fails when it runs.
 */
const ON_PRODUCT = new Set(
  (
    "title slug summary subtitle status visibility category categoryId tags thumbnailAssetId thumbnailAlt " +
    "publishedAt createdBy createdById publishedVersion publishedVersionId name code active"
  ).split(" "),
);
const MODELS = /^(course|project|subscriptionPlan)$/;
const RELATIONS = /^(courses?|projects?|plans?)$/;
/** Keys that hold more of the same record. */
const SAME =
  /^(AND|OR|NOT|some|every|none|is|isNot|where|select|include|omit|orderBy|data|create|update|upsert|updateMany|createMany)$/;
const METHODS = /^(find|create|update|upsert|delete|count|aggregate|groupBy)/;

const root = path.resolve(__dirname, "../..");
const files = ["src", "prisma", "scripts", "tests/integration", "tests/e2e"].flatMap((dir) =>
  readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((file) => /\.m?tsx?$/.test(file) && !file.startsWith("generated"))
    .map((file) => path.join(dir, file)),
);

/** Queries that ask a course, a project or a plan for something its product has. */
function misplaced(sources: Record<string, string>): string[] {
  const parsed = Object.entries(sources).map(([file, code]) =>
    ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true),
  );
  const own = new Map<ts.SourceFile, Map<string, ts.Expression[]>>();
  const everywhere = new Map<string, ts.Expression[]>();
  const calls: { model: string; input: ts.Expression }[] = [];
  for (const file of parsed) {
    const named = new Map<string, ts.Expression[]>();
    own.set(file, named);
    const add = (name: string, value: ts.Expression) => {
      named.set(name, [...(named.get(name) ?? []), value]);
      everywhere.set(name, [...(everywhere.get(name) ?? []), value]);
    };
    const visit = (node: ts.Node, helper?: string) => {
      let inside = helper;
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        const value = node.initializer;
        if (!ts.isArrowFunction(value)) add(node.name.text, value);
        else if (!ts.isBlock(value.body)) add(node.name.text, value.body);
        else inside = node.name.text;
      } else if (ts.isFunctionDeclaration(node)) inside = node.name?.text;
      else if (ts.isFunctionLike(node) && !ts.isVariableDeclaration(node.parent))
        inside = undefined;
      else if (ts.isReturnStatement(node) && node.expression && helper)
        add(helper, node.expression);
      else if (
        ts.isCallExpression(node) &&
        node.arguments[0] &&
        ts.isPropertyAccessExpression(node.expression) &&
        METHODS.test(node.expression.name.text) &&
        ts.isPropertyAccessExpression(node.expression.expression)
      )
        calls.push({ model: node.expression.expression.name.text, input: node.arguments[0] });
      ts.forEachChild(node, (child) => visit(child, inside));
    };
    visit(file);
  }

  const found = new Set<string>();
  const check = (value: ts.Expression, moved: boolean, call: ts.Node, depth = 0): void => {
    if (depth > 20) return;
    const again = (next: ts.Expression, on = moved) => check(next, on, call, depth + 1);
    if (
      ts.isAsExpression(value) ||
      ts.isSatisfiesExpression(value) ||
      ts.isParenthesizedExpression(value)
    )
      return again(value.expression);
    if (ts.isConditionalExpression(value))
      return [value.whenTrue, value.whenFalse].forEach((v) => again(v));
    if (ts.isBinaryExpression(value)) return [value.left, value.right].forEach((v) => again(v));
    if (ts.isArrayLiteralExpression(value)) return value.elements.forEach((v) => again(v));
    if (ts.isSpreadElement(value)) return again(value.expression);
    if (ts.isCallExpression(value)) {
      const callback = value.arguments[0];
      if (callback && ts.isArrowFunction(callback) && !ts.isBlock(callback.body))
        again(callback.body);
      if (ts.isIdentifier(value.expression)) again(value.expression);
      return;
    }
    if (ts.isIdentifier(value)) {
      const { text } = value;
      const known = own.get(value.getSourceFile())!.get(text) ?? everywhere.get(text) ?? [];
      return known.forEach((v) => again(v));
    }
    if (!ts.isObjectLiteralExpression(value)) return;
    for (const property of value.properties) {
      if (ts.isSpreadAssignment(property)) again(property.expression);
      if (!ts.isPropertyAssignment(property) && !ts.isShorthandPropertyAssignment(property))
        continue;
      const key = property.name.getText();
      if (moved && ON_PRODUCT.has(key)) {
        const file = call.getSourceFile();
        const line = file.getLineAndCharacterOfPosition(call.getStart()).line + 1;
        found.add(`${file.fileName}:${line} ${key}`);
      }
      again(
        ts.isPropertyAssignment(property) ? property.initializer : property.name,
        RELATIONS.test(key) || (moved && SAME.test(key)),
      );
    }
  };
  for (const { model, input } of calls) check(input, MODELS.test(model), input);
  return [...found];
}

describe("what a course, a project and a plan keep on their product", () => {
  it("is asked of the product everywhere", () => {
    const sources = files.map((file) => [file, readFileSync(path.join(root, file), "utf8")]);
    expect(misplaced(Object.fromEntries(sources))).toEqual([]);
  }, 60_000);

  it.each([
    ["a spread", "const p = { status: 1 } as const; db.course.findMany({ where: { id, ...p } })"],
    [
      "a constant",
      "const p = { status: 1 }; db.courseInstructor.findMany({ where: { course: p } })",
    ],
    ["a ternary", "db.project.count({ where: { ...(all ? {} : { visibility: 1 }) } })"],
    [
      "a helper",
      "const h = (id) => ({ id, slug: 1 }); tx.cohort.findMany({ where: { course: { is: h(1) } } })",
    ],
    [
      "a helper with a body",
      "function h() { return { title: true }; } db.project.findMany({ select: h() })",
    ],
    ["a list", "db.course.findMany({ where: { OR: ids.map((id) => ({ slug: id })) } })"],
    ["a plan", "db.subscription.findMany({ select: { plan: { select: { name: true } } } })"],
  ])("is noticed in %s", (_, code) => {
    expect(misplaced({ "a.ts": code })).toHaveLength(1);
  });

  it("is noticed in a helper of another file", () => {
    const listed = "export const LISTED = { status: 1 };";
    expect(
      misplaced({ "a.ts": listed, "b.ts": "db.course.findMany({ where: { ...LISTED } })" }),
    ).toHaveLength(1);
    expect(
      misplaced({ "a.ts": listed, "b.ts": "db.course.findMany({ where: { product: LISTED } })" }),
    ).toEqual([]);
  });
});
