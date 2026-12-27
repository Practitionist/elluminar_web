import type { ReactNode } from "react";
import { prerenderToNodeStream } from "react-dom/static";

/** The HTML of a page as the server makes it. Components that load their own data are waited for. */
export async function renderPage(page: ReactNode | Promise<ReactNode>): Promise<string> {
  let failure: unknown;
  const { prelude } = await prerenderToNodeStream(await page, {
    onError: (error) => {
      failure ??= error;
    },
  });
  let html = "";
  for await (const chunk of prelude) html += String(chunk);
  if (failure) throw failure;
  return html;
}

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#x27;": "'",
};

/** What a person reads of it. */
export const textOf = (html: string) =>
  html
    .replace(/<!--.*?-->/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:amp|lt|gt|quot|#x27);/g, (entity) => ENTITIES[entity]!)
    .replace(/\s+/g, " ")
    .trim();

/** The text of each cell of each body row of every table on the page. */
export const tableRows = (html: string) =>
  [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)]
    .map(([, row]) => [...row!.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map(([, cell]) => textOf(cell!)))
    .filter((cells) => cells.length > 0);
