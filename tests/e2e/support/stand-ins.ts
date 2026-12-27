import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";

/**
 * Local stand-ins for the two services the browser tests need: the one that sends email (Resend) and the
 * one that stores files (Supabase Storage). The application is not told that it is being tested: its
 * vendors' own address settings point here (`playwright.config.ts`), so no email leaves the machine and
 * no key is needed. They keep everything in memory and answer only what the application asks.
 *
 * `GET /emails?to=<address>` gives the tests what that person received, oldest first.
 */

export type ReceivedEmail = { to: string; subject: string; text: string };

const OBJECT = "/storage/v1/object/";
const SIGNED = `${OBJECT}sign/`;

async function readBody(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

export function createStandIns() {
  const emails: ReceivedEmail[] = [];
  const files = new Map<string, { body: Buffer; type: string }>();

  return createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const path = decodeURIComponent(url.pathname);
    const json = (body: unknown, status = 200) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };

    if (path === "/") return json({ ok: true });

    if (path === "/emails" && request.method === "POST") {
      const message = JSON.parse((await readBody(request)).toString()) as {
        to: string | string[];
        subject: string;
        text?: string;
      };
      for (const to of [message.to].flat()) {
        emails.push({ to, subject: message.subject, text: message.text ?? "" });
      }
      return json({ id: randomUUID() });
    }
    if (path === "/emails") {
      return json(emails.filter((email) => email.to === url.searchParams.get("to")));
    }

    if (path.startsWith(SIGNED)) {
      const name = path.slice(SIGNED.length);
      const file = files.get(name);
      if (!file) return json({ statusCode: "404", error: "not_found", message: "Object not found" }, 400);
      if (request.method === "POST") {
        return json({ signedURL: `/object/sign/${encodeURI(name)}?token=stand-in` });
      }
      const filename = url.searchParams.get("download");
      response.writeHead(200, {
        "content-type": file.type,
        ...(filename ? { "content-disposition": `attachment; filename="${filename}"` } : {}),
      });
      return response.end(file.body);
    }
    if (path.startsWith(OBJECT) && request.method === "POST") {
      const name = path.slice(OBJECT.length);
      files.set(name, {
        body: await readBody(request),
        type: request.headers["content-type"] ?? "application/octet-stream",
      });
      return json({ Id: randomUUID(), Key: name });
    }

    json({ message: `the stand-in does not answer ${request.method} ${path}` }, 501);
  });
}

if (process.argv[1]?.endsWith("stand-ins.ts")) {
  createStandIns().listen(Number(process.env.STAND_INS_PORT), "127.0.0.1");
}
