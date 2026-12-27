import { createHmac, randomBytes, randomUUID } from "node:crypto";

import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { Client } from "pg";

import type { ReceivedEmail } from "./stand-ins";

/** Who the browser tests act as. Only set-up touches the database; what is tested goes through the screens. */

const STAND_INS = "http://127.0.0.1:3199";
const APP = "http://localhost:3100";

function setting(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: these tests need the app's own database and secret`);
  return value;
}

/** Runs one query. It refuses a database that is not on this machine. */
export async function query<Row extends object>(sql: string, params: unknown[] = []): Promise<Row[]> {
  const connectionString = setting("DIRECT_URL");
  if (!["localhost", "127.0.0.1"].includes(new URL(connectionString).hostname)) {
    throw new Error("Refusing to run against a database that is not local.");
  }
  const client = new Client({ connectionString });
  await client.connect();
  try {
    return (await client.query<Row>(sql, params)).rows;
  } finally {
    await client.end();
  }
}

/** A browser of their own, with the cookie banner answered: it covers the bottom of every page. */
export async function visitor(browser: Browser): Promise<BrowserContext> {
  const context = await browser.newContext({ baseURL: APP });
  await context.addCookies([{ name: "cookie_consent", value: "essential", url: APP }]);
  return context;
}

/** A browser in which this person has signed in. Signing up by hand is in `enterprise.spec.ts`. */
export async function signedIn(browser: Browser, email: string): Promise<BrowserContext> {
  const [user] = await query<{ id: string }>("select id from users where email = $1", [email]);
  if (!user) throw new Error(`no user ${email}`);
  const token = randomBytes(24).toString("base64url");
  await query(
    `insert into sessions (id, token, user_id, expires_at, updated_at)
     values ($1, $2, $3, now() + interval '1 day', now())`,
    [randomUUID(), token, user.id],
  );
  const signature = createHmac("sha256", setting("BETTER_AUTH_SECRET")).update(token).digest("base64");
  const context = await visitor(browser);
  await context.addCookies([
    {
      name: "better-auth.session_token",
      value: encodeURIComponent(`${token}.${signature}`),
      url: APP,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  return context;
}

/** Someone with a confirmed account and nothing in it. */
export async function newLearner(browser: Browser): Promise<BrowserContext> {
  const email = uniqueEmail("learner");
  await query(
    `insert into users (id, name, email, email_verified, adult_confirmed_at, updated_at)
     values ($1, 'Lata Learner', $2, true, now(), now())`,
    [randomUUID(), email],
  );
  return signedIn(browser, email);
}

/** Never used before, so a test that is tried again starts clean. */
export const uniqueEmail = (who: string) => `${who}-${randomBytes(4).toString("hex")}@rehearsal.test`;

/** Waits for the newest email to this address in which `pattern` is found, and returns what its group matched. */
export async function fromEmail(email: string, pattern: RegExp): Promise<string> {
  let found: string | undefined;
  await expect
    .poll(
      async () => {
        const response = await fetch(`${STAND_INS}/emails?to=${encodeURIComponent(email)}`);
        const received = (await response.json()) as ReceivedEmail[];
        found = received.flatMap(({ text }) => pattern.exec(text)?.[1] ?? []).at(-1);
        return found;
      },
      { message: `an email to ${email} with ${pattern}`, timeout: 15_000 },
    )
    .toBeTruthy();
  return found!;
}

/** Opens a page and waits until its buttons work: a click before that would be lost. */
export async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}
