import { describe, expect, it } from "vitest";
import { buildConnectionReport, type ConnectionFacts, type ConnectionProbe } from "@/lib/instagram/connection-report";
import { findLiveEvents } from "@/lib/instagram/live-events";
import { ALL_SCOPES, REQUIRED } from "./helpers/fake-meta";

const NOW = Date.parse("2030-01-15T12:00:00Z");
const DAY = 24 * 3600 * 1000;
const goodProbe: ConnectionProbe = { access: "ok", messageAccess: "ok", subscription: "on", page: "not_used" };

function report(overrides: Partial<ConnectionFacts> = {}, probe: Partial<ConnectionProbe> = {}) {
  return buildConnectionReport(
    {
      username: "demo",
      disconnectedAt: null,
      tokenExpiresAt: new Date(NOW + 50 * DAY),
      tokenRefreshFailedAt: null,
      grantedScopes: ALL_SCOPES,
      lastCommentEventAt: new Date(NOW - DAY),
      lastMessageEventAt: new Date(NOW - DAY),
      probe: { ...goodProbe, ...probe },
      ...overrides,
    },
    NOW
  );
}
const check = (result: ReturnType<typeof report>, id: string) => result.checks.find((item) => item.id === id)!;

describe("connection report", () => {
  it("says working only with a live comment and a live message", () => {
    expect(report().state).toBe("working");
    expect(report({ lastCommentEventAt: null }).state).toBe("waiting");
    expect(report({ lastMessageEventAt: null }).state).toBe("waiting");
  });

  it("does not trust the subscription list while nothing has arrived", () => {
    const result = report({ lastCommentEventAt: null, lastMessageEventAt: null });
    expect(result.state).toBe("waiting");
    expect(result.headline).toBe("Connected, but not tested yet");
    expect(check(result, "subscription").status).toBe("waiting");
  });

  it("believes real events over a subscription list that says no", () => {
    expect(report({}, { subscription: "off" }).state).toBe("working");
  });

  it("warns before the access ends when the renewal failed", () => {
    const result = report({ tokenRefreshFailedAt: new Date(NOW), tokenExpiresAt: new Date(NOW + 9 * DAY) });
    expect(result.state).toBe("problem");
    expect(check(result, "access")).toMatchObject({ fix: "reconnect", detail: expect.stringContaining("9 days") });
  });

  it("treats a token without end date as fine and an ended one as a problem", () => {
    expect(report({ tokenExpiresAt: null }).state).toBe("working");
    expect(report({ tokenExpiresAt: new Date(NOW - 1) }).state).toBe("problem");
    expect(report({}, { access: "expired" }).state).toBe("problem");
  });

  it("explains personal accounts, blocked messages, missing permissions and switched off notifications", () => {
    expect(check(report({}, { access: "not_professional" }), "professional")).toMatchObject({ status: "problem", fix: "reconnect" });
    expect(check(report({}, { messageAccess: "off" }), "messageAccess")).toMatchObject({ status: "problem", fix: "recheck" });
    const partial = check(report({ grantedScopes: REQUIRED.slice(0, 2) }), "permissions");
    expect(partial).toMatchObject({ status: "problem", detail: expect.stringContaining("read and send messages") });
    const off = report({ lastCommentEventAt: null }, { subscription: "off" });
    expect(check(off, "subscription")).toMatchObject({ status: "problem", fix: "repair" });
  });

  it("accepts a missing statistics permission", () => {
    expect(report({ grantedScopes: REQUIRED }).state).toBe("working");
  });

  it("shows accounts from before the check as unknown, not broken", () => {
    const result = report({ probe: null, grantedScopes: [], lastCommentEventAt: null, lastMessageEventAt: null });
    expect(result.state).toBe("waiting");
  });

  it("shows a disconnected account as such", () => {
    expect(report({ disconnectedAt: new Date(NOW) })).toMatchObject({ state: "disconnected", checks: [] });
  });
});

describe("live events", () => {
  it("counts comments, messages and button taps", () => {
    const entries = [
      { id: "1", changes: [{ field: "comments", value: {} }] },
      { id: "2", messaging: [{ sender: { id: "9" }, message: { text: "hi" } }] },
      { id: "3", messaging: [{ sender: { id: "9" }, postback: { payload: "x" } }] },
    ];
    expect(findLiveEvents(entries)).toEqual({ comments: ["1"], messages: ["2", "3"] });
  });

  it("ignores own messages, read receipts and other fields", () => {
    const entries = [
      { id: "1", messaging: [{ sender: { id: "1" }, message: { text: "own" } }] },
      { id: "1", messaging: [{ sender: { id: "9" }, message: { is_echo: true } }] },
      { id: "1", messaging: [{ sender: { id: "9" }, read: { mid: "m" } }] },
      { id: "1", changes: [{ field: "mentions" }, null, "x"] },
      { changes: [{ field: "comments" }] },
    ];
    expect(findLiveEvents(entries)).toEqual({ comments: [], messages: [] });
  });
});
