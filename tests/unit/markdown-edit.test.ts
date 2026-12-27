import { describe, expect, it } from "vitest";

import { type Format, formatEdit } from "@/lib/ui/markdown-edit";

/** `|` marks the selection before and after, as a person sees it in the field. */
function press(format: Format, marked: string) {
  const start = marked.indexOf("|");
  const end = marked.lastIndexOf("|") - (marked.lastIndexOf("|") > start ? 1 : 0);
  const text = marked.replaceAll("|", "");
  const edit = formatEdit(text, start, end, format);
  const after = text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
  return `${after.slice(0, edit.selectFrom)}|${after.slice(edit.selectFrom, edit.selectTo)}|${after.slice(edit.selectTo)}`;
}

describe("the buttons of the text editor", () => {
  it.each<[Format, string, string]>([
    ["bold", "a |b| c", "a **|b|** c"],
    ["bold", "a |", "a **|bold text|**"],
    ["code", "run |npm test|", "run `|npm test|`"],
    ["code", "see |a\nb| end", "see \n```\n|a\nb|\n```\n end"],
    ["link", "the |guide|", "the [guide](|https://|)"],
    ["link", "|https://a.test/x|", "[|link text|](https://a.test/x)"],
    ["link", "|", "[link text](|https://|)"],
    ["heading", "one\ntw|o\nthree", "one\n# two||\nthree"],
    ["subheading", "# On|e", "## One||"],
    ["bullets", "|a\n\nb|\nc", "|- a\n\n- b|\nc"],
    ["numbers", "|- a\n- b|", "|1. a\n2. b|"],
    ["bullets", "|", "- ||"],
  ])("%s on %j", (format, before, after) => {
    expect(press(format, before)).toBe(after);
  });
});
