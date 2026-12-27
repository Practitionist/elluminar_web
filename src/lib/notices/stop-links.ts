import "server-only";

import { createHmac } from "node:crypto";

import { z } from "zod";

import { env } from "@/env";
import { constantTimeEqual, readBodyCapped } from "@/lib/http-guards";
import { isNoticeKind, isStoppableEmail, type StoppableEmailKind } from "@/lib/notices/kinds";

/**
 * The link in an email that stops emails of its kind, without signing in. It is signed with the application's secret and
 * names one person and one kind, so it can switch that one off and nothing else, and it never switches anything on.
 */
type Subject = { userId: string; kind: StoppableEmailKind };

/** Where an email can be stopped. */
export type StopLinks = {
  /** The page that asks for a button press. Null when the text of the email already has it. */
  page: string | null;
  /** For the mail program's own button, which sends a POST that acts at once (RFC 8058). */
  oneClick: string;
};

const uuidSchema = z.uuid();

export function stopToken({ userId, kind }: Subject): string {
  const signature = createHmac("sha256", env.BETTER_AUTH_SECRET)
    .update(`notice-stop:${userId}:${kind}`)
    .digest("base64url");
  return `${userId}.${kind}.${signature}`;
}

/** Null when we did not make the link, or its kind can no longer be switched off. */
export function readStopToken(token: string): Subject | null {
  const [userId = "", kind = ""] = token.split(".");
  if (!uuidSchema.safeParse(userId).success || !isNoticeKind(kind) || !isStoppableEmail(kind)) return null;
  return constantTimeEqual(token, stopToken({ userId, kind })) ? { userId, kind } : null;
}

export function stopLinks(subject: Subject): StopLinks {
  const token = stopToken(subject);
  const app = env.NEXT_PUBLIC_APP_URL;
  return { page: `${app}/unsubscribe/${token}`, oneClick: `${app}/api/unsubscribe?token=${token}` };
}

/**
 * The two ways to press "stop": the button of `page`, a form with the token in its body, and a mail program, which posts
 * to the address in the email's header, with the token in it. Only a POST acts, because link scanners open links; a GET of
 * the header's address, which older mail programs open in a browser, goes to the page. The signed token is the whole
 * permission, so there is no session to check. `stop` says whether we made the token. It gets the fields of the page's form
 * too; a mail program sends none that count.
 */
export function stopRoute(
  page: `/${string}`,
  stop: (token: string, form: URLSearchParams) => Promise<boolean>,
) {
  const seeOther = (path: string) =>
    // Relative, and 303, so the browser opens the answer with a GET.
    new Response(null, { status: 303, headers: { Location: path, "Cache-Control": "no-store" } });
  const refuse = () => new Response("This link doesn't work.", { status: 400 });
  const tokenInUrl = (request: Request) => new URL(request.url).searchParams.get("token");
  return {
    async GET(request: Request) {
      const token = tokenInUrl(request);
      return token ? seeOther(`${page}/${encodeURIComponent(token)}`) : refuse();
    },
    async POST(request: Request) {
      const fromMailProgram = tokenInUrl(request);
      const form = new URLSearchParams(fromMailProgram ? "" : ((await readBodyCapped(request, 2_048)) ?? ""));
      if (!(await stop(fromMailProgram ?? form.get("token") ?? "", form))) return refuse();
      // A mail program does not follow a redirect.
      return fromMailProgram ? new Response("Stopped.") : seeOther(`${page}/stopped`);
    },
  };
}
