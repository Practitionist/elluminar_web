import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildComment,
  changedRoutes,
  code,
  isAllowedFile,
  LIMITS,
  MARKER,
  parseReport,
  safeImages,
} from "../../scripts/ci/pr-screenshots.mjs";

const WEBP = Buffer.from("RIFF\0\0\0\0WEBPVP8 ", "latin1");

const row = (over: Record<string, unknown> = {}) => ({
  area: "learner",
  name: "home",
  viewport: "desktop",
  outcome: "ok",
  status: 200,
  route: "/learn",
  problems: [],
  pageErrors: [],
  overflowX: 0,
  ...over,
});

const comment = (rows: unknown[], over: Partial<Parameters<typeof buildComment>[0]> = {}) => {
  const report = parseReport(JSON.stringify({ results: rows, skipped: [], uncovered: [] }));
  return buildComment({
    report,
    images: new Set(report.shots.map((s) => s.file)),
    changed: new Set(),
    imageBase: "https://github.com/o/r/blob/qa-screenshots/pr-1/2",
    runUrl: "https://github.com/o/r/actions/runs/2",
    sha: "0123456789abcdef",
    ...over,
  });
};

describe("file name allowlist", () => {
  it("accepts the script's names only", () => {
    expect(isAllowedFile("mobile--org--acme-license-detail.webp")).toBe(true);
    for (const name of [
      "desktop--learner--home.png",
      "desktop--learner--home.svg",
      "desktop--other--home.webp",
      "../desktop--learner--home.webp",
      "desktop--learner--a b.webp",
      "desktop--learner--home.webp.html",
      `desktop--learner--${"a".repeat(61)}.webp`,
      "results.json",
    ]) {
      expect(isAllowedFile(name), name).toBe(false);
    }
  });

  it("copies only small, regular WebP files, up to the limits", () => {
    const dir = mkdtempSync(join(tmpdir(), "shots-"));
    const put = (name: string, data: Buffer) => writeFileSync(join(dir, name), data);
    put("desktop--learner--a.webp", WEBP);
    put("desktop--learner--b.webp", WEBP);
    put("desktop--learner--not-webp.webp", Buffer.from("<svg onload=alert(1)>"));
    put("desktop--learner--huge.webp", Buffer.concat([WEBP, Buffer.alloc(100)]));
    put("notes.txt", WEBP);
    symlinkSync("/etc/hostname", join(dir, "desktop--learner--link.webp"));
    mkdirSync(join(dir, "desktop--learner--dir.webp"));

    expect(safeImages(dir, { ...LIMITS, fileBytes: 50 })).toEqual([
      "desktop--learner--a.webp",
      "desktop--learner--b.webp",
    ]);
    expect(safeImages(dir, { ...LIMITS, fileBytes: 50, files: 1 })).toHaveLength(1);
    expect(safeImages(dir, { ...LIMITS, fileBytes: 50, totalBytes: WEBP.length })).toHaveLength(1);
  });
});

describe("parseReport", () => {
  it("drops malformed rows and derives the file name", () => {
    const { shots } = parseReport(
      JSON.stringify({
        results: [
          row({ file: "../../evil.webp" }),
          row({ area: "<img>" }),
          row({ name: "a/../b" }),
          row({ outcome: "great" }),
          null,
        ],
      }),
    );
    expect(shots.map((s) => s.file)).toEqual(["desktop--learner--home.webp"]);
  });
});

describe("comment", () => {
  it("escapes untrusted text", () => {
    const out = code("</code><img src=x> @someone [l](http://x) #1 `t`\nnext");
    expect(out.slice(6, -7)).not.toMatch(/[<>@[\]()`:/\n]/);
    expect(out).toContain("&#64;someone");
  });

  it("counts outcomes and lists errored and overflowing pages first", () => {
    const body = comment([
      row(),
      row({ name: "orders", outcome: "redirected" }),
      row({ name: "cart", outcome: "errored", status: 500, problems: ["@team boom"] }),
      row({ viewport: "mobile", overflowX: 42 }),
    ]);
    expect(body.startsWith(MARKER)).toBe(true);
    expect(body).toContain("**2 ok, 1 redirected, 1 errored**");
    expect(body).not.toContain("@team");
    const needs = body.slice(body.indexOf("### Needs a look"), body.indexOf("<details>"));
    expect(needs).toContain("learner/cart (desktop)");
    expect(needs).toContain("42px wider than the phone screen");
    expect(needs).not.toContain("learner/orders");
  });

  it("pictures key and changed pages and only links the others", () => {
    const rows = [
      row(),
      row({ viewport: "mobile" }),
      row({ name: "orders", route: "/learn/orders" }),
    ];
    const img = 'alt="learner/orders (desktop)"';
    expect(comment(rows)).toContain('alt="learner/home (desktop)"');
    expect(comment(rows)).not.toContain(img);
    expect(comment(rows, { changed: new Set(["/learn/orders"]) })).toContain(img);
    expect(comment(rows, { images: new Set() })).not.toContain("<img");
  });

  it("stays under the size limit", () => {
    const rows = Array.from({ length: 200 }, (_, i) => row({ name: `p${i}`, outcome: "errored" }));
    const body = comment(rows, { limit: 4000 });
    expect(body.length).toBeLessThanOrEqual(4000);
    expect(body).toContain("Cut to fit");
  });

  it("maps changed files to routes", () => {
    expect([
      ...changedRoutes([
        "src/app/(learn)/learn/orders/page.tsx",
        "src/app/(marketing)/page.tsx",
        "src/app/(learn)/layout.tsx",
        "src/components/page.tsx",
      ]),
    ]).toEqual(["/learn/orders", "/"]);
  });
});
