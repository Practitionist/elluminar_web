import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { newProduct } from "@/lib/new-product";

const root = path.resolve(__dirname, "../..");
const files = ["src", "prisma", "scripts", "tests/integration", "tests/e2e"].flatMap((dir) =>
  readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((file) => /\.m?tsx?$/.test(file) && !file.startsWith("generated"))
    .map((file) => path.join(dir, file)),
);

/** Creates of a product, on their own or inside another write, that don't take their data from `newProduct`. */
function withoutId(code: string): string[] {
  const own = [...code.matchAll(/\bproduct\s*\.\s*(?:create|createMany|createManyAndReturn|upsert)\(\s*(.{0,60})/gs)]
    .filter(([, input]) => !/^\{\s*data: newProduct\(/.test(input!))
    .map(([found]) => found);
  const nested = code.match(/\bproduct: \{\s*(?:create|connectOrCreate|upsert)\b/g) ?? [];
  return [...own, ...nested];
}

describe("a new product", () => {
  it("has an id of its own", () => {
    const plan = { type: "PLAN", slug: "PLUS", title: "Plus", plan: { create: {} } } as const;
    expect(newProduct(plan)).toMatchObject({ ...plan, id: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(newProduct(plan).id).not.toBe(newProduct(plan).id);
  });

  it("is made through newProduct everywhere", () => {
    const found = files.flatMap((file) =>
      withoutId(readFileSync(path.join(root, file), "utf8")).map((code) => `${file}: ${code}`),
    );
    expect(found).toEqual([]);
  });

  it("is noticed when it is not", () => {
    expect(withoutId('db.product.create({ data: { type: "PLAN" } })')).toHaveLength(1);
    expect(withoutId("tx.product.upsert({ where, create, update })")).toHaveLength(1);
    expect(withoutId("db.course.create({ data: { product: { create: {} } } })")).toHaveLength(1);
    expect(withoutId("db.product.create({\n  data: newProduct({ type }),\n})")).toEqual([]);
  });
});
