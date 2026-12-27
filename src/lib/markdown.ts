import { Lexer, Tokenizer, type Token } from "marked";

/**
 * Reads the Markdown of a lesson or a description. `marked` only splits the text into parts; the page is built from
 * them by `src/components/shared/formatted-text.tsx`. Its HTML output is never used, so nothing in a text acts as HTML.
 *
 * Only what an author is offered counts: headings, lists, links, code, bold, italics with `*`, and a line. Everything
 * else in Markdown is switched off and stays visible as typed, so a text written before there was formatting keeps its
 * words and its lines.
 */

/** Deeper than anyone writes, and far from what could exhaust the memory of the server. */
const MAX_DEPTH = 8;

class TextTokenizer extends Tokenizer {
  private depth = 0;

  private nested<T>(read: () => T): T | undefined {
    if (this.depth >= MAX_DEPTH) return undefined;
    this.depth += 1;
    try {
      return read();
    } finally {
      this.depth -= 1;
    }
  }

  override list(src: string) {
    return this.nested(() => super.list(src));
  }
  override link(src: string) {
    return this.nested(() => super.link(src));
  }
  /** `__init__` and `snake_case` are names in a text about code, not bold or italics. */
  override emStrong(src: string, maskedSrc: string, prevChar?: string) {
    return src.startsWith("_") ? undefined : this.nested(() => super.emStrong(src, maskedSrc, prevChar));
  }
  /** A backslash before anything else is part of a path or a pattern. */
  override escape(src: string) {
    return /^\\[*`#[\]-]/.test(src) ? super.escape(src) : undefined;
  }

  // Switched off. Each of these would hide or move words of a plain text, or let HTML in.
  override html() {
    return undefined;
  }
  override tag() {
    return undefined;
  }
  /** Code by indentation. */
  override code() {
    return undefined;
  }
  /** A heading by a line of dashes under it. */
  override lheading() {
    return undefined;
  }
  override def() {
    return undefined;
  }
  override reflink() {
    return undefined;
  }
  override table() {
    return undefined;
  }
  override blockquote() {
    return undefined;
  }
  override del() {
    return undefined;
  }
}

/** The parts of a text, or null when it can't be read as Markdown: it is then shown as typed. */
export function parseMarkdown(text: string): Token[] | null {
  try {
    // Line breaks count, as they did in plain texts.
    return new Lexer({ gfm: true, breaks: true, tokenizer: new TextTokenizer() }).lex(text);
  } catch {
    return null;
  }
}

/** The address of a link, or null when it is not a web or mail address. */
export function safeHref(href: string): string | null {
  if (!URL.canParse(href)) return null;
  const url = new URL(href);
  return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null;
}

/**
 * A path on our own site, or null. Only a text that we write ourselves may use one (`ownSite` of `FormattedText`).
 * `//host` and `/\\host` lead elsewhere, so the address is read as a browser would read it.
 */
export function sitePath(href: string): string | null {
  const base = "https://site.invalid";
  if (!href.startsWith("/") || !URL.canParse(href, base)) return null;
  const url = new URL(href, base);
  return url.origin === base ? `${url.pathname}${url.search}${url.hash}` : null;
}

const childrenOf = (token: Token): Token[] =>
  token.type === "list" ? token.items : "tokens" in token && token.tokens ? token.tokens : [];

/** The words without the formatting, for a search result or a shared link. */
export function markdownToText(text: string): string {
  const words = (token: Token): string => {
    if (token.type === "br" || token.type === "space" || token.type === "hr") return "\n";
    if (token.type === "link" && !safeHref(token.href)) return token.raw;
    const inside = childrenOf(token);
    const own = inside.length > 0 ? inside.map(words).join("") : "text" in token ? token.text : token.raw;
    return ["paragraph", "heading", "list_item", "code"].includes(token.type) ? `${own}\n` : own;
  };
  return (parseMarkdown(text)?.map(words).join("") ?? text).trim();
}
