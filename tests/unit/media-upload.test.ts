import { captureException } from "@sentry/nextjs";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Asset = Record<string, unknown> & { status: string };
const state = vi.hoisted(() => ({ asset: null as (Record<string, unknown> & { status: string }) | null }));
const db = vi.hoisted(() => ({
  mediaAsset: {
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    findFirst: vi.fn(),
    findUniqueOrThrow: vi.fn(),
  },
}));
const bucket = vi.hoisted(() => ({
  createSignedUploadUrl: vi.fn(),
  createSignedUrl: vi.fn(),
  getPublicUrl: vi.fn(),
  info: vi.fn(),
  remove: vi.fn(),
  upload: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/env", () => ({
  env: { NEXT_PUBLIC_SUPABASE_URL: "https://p.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "k" },
}));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ storage: { from: () => bucket } }) }));

import { displayFilename, objectNameFor } from "@/lib/learning/uploads";
import {
  completeMediaUpload,
  createMediaUpload,
  getSignedReadUrl,
  uploadBufferAsAsset,
} from "@/lib/storage";

const CALLER = { assetId: "a1", uploadedById: "u1", bucket: "submissions" };

beforeEach(() => {
  vi.clearAllMocks();
  state.asset = {
    id: "a1",
    uploadedById: "u1",
    bucket: "submissions",
    path: "org/a1/deck.pdf",
    status: "UPLOADING",
    mime: "application/pdf",
    filename: "deck.pdf",
    sizeBytes: 1000n,
  };
  const owned = (where: Record<string, unknown>) =>
    state.asset && Object.entries(where).every(([k, v]) => (state.asset as Asset)[k] === v);
  db.mediaAsset.findFirst.mockImplementation(async ({ where }) => (owned(where) ? { ...state.asset } : null));
  db.mediaAsset.findUniqueOrThrow.mockImplementation(async () => state.asset);
  db.mediaAsset.updateMany.mockImplementation(async ({ where, data }) => {
    if (!owned(where)) return { count: 0 };
    Object.assign(state.asset!, data);
    return { count: 1 };
  });
  bucket.info.mockResolvedValue({ data: { size: 1000, contentType: "application/pdf" }, error: null });
  bucket.remove.mockResolvedValue({ error: null });
  bucket.upload.mockResolvedValue({ error: null });
  bucket.createSignedUrl.mockResolvedValue({ data: { signedUrl: "https://signed" }, error: null });
  bucket.createSignedUploadUrl.mockResolvedValue({ data: { signedUrl: "https://put", token: "t" }, error: null });
});

describe("completeMediaUpload", () => {
  it("makes a matching upload READY, and says so again when repeated", async () => {
    expect(await completeMediaUpload(CALLER)).toBe("ready");
    expect(state.asset!.status).toBe("READY");
    expect(await completeMediaUpload(CALLER)).toBe("ready");
    expect(bucket.info).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["larger than announced", { size: 900_000_000, contentType: "application/pdf" }],
    ["another type", { size: 1000, contentType: "text/html" }],
    ["no type", { size: 1000 }],
    ["no size", { contentType: "application/pdf" }],
  ])("discards an object that is %s", async (_name, stored) => {
    bucket.info.mockResolvedValue({ data: stored, error: null });
    expect(await completeMediaUpload(CALLER)).toBe("rejected");
    expect(state.asset!.status).toBe("FAILED");
    expect(bucket.remove).toHaveBeenCalledWith(["org/a1/deck.pdf"]);
    // A FAILED asset cannot be completed later.
    bucket.info.mockResolvedValue({ data: { size: 1000, contentType: "application/pdf" }, error: null });
    expect(await completeMediaUpload(CALLER)).toBe("missing");
  });

  it("treats a charset as part of the same type", async () => {
    state.asset!.mime = "text/plain";
    bucket.info.mockResolvedValue({ data: { size: 1000, contentType: "text/plain;charset=UTF-8" }, error: null });
    expect(await completeMediaUpload(CALLER)).toBe("ready");
  });

  it("leaves an upload that has not arrived open", async () => {
    for (const [status, reports] of [[404, 0], [503, 1]] as const) {
      bucket.info.mockResolvedValue({ data: null, error: { message: "x", status } });
      expect(await completeMediaUpload(CALLER)).toBe("missing");
      expect(state.asset!.status).toBe("UPLOADING");
      expect(captureException).toHaveBeenCalledTimes(reports);
    }
  });

  it("does not find another person's upload, or one in another bucket", async () => {
    expect(await completeMediaUpload({ ...CALLER, uploadedById: "u2" })).toBe("not-found");
    expect(await completeMediaUpload({ ...CALLER, bucket: "uploads" })).toBe("not-found");
    expect(state.asset!.status).toBe("UPLOADING");
  });
});

describe("file names", () => {
  it.each([
    ["deck.pdf", "deck.pdf"],
    ["../../other-org/secret.pdf", "secret.pdf"],
    ["..\\..\\x.pdf", "x.pdf"],
    ["My résumé (final).PDF", "My-resume-final.PDF"],
    ["परियोजना.pdf", "file.pdf"],
    [".env", "env"],
    ["..", "file"],
    ["a?b#c%2F.txt", "a-b-c-2F.txt"],
    [`${"x".repeat(300)}.zip`, `${"x".repeat(80)}.zip`],
  ])("stores %j as %j", (input, expected) => {
    expect(objectNameFor(input)).toBe(expected);
  });

  it("shows the original name without hidden characters", () => {
    expect(displayFilename("परियोजना.pdf")).toBe("परियोजना.pdf");
    expect(displayFilename("photo\u202Egpj.exe\r\n")).toBe("photogpj.exe");
    expect(displayFilename("../a.pdf")).toBe(".._a.pdf");
  });

  it("puts only the safe name in the object path", async () => {
    const upload = await createMediaUpload({
      organizationId: "org",
      uploadedById: "u1",
      bucket: "submissions",
      filename: "../../x/परियोजना.pdf",
      mime: "application/pdf",
      sizeBytes: 1,
      kind: "DOCUMENT",
    });
    expect(upload.path).toBe(`org/${upload.assetId}/file.pdf`);
  });
});

describe("the row of a new upload", () => {
  const input = {
    organizationId: "org",
    bucket: "submissions" as const,
    filename: "report.csv",
    mime: "text/csv",
    kind: "DOCUMENT" as const,
  };
  const fromBrowser = () => createMediaUpload({ ...input, uploadedById: "u1", sizeBytes: 3 });
  const fromServer = () => uploadBufferAsAsset({ ...input, buffer: Buffer.from("a,b") });

  it("names its stored object from the first write", async () => {
    await fromBrowser();
    await fromServer();
    for (const [{ data }] of db.mediaAsset.create.mock.calls) {
      expect(data).toMatchObject({ bucket: "submissions", path: `org/${data.id}/report.csv`, status: "UPLOADING" });
    }
    expect(bucket.createSignedUploadUrl).toHaveBeenCalledWith(db.mediaAsset.create.mock.calls[0]![0].data.path);
    expect(bucket.upload.mock.calls[0]![0]).toBe(db.mediaAsset.create.mock.calls[1]![0].data.path);
  });

  it("is not written when the address cannot be signed", async () => {
    bucket.createSignedUploadUrl.mockResolvedValue({ data: null, error: { message: "down" } });
    await expect(fromBrowser()).rejects.toThrow("Storage presign failed");
    expect(db.mediaAsset.create).not.toHaveBeenCalled();
  });

  it("ends FAILED, never READY, when the server's upload fails", async () => {
    bucket.upload.mockResolvedValue({ error: { message: "down" } });
    await expect(fromServer()).rejects.toThrow("Storage upload failed");
    expect(db.mediaAsset.update.mock.calls.map(([c]) => c.data)).toEqual([{ status: "FAILED" }]);
  });
});

describe("getSignedReadUrl", () => {
  it.each(["text/html", "image/svg+xml", "text/plain", "application/zip"])(
    "sends %s as a download",
    async (mime) => {
      Object.assign(state.asset!, { mime, filename: "page.html" });
      await getSignedReadUrl("a1");
      expect(bucket.createSignedUrl).toHaveBeenCalledWith("org/a1/deck.pdf", 600, { download: "page.html" });
    },
  );

  it("lets a PDF open in the browser", async () => {
    await getSignedReadUrl("a1");
    expect(bucket.createSignedUrl).toHaveBeenCalledWith("org/a1/deck.pdf", 600, undefined);
  });
});
