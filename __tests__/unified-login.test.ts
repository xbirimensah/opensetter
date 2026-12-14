import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getAllUserMedia,
  getConversations,
  getUserInfo,
  refreshLongLivedToken,
  sendDirectMessage,
} from "@/lib/meta/client";

const UNIFIED = "EAAtest";
const INSTAGRAM = "IGtest";

function mockFetch(body: unknown) {
  const fetchMock = vi.fn(async (input: URL | string) => {
    void input;
    return new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return () => new URL(String(fetchMock.mock.calls[0][0]));
}

afterEach(() => vi.unstubAllGlobals());

describe("Unified Login tokens", () => {
  it("read the profile from graph.facebook.com by account ID, without user_id", async () => {
    const called = mockFetch({ id: "178", username: "someone" });
    await getUserInfo(UNIFIED, "178");
    expect(called().hostname).toBe("graph.facebook.com");
    expect(called().pathname).toMatch(/\/178$/);
    expect(called().searchParams.get("fields")).not.toContain("user_id");
  });

  it("list media, conversations and send messages on the same host", async () => {
    let called = mockFetch({ data: [] });
    await getAllUserMedia(UNIFIED, 10, "178");
    expect(called().pathname).toMatch(/\/178\/media$/);
    called = mockFetch({ data: [] });
    await getConversations(UNIFIED, "178");
    expect(called().hostname).toBe("graph.facebook.com");
    called = mockFetch({ message_id: "m" });
    await sendDirectMessage(UNIFIED, "178", "9", "hi");
    expect(called().href).toMatch(/graph\.facebook\.com\/.*\/178\/messages$/);
  });

  it("need the account ID and cannot be refreshed through Instagram", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(getUserInfo(UNIFIED)).rejects.toThrow("account ID");
    await expect(refreshLongLivedToken(UNIFIED)).rejects.toThrow("System user tokens");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("Instagram Login tokens", () => {
  it("keep using graph.instagram.com and /me", async () => {
    const called = mockFetch({ id: "1", user_id: "178", username: "someone" });
    await getUserInfo(INSTAGRAM, "178");
    expect(called().hostname).toBe("graph.instagram.com");
    expect(called().pathname).toMatch(/\/me$/);
    expect(called().searchParams.get("fields")).toContain("user_id");
  });
});
