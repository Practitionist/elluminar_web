import { describe, expect, it } from "vitest";

import { upsertLessonSchema } from "@/lib/validation/course";
import { submitAssignmentSchema } from "@/lib/validation/learning";
import { updateTenantSettingsSchema } from "@/lib/validation/tenant";
import { httpUrlSchema, optionalHttpUrlSchema } from "@/lib/validation/url";

const ID = "0198c0de-0000-7000-8000-000000000001";
const HOSTILE = [
  "javascript:alert(1)",
  "JavaScript:alert(1)//https://example.com",
  "data:text/html,<script>alert(1)</script>",
  "vbscript:msgbox(1)",
  "file:///etc/passwd",
  "ftp://example.com/x",
];

describe("links people type are http(s) only", () => {
  it("accepts ordinary links and an empty optional field", () => {
    expect(httpUrlSchema.safeParse("https://github.com/a/b?c=d#e").success).toBe(true);
    expect(httpUrlSchema.safeParse("http://localhost:3000/x").success).toBe(true);
    expect(optionalHttpUrlSchema.safeParse("").success).toBe(true);
    expect(optionalHttpUrlSchema.safeParse(undefined).success).toBe(true);
  });

  it.each(HOSTILE)("refuses %s in every form that stores a link", (url) => {
    expect(httpUrlSchema.safeParse(url).success).toBe(false);
    expect(
      submitAssignmentSchema.safeParse({ courseId: ID, lessonId: ID, repoUrl: url }).success,
    ).toBe(false);
    expect(submitAssignmentSchema.safeParse({ courseId: ID, lessonId: ID, url }).success).toBe(
      false,
    );
    expect(
      updateTenantSettingsSchema.safeParse({
        tenantSlug: "a-school",
        displayName: "A school",
        socials: { website: url },
      }).success,
    ).toBe(false);
    expect(
      upsertLessonSchema.safeParse({
        tenantSlug: "a-school",
        courseId: ID,
        sectionId: ID,
        type: "VIDEO",
        title: "Lesson",
        externalVideoUrl: url,
      }).success,
    ).toBe(false);
  });
});
