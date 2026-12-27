import { createElement as h } from "react";
import { describe, expect, it } from "vitest";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { renderPage, textOf } from "../support/render";

/** What the closed list reads. */
const closed = async (value: string, items: [string, string][], placeholder?: string) => {
  const html = await renderPage(
    h(
      Select,
      { value },
      h(SelectTrigger, null, h(SelectValue, { placeholder })),
      h(
        SelectContent,
        null,
        h(
          SelectGroup,
          null,
          items.map(([id, words]) => h(SelectItem, { key: id, value: id }, words)),
        ),
      ),
    ),
  );
  return textOf(/<span[^>]*data-slot="select-value"[^>]*>(.*?)<\/span>/s.exec(html)![1]!);
};

const CATEGORY = "3f0c8a52-6c1e-4d7b-9a55-0d2b7c9e1f10";
const LEVELS: [string, string][] = [
  ["BEGINNER", "Beginner"],
  ["INTERMEDIATE", "Intermediate"],
];

describe("a closed choice list", () => {
  it("shows the name of a chosen record, not its id", async () => {
    expect(await closed(CATEGORY, [[CATEGORY, "Web development"]])).toBe("Web development");
  });

  it("shows the words of a chosen option, not the stored value", async () => {
    expect(await closed("INTERMEDIATE", LEVELS)).toBe("Intermediate");
  });

  it("shows the placeholder when the value is empty", async () => {
    expect(await closed("", LEVELS, "Pick one")).toBe("Pick one");
  });
});
