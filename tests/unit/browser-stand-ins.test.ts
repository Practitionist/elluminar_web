import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import { createClient } from "@supabase/supabase-js";
import { Resend } from "resend";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { createStandIns } from "../e2e/support/stand-ins";

/** The browser tests' stand-ins answer the vendors' own libraries, so an upgrade that asks otherwise is seen here. */

let server: Server;
let address: string;

beforeAll(async () => {
  server = createStandIns();
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  vi.unstubAllEnvs();
  server.close();
});

it("receives an email sent through Resend's address setting, and keeps it for its reader", async () => {
  vi.stubEnv("RESEND_BASE_URL", address);
  const { data, error } = await new Resend("not-a-real-key").emails.send({
    from: "a@example.test",
    to: "asha@rehearsal.test",
    subject: "Your code",
    text: "Your code: 123456",
  });
  expect(error).toBeNull();
  expect(data?.id).toBeTruthy();
  const read = async (to: string) => (await fetch(`${address}/emails?to=${to}`)).json();
  expect(await read("asha@rehearsal.test")).toEqual([
    { to: "asha@rehearsal.test", subject: "Your code", text: "Your code: 123456" },
  ]);
  expect(await read("someone@rehearsal.test")).toEqual([]);
});

it("stores a report and gives it back as a download", async () => {
  const bucket = createClient(address, "not-a-real-key", { auth: { persistSession: false } }).storage.from(
    "submissions",
  );
  const path = "college/1/completion report.csv";
  const csv = Buffer.from("Student,Email\nAsha,asha@rehearsal.test");
  const uploaded = await bucket.upload(path, csv, { contentType: "text/csv", upsert: true });
  expect(uploaded.error).toBeNull();
  const signed = await bucket.createSignedUrl(path, 600, { download: "completion.csv" });
  expect(signed.error).toBeNull();
  const file = await fetch(signed.data!.signedUrl);
  expect(file.headers.get("content-disposition")).toBe('attachment; filename="completion.csv"');
  expect(await file.text()).toBe(csv.toString());
  expect((await bucket.createSignedUrl("college/2/none.csv", 600)).error).not.toBeNull();
});
