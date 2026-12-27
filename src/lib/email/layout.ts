/**
 * The one look of every email: the brand name, the words, at most one button, and why it came.
 * Plain HTML strings, without images. Pure and with relative imports only, so the screenshot run
 * in CI can draw it too.
 *
 * Everything in `text`, `why` and the button is escaped. A link is made only for an address of our
 * own site, so nothing a person typed becomes a link to somewhere else.
 */
import { BRAND } from "../brand";

export type EmailContent = {
  /** The message as plain text. A blank line starts a new paragraph. */
  text: string;
  /** Why this person got the email, as a sentence. */
  why: string;
  /** The one thing to do. `url` is a page of ours. */
  action?: { label: string; url: string };
  /** The page of ours that stops emails of this kind. */
  stopUrl?: string;
};

const HTML_ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => HTML_ENTITIES[char]!);

/** An address, without the punctuation that ends the sentence around it. */
const ADDRESS = /(https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]])/g;

const isOurs = (url: string, appUrl: string) => url.startsWith(`${appUrl}/`);

/** The first address of our own site in a message, for a stored email that has only its text. */
export const firstOwnLink = (text: string, appUrl: string) =>
  text.match(ADDRESS)?.find((url) => isOurs(url, appUrl));

// Colours of the site (src/app/globals.css) as hex, which mail clients understand.
const STYLE = `
  body { margin: 0; padding: 0; background: #f4f4f6; }
  .page { background: #f4f4f6; }
  .card { background: #ffffff; border: 1px solid #e6e6ea; }
  .text { color: #1c1c20; }
  .muted { color: #66666f; }
  .link { color: #b0006f; }
  .button { background: #c4007c; color: #ffffff; }
  @media (prefers-color-scheme: dark) {
    body, .page { background: #121214 !important; }
    .card { background: #1c1c20 !important; border-color: #34343a !important; }
    .text { color: #f3f3f5 !important; }
    .muted { color: #a5a5ae !important; }
    .link { color: #ff8ac9 !important; }
    .button { background: #ff6fbc !important; color: #1d0612 !important; }
  }
`;

const STOP = "Stop emails of this kind";

function paragraphHtml(paragraph: string, appUrl: string) {
  // `split` with one group puts the addresses at the odd places.
  return paragraph
    .split(ADDRESS)
    .map((part, i) =>
      i % 2 === 1 && isOurs(part, appUrl)
        ? `<a class="link" style="color:#b0006f" href="${escapeHtml(part)}">${escapeHtml(part)}</a>`
        : escapeHtml(part),
    )
    .join("")
    .replace(/\n/g, "<br>");
}

export function renderEmail(
  subject: string,
  { text, why, action, stopUrl }: EmailContent,
  appUrl: string,
): { text: string; html: string } {
  const paragraphs = text
    .split(/\n{2,}/)
    .filter(Boolean)
    .map(
      (p) =>
        `<p class="text" style="margin:0 0 16px;font-size:16px;line-height:24px;color:#1c1c20">${paragraphHtml(p, appUrl)}</p>`,
    )
    .join("\n");
  const button =
    action && isOurs(action.url, appUrl)
      ? `<p style="margin:8px 0 8px"><a class="button" href="${escapeHtml(action.url)}" style="display:inline-block;padding:12px 22px;border-radius:999px;background:#c4007c;color:#ffffff;font-size:16px;font-weight:700;text-decoration:none">${escapeHtml(action.label)}</a></p>`
      : "";
  const stop = stopUrl
    ? `<br><a class="link" href="${escapeHtml(stopUrl)}" style="color:#b0006f">${STOP}</a>`
    : "";
  const font = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

  return {
    text: `${text}\n\n--\n${why}\n${stopUrl ? `${STOP}: ${stopUrl}\n` : ""}${BRAND.name}: ${BRAND.tagline}`,
    html: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(subject)}</title>
<style>${STYLE}</style>
</head>
<body class="page" style="margin:0;padding:0;background:#f4f4f6;${font}">
<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f6">
<tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;text-align:left;${font}">
<tr><td class="text" style="padding:0 4px 16px;font-size:20px;font-weight:800;color:#1c1c20">${escapeHtml(BRAND.name)}</td></tr>
<tr><td class="card" style="padding:24px 24px 8px;border:1px solid #e6e6ea;border-radius:16px;background:#ffffff;overflow-wrap:anywhere;word-break:break-word">
${paragraphs}
${button}
</td></tr>
<tr><td class="muted" style="padding:16px 4px 0;font-size:13px;line-height:19px;color:#66666f">${escapeHtml(why)}${stop}<br>${escapeHtml(BRAND.name)}: ${escapeHtml(BRAND.tagline)}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`,
  };
}
