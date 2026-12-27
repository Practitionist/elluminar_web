"use client";

import {
  Bold,
  Code,
  Heading1,
  Heading2,
  Link as LinkIcon,
  List,
  ListOrdered,
  type LucideIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { FormattedText } from "@/components/shared/formatted-text";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { type Format, formatEdit } from "@/lib/ui/markdown-edit";

const TOOLS: Array<{ format: Format; label: string; icon: LucideIcon; key?: string }> = [
  { format: "heading", label: "Heading", icon: Heading1 },
  { format: "subheading", label: "Subheading", icon: Heading2 },
  { format: "bold", label: "Bold", icon: Bold, key: "b" },
  { format: "code", label: "Code", icon: Code, key: "e" },
  { format: "link", label: "Link", icon: LinkIcon, key: "k" },
  { format: "bullets", label: "Bulleted list", icon: List },
  { format: "numbers", label: "Numbered list", icon: ListOrdered },
];

/** A text field for Markdown with buttons for the formatting and a preview. Its form reads it by `name`. */
export function FormattedTextEditor({
  id,
  name,
  label,
  defaultValue,
  maxLength,
  rows = 8,
  topHeading,
}: {
  id: string;
  name: string;
  label: string;
  defaultValue: string;
  maxLength: number;
  rows?: number;
  topHeading?: 2 | 3;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(defaultValue);
  const [preview, setPreview] = useState(false);

  function apply(format: Format) {
    const area = field.current;
    if (!area) return;
    const edit = formatEdit(area.value, area.selectionStart, area.selectionEnd, format);
    if (area.value.length - (edit.to - edit.from) + edit.insert.length > maxLength) return;
    area.focus();
    area.setSelectionRange(edit.from, edit.to);
    // Typed in as if by hand, so that undo takes it back. Deprecated, and without a successor.
    if (!document.execCommand("insertText", false, edit.insert)) {
      area.setRangeText(edit.insert, edit.from, edit.to);
      setText(area.value);
    }
    area.setSelectionRange(edit.selectFrom, edit.selectTo);
  }

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Formatting" className="flex flex-wrap gap-1">
          {TOOLS.map(({ format, label: tool, icon: Icon, key }) => (
            <Button
              key={format}
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={preview}
              aria-label={tool}
              title={key ? `${tool} (Ctrl+${key.toUpperCase()})` : tool}
              onClick={() => apply(format)}
            >
              <Icon />
            </Button>
          ))}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-pressed={preview}
          onClick={() => setPreview(!preview)}
        >
          Preview
        </Button>
      </div>
      {/* Stays in the form while the preview is open. */}
      <Textarea
        ref={field}
        id={id}
        name={name}
        rows={rows}
        maxLength={maxLength}
        value={text}
        hidden={preview}
        aria-describedby={`${id}-help`}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
          const tool = TOOLS.find((t) => t.key === e.key.toLowerCase());
          if (!tool) return;
          e.preventDefault();
          apply(tool.format);
        }}
      />
      {preview ? (
        <div
          role="region"
          aria-label={`Preview: ${label}`}
          className="min-h-24 rounded-lg border border-border p-4 text-sm"
        >
          {text.trim() ? (
            <FormattedText text={text} topHeading={topHeading} />
          ) : (
            <p className="text-muted-foreground">Nothing written yet.</p>
          )}
        </div>
      ) : null}
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        Select words and press a button. An empty line starts a new paragraph.
      </p>
    </div>
  );
}
