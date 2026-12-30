/** Adding a file by URL: same rules as an upload, and never into the private network. */

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requestGuardedBytes: vi.fn(),
  saveMedia: vi.fn(async () => undefined),
  create: vi.fn(async ({ data }: { data: object }) => ({ ...data, createdAt: new Date() })),
}));
vi.mock("@/lib/ai-setter/providers/guarded-request", () => ({ requestGuardedBytes: mocks.requestGuardedBytes, requestGuarded: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ prisma: { mediaAsset: { create: mocks.create } } }));
vi.mock("@/lib/media/storage", async (original) => ({ ...(await original<object>()), saveMedia: mocks.saveMedia }));

import { importMediaFromUrl } from "@/lib/media/assets";

const PDF = Buffer.from("%PDF-1.7 test");
const answer = (status: number, headers: Record<string, string>, body: Buffer = Buffer.alloc(0)) => ({ status, headers, body });

beforeEach(() => {
  mocks.requestGuardedBytes.mockReset();
  mocks.saveMedia.mockClear();
  mocks.create.mockClear();
});

describe("importMediaFromUrl", () => {
  it("stores a PDF and gives it a file extension", async () => {
    mocks.requestGuardedBytes.mockResolvedValue(answer(200, { "content-type": "application/pdf" }, PDF));
    const asset = await importMediaFromUrl("w1", "https://files.example/download/123");
    expect(asset).toMatchObject({ workspaceId: "w1", kind: "FILE", filename: "123.pdf", mimeType: "application/pdf" });
    expect(mocks.requestGuardedBytes.mock.calls[0][1]).toMatchObject({ allowPrivate: false, maxBytes: 25 * 1024 * 1024 });
  });

  it.each(["http://files.example/a.pdf", "https://127.0.0.1/a.pdf", "https://10.0.0.5/a.pdf", "https://localhost/a.pdf", "https://[::1]/a.pdf", "https://169.254.169.254/latest", "https://files.example:5433/a.pdf", "https://u:p@files.example/a.pdf", "file:///etc/passwd"])(
    "refuses %s without a request",
    async (url) => {
      await expect(importMediaFromUrl("w1", url)).rejects.toMatchObject({ status: 400 });
      expect(mocks.requestGuardedBytes).not.toHaveBeenCalled();
    }
  );

  it("checks redirect targets and stops after three", async () => {
    mocks.requestGuardedBytes.mockResolvedValueOnce(answer(302, { location: "https://192.168.1.1/a.pdf" }));
    await expect(importMediaFromUrl("w1", "https://files.example/a.pdf")).rejects.toMatchObject({ status: 400 });
    expect(mocks.requestGuardedBytes).toHaveBeenCalledTimes(1);

    mocks.requestGuardedBytes.mockReset();
    mocks.requestGuardedBytes.mockResolvedValue(answer(302, { location: "/again" }));
    await expect(importMediaFromUrl("w1", "https://files.example/a.pdf")).rejects.toThrow("redirects too often");
    expect(mocks.requestGuardedBytes).toHaveBeenCalledTimes(4);
  });

  it("refuses web pages, disguised files and errors, and hides socket details", async () => {
    mocks.requestGuardedBytes.mockResolvedValueOnce(answer(200, { "content-type": "text/html" }, Buffer.from("<html>")));
    await expect(importMediaFromUrl("w1", "https://files.example/a.pdf")).rejects.toMatchObject({ status: 415 });
    mocks.requestGuardedBytes.mockResolvedValueOnce(answer(200, { "content-type": "image/png" }, Buffer.from("not a png")));
    await expect(importMediaFromUrl("w1", "https://files.example/a.png")).rejects.toMatchObject({ status: 415 });
    mocks.requestGuardedBytes.mockResolvedValueOnce(answer(404, {}));
    await expect(importMediaFromUrl("w1", "https://files.example/a.png")).rejects.toThrow("HTTP 404");
    mocks.requestGuardedBytes.mockRejectedValueOnce(new Error("connect ECONNREFUSED 10.1.2.3:443"));
    await expect(importMediaFromUrl("w1", "https://files.example/a.png")).rejects.not.toThrow("10.1.2.3");
    expect(mocks.saveMedia).not.toHaveBeenCalled();
  });
});
