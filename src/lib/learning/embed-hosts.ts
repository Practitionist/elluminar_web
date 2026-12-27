/**
 * The sites an EMBED lesson may show. One list for both sides: the action and the page refuse any other address
 * (`embedUrlSchema`), and `next.config.ts` lets the browser open frames of these hosts only. No imports, because the
 * build configuration reads it.
 *
 * To add a site: check that its embed address allows being framed, then add its exact host.
 */
export const EMBED_SITES: ReadonlyArray<{ name: string; host: string; path?: string }> = [
  // A `watch` address refuses to be framed.
  { name: "YouTube", host: "www.youtube.com", path: "/embed/" },
  { name: "YouTube", host: "www.youtube-nocookie.com", path: "/embed/" },
  { name: "Vimeo", host: "player.vimeo.com" },
  { name: "Loom", host: "www.loom.com", path: "/embed/" },
  { name: "Google Docs, Sheets, Slides and Forms", host: "docs.google.com" },
  { name: "Google Drive", host: "drive.google.com" },
  { name: "Figma", host: "embed.figma.com" },
  { name: "Figma", host: "www.figma.com", path: "/embed" },
  { name: "CodeSandbox", host: "codesandbox.io", path: "/embed/" },
  { name: "StackBlitz", host: "stackblitz.com" },
];

const NAMES = [...new Set(EMBED_SITES.map((site) => site.name))].join(", ");
export const EMBED_HELP = `Use the address from the site's own Share or Embed option. It works with ${NAMES}.`;

/** For the `frame-src` of the content security policy. */
export const EMBED_FRAME_SOURCES = [...new Set(EMBED_SITES.map((site) => `https://${site.host}`))];

export function isAllowedEmbed(address: string): boolean {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    url.port === "" &&
    EMBED_SITES.some((site) => site.host === url.hostname && url.pathname.startsWith(site.path ?? "/"))
  );
}
