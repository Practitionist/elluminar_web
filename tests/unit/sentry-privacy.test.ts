import { describe, expect, it } from "vitest";

import {
  scrubPayload,
  scrubText,
  SENTRY_DATA_COLLECTION,
  sentryPrivacyOptions,
  urlCarriesToken,
} from "@/lib/sentry-privacy";

const INVITE = "Zk3v9QeT1bYxH7mN0pLr5sUw8aCdEfGhIjKlMnOpQrS";
const RESET = "a1B2c3D4e5F6g7H8i9J0k1L2";
// Joined at run time so the leak scan does not mistake this made-up token for a real one.
const JWT = ["eyJhbGciOiJIUzI1NiJ9", "eyJlbWFpbCI6ImFAYi5jIn0", "c2lnbmF0dXJl"].join(".");

describe("SENTRY_DATA_COLLECTION", () => {
  // An omitted field is collected, so the list of fields is part of the contract.
  it("states every field, and turns personal data off", () => {
    expect(SENTRY_DATA_COLLECTION).toMatchObject({
      userInfo: false,
      cookies: false,
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      databaseQueryData: false,
      stackFrameVariables: false,
    });
    expect(SENTRY_DATA_COLLECTION.httpHeaders.response).toBe(false);
    for (const header of SENTRY_DATA_COLLECTION.httpHeaders.request.allow) {
      expect(header).not.toMatch(/cookie|auth|forwarded|ip|referer/i);
    }
  });
});

describe("scrubText", () => {
  it.each([
    [`https://x.test/reset-password?token=${RESET}`, "https://x.test/reset-password"],
    [`GET /api/auth/verify-email?token=${JWT}&callbackURL=%2Flearn`, "GET /api/auth/verify-email"],
    [`/accept-invitation/${INVITE}`, "/accept-invitation/[Filtered]"],
    [`/invitation-reminders/${INVITE}.${INVITE}`, "/invitation-reminders/[Filtered]"],
    [`/unsubscribe/${INVITE}.due-soon.${INVITE}`, "/unsubscribe/[Filtered]"],
    [`/api/auth/reset-password/${RESET}`, "/api/auth/reset-password/[Filtered]"],
    [`/sign-in?next=%2Faccept-invitation%2F${INVITE}`, "/sign-in"],
    [`next=%2Faccept-invitation%2F${INVITE}`, "next=%2Faccept-invitation%2F[Filtered]"],
    [`token=${JWT}`, "token=[Filtered]"],
    [`?a=1&token=${RESET}`, "?a=1&token=[Filtered]"],
    ["GET https://api.pwnedpasswords.com/range/5BAA6", "GET https://api.pwnedpasswords.com/range/[Filtered]"],
  ])("%s", (input, expected) => {
    expect(scrubText(input)).toBe(expected);
    expect(scrubText(expected)).toBe(expected);
  });

  it("keeps ordinary text and route names", () => {
    for (const text of ["/accept-invitation/[id]", "/learn/courses/42", "Is this ok? Yes.", ""]) {
      expect(scrubText(text)).toBe(text);
    }
  });
});

describe("urlCarriesToken", () => {
  it("recognises credential links, encoded ones included", () => {
    expect(urlCarriesToken(`https://x.test/accept-invitation/${INVITE}`)).toBe(true);
    expect(urlCarriesToken(`https://x.test/sign-in?next=%2Faccept-invitation%2F${INVITE}`)).toBe(true);
    expect(urlCarriesToken(`https://x.test/reset-password?token=${RESET}`)).toBe(true);
    expect(urlCarriesToken("https://x.test/courses?q=token")).toBe(false);
  });
});

describe("the init hooks", () => {
  const url = `https://x.test/accept-invitation/${INVITE}`;

  it("remove tokens from every part of an event, and leave stack frames intact", () => {
    const frame = { filename: "app:///chunks/reset-password/page-0123456789abcdef.js" };
    const event = {
      transaction: `/accept-invitation/${INVITE}`,
      request: { url, headers: { Referer: url } },
      breadcrumbs: [{ category: "navigation", data: { from: url, to: "/learn" } }],
      contexts: { nextjs: { request_path: url } },
      spans: [{ description: `GET ${url}`, data: { "http.url": url } }],
      exception: { values: [{ value: `failed at ${url}`, stacktrace: { frames: [frame] } }] },
    };
    for (const scrubbed of [
      sentryPrivacyOptions.beforeSend(event as never),
      sentryPrivacyOptions.beforeSendTransaction(event as never),
      sentryPrivacyOptions.beforeSendSpan(event as never),
      sentryPrivacyOptions.beforeSendLog(event as never),
    ]) {
      const json = JSON.stringify(scrubbed);
      expect(json).not.toContain(INVITE);
      expect(json).toContain(frame.filename);
    }
    // The caller's object is not modified.
    expect(event.request.url).toBe(url);
  });

  it("leave live SDK objects alone", () => {
    const metadata = { scope: new Map([["url", url]]) };
    const scrubbed = scrubPayload({ sdkProcessingMetadata: metadata });
    expect(scrubbed.sdkProcessingMetadata).toBe(metadata);
  });
});
