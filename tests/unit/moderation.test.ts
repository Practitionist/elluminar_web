import { createElement } from "react";
import { describe, expect, it } from "vitest";

import { LessonEmbed } from "@/components/learning/lesson-body";
import { differs } from "@/lib/moderation";
import { reviewCourseSchema } from "@/lib/validation/course";
import { parseRevision, reasonSchema, revisionKey, searchTerm } from "@/lib/validation/moderation";

import { renderPage } from "../support/render";

describe("the reason of a decision", () => {
  it("is a sentence, not blanks", () => {
    expect(reasonSchema.safeParse("              ").success).toBe(false);
    expect(reasonSchema.safeParse("no").success).toBe(false);
    expect(reasonSchema.parse("  Lesson 2 is copied.  ")).toBe("Lesson 2 is copied.");
  });

  it("is needed to send a course back, and not to publish it", () => {
    const about = {
      courseId: "0190a5f0-0000-7000-8000-000000000001",
      seen: { updatedAt: new Date(), changedAt: null },
    };
    expect(reviewCourseSchema.safeParse({ ...about, decision: "PUBLISHED" }).success).toBe(true);
    expect(reviewCourseSchema.safeParse({ ...about, decision: "DRAFT" }).success).toBe(false);
    expect(
      reviewCourseSchema.safeParse({ ...about, decision: "DRAFT", reason: "Lesson 2 is empty." }).success,
    ).toBe(true);
  });
});

describe("the revision in the address of a review", () => {
  it("comes back as it went in, and anything else starts a new review", () => {
    const updatedAt = new Date("2027-01-02T03:04:05.678Z");
    for (const changedAt of [null, new Date("2027-01-02T04:00:00.001Z")]) {
      expect(parseRevision(revisionKey({ updatedAt, changedAt }))).toEqual({ updatedAt, changedAt });
    }
    for (const bad of [undefined, "", "latest", "12", "1-2-3", ["1-2"], "9999999999999999-0"]) {
      expect(parseRevision(bad)).toBeNull();
    }
  });
});

describe("finding something on sale", () => {
  it("takes a title as typed and the last part of a link", () => {
    expect(searchTerm("  Data pipelines ")).toBe("Data pipelines");
    expect(searchTerm("https://example.test/courses/northwind/data-pipelines?ref=1#top")).toBe("data-pipelines");
    expect(searchTerm("/projects/northwind/api-gateway/")).toBe("api-gateway");
    expect(searchTerm("/")).toBe("");
  });
});

describe("whether a form changes something", () => {
  it("compares values, and leaves out what the form does not send", () => {
    expect(differs("Old", "New")).toBe(true);
    expect(differs(["a", "b"], ["a", "b"])).toBe(false);
    expect(differs(null, "")).toBe(false);
    expect(differs("Kept", undefined)).toBe(false);
  });
});

describe("a page from another site in a lesson", () => {
  const show = (body: string | null) => renderPage(createElement(LessonEmbed, { title: "Demo", body }));

  it("is sandboxed and never learns the address of the course", async () => {
    const html = await show("https://player.vimeo.com/video/1");
    expect(html).toContain('sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"');
    // The name of this site and nothing after it. With no name at all, YouTube refuses to play.
    expect(html).toContain('referrerPolicy="strict-origin"');
  });

  it("is not opened at an address that is not https or not on the list", async () => {
    for (const body of ["javascript:alert(1)", "http://player.vimeo.com/video/1", "https://example.test", "", null]) {
      expect(await show(body)).not.toContain("<iframe");
    }
  });
});
