/** What the buttons of the text editor do to the text. Pure, so it is tested without a browser. */

export type Format = "heading" | "subheading" | "bold" | "code" | "link" | "bullets" | "numbers";

/** Puts `insert` in place of the characters from `from` to `to`, then selects from `selectFrom` to `selectTo`. */
export type TextEdit = {
  from: number;
  to: number;
  insert: string;
  selectFrom: number;
  selectTo: number;
};

const LINE_START: Partial<Record<Format, (index: number) => string>> = {
  heading: () => "# ",
  subheading: () => "## ",
  bullets: () => "- ",
  numbers: (index) => `${index + 1}. `,
};
const ANY_LINE_START = /^(?:#{1,6} |[-*] |\d+\. )/;

/** The change for one button, on the selection from `start` to `end`. */
export function formatEdit(text: string, start: number, end: number, format: Format): TextEdit {
  const prefix = LINE_START[format];
  if (prefix) {
    // Whole lines. One kind replaces another, so a heading turned into a list is not both.
    const from = text.lastIndexOf("\n", start - 1) + 1;
    const lineEnd = text.indexOf("\n", end);
    const to = lineEnd < 0 ? text.length : lineEnd;
    let index = 0;
    const lines = text.slice(from, to).split("\n");
    const insert = lines
      .map((line) =>
        line.trim() === "" && lines.length > 1 ? line : prefix(index++) + line.replace(ANY_LINE_START, ""),
      )
      .join("\n");
    const at = from + insert.length;
    return { from, to, insert, selectFrom: lines.length > 1 ? from : at, selectTo: at };
  }

  const selected = text.slice(start, end);
  const around = (before: string, inner: string, after: string): TextEdit => ({
    from: start,
    to: end,
    insert: before + inner + after,
    selectFrom: start + before.length,
    selectTo: start + before.length + inner.length,
  });
  if (format === "bold") return around("**", selected || "bold text", "**");
  if (format === "code") {
    if (!selected.includes("\n")) return around("`", selected || "code", "`");
    const newLine = (missing: boolean) => (missing ? "\n" : "");
    return around(
      `${newLine(start > 0 && text[start - 1] !== "\n")}\`\`\`\n`,
      selected.replace(/\n$/, ""),
      `\n\`\`\`${newLine(end < text.length && text[end] !== "\n")}`,
    );
  }
  // Link: the address is what is still missing, so it is selected.
  const label = /^https?:\/\/\S+$/.test(selected) ? "link text" : selected || "link text";
  const address = label === selected || !selected ? "https://" : selected;
  const insert = `[${label}](${address})`;
  const addressAt = start + label.length + 3;
  return address === selected
    ? { from: start, to: end, insert, selectFrom: start + 1, selectTo: start + 1 + label.length }
    : { from: start, to: end, insert, selectFrom: addressAt, selectTo: addressAt + address.length };
}
