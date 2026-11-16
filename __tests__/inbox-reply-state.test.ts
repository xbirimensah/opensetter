/**
 * Unread and unanswered: the pure rules behind the inbox markers, the
 * filter chips and the "waiting 3h" badge.
 */

import { describe, it, expect } from "vitest";
import {
  formatBadgeCount,
  formatWait,
  isUnread,
  unansweredState,
  waitStatus,
  WINDOW_MS,
} from "@/lib/inbox/reply-state";

const at = (iso: string) => new Date(iso);
const HOUR = 3_600_000;

describe("isUnread", () => {
  it("is unread when an inbound message is newer than the last read", () => {
    expect(isUnread(at("2026-11-16T10:00:00Z"), at("2026-11-16T09:00:00Z"))).toBe(true);
  });

  it("is read when the last read is at or after the newest inbound", () => {
    expect(isUnread(at("2026-11-16T10:00:00Z"), at("2026-11-16T10:00:00Z"))).toBe(false);
    expect(isUnread(at("2026-11-16T10:00:00Z"), at("2026-11-16T11:00:00Z"))).toBe(false);
  });

  it("is unread when nobody ever opened a thread with inbound messages", () => {
    expect(isUnread(at("2026-11-16T10:00:00Z"), null)).toBe(true);
  });

  it("is read when the contact never wrote", () => {
    expect(isUnread(null, null)).toBe(false);
    expect(isUnread(null, at("2026-11-16T10:00:00Z"))).toBe(false);
  });
});

describe("unansweredState", () => {
  it("is unanswered when the contact wrote after our last reply", () => {
    const state = unansweredState({
      lastInboundAt: at("2026-11-16T10:00:00Z"),
      lastOutboundAt: at("2026-11-16T08:00:00Z"),
      firstUnansweredAt: at("2026-11-16T09:00:00Z"),
    });
    expect(state).toEqual({
      since: "2026-11-16T09:00:00.000Z",
      lastInboundAt: "2026-11-16T10:00:00.000Z",
    });
  });

  it("is unanswered when we never replied", () => {
    const state = unansweredState({
      lastInboundAt: at("2026-11-16T10:00:00Z"),
      lastOutboundAt: null,
      firstUnansweredAt: at("2026-11-16T07:00:00Z"),
    });
    expect(state?.since).toBe("2026-11-16T07:00:00.000Z");
  });

  it("counts any outbound reply (human, AI, flow) as answered", () => {
    expect(
      unansweredState({
        lastInboundAt: at("2026-11-16T10:00:00Z"),
        lastOutboundAt: at("2026-11-16T10:00:01Z"),
        firstUnansweredAt: null,
      })
    ).toBeNull();
  });

  it("is not unanswered without inbound messages", () => {
    expect(
      unansweredState({ lastInboundAt: null, lastOutboundAt: at("2026-11-16T10:00:00Z"), firstUnansweredAt: null })
    ).toBeNull();
  });

  it("falls back to the newest inbound when the first unanswered one is unknown", () => {
    const state = unansweredState({
      lastInboundAt: at("2026-11-16T10:00:00Z"),
      lastOutboundAt: null,
      firstUnansweredAt: null,
    });
    expect(state?.since).toBe("2026-11-16T10:00:00.000Z");
  });
});

describe("formatWait", () => {
  it("reads like a short duration", () => {
    expect(formatWait(30_000)).toBe("<1m");
    expect(formatWait(12 * 60_000)).toBe("12m");
    expect(formatWait(3 * HOUR + 20 * 60_000)).toBe("3h");
    expect(formatWait(23 * HOUR + 59 * 60_000)).toBe("23h");
    expect(formatWait(50 * HOUR)).toBe("2d");
  });

  it("never shows a negative duration (clock skew)", () => {
    expect(formatWait(-5_000)).toBe("<1m");
  });
});

describe("waitStatus", () => {
  const now = at("2026-11-16T12:00:00Z");

  it("is normal well inside the 24h window", () => {
    const status = waitStatus(
      { since: "2026-11-16T09:00:00Z", lastInboundAt: "2026-11-16T09:30:00Z" },
      now
    );
    expect(status).toEqual({ waited: "3h", urgency: "normal", left: "21h" });
  });

  it("flags the window closing in the last 4 hours", () => {
    const status = waitStatus(
      { since: "2026-11-15T13:00:00Z", lastInboundAt: "2026-11-15T14:00:00Z" },
      now
    );
    expect(status).toEqual({ waited: "23h", urgency: "closing", left: "2h" });
  });

  it("measures the window from the newest inbound message, not the first", () => {
    // Waiting 30h, but they wrote again 5h ago, so the window is open.
    const status = waitStatus(
      { since: "2026-11-15T06:00:00Z", lastInboundAt: "2026-11-16T07:00:00Z" },
      now
    );
    expect(status.urgency).toBe("normal");
    expect(status.waited).toBe("30h");
  });

  it("marks the window closed once 24h passed since their last message", () => {
    const lastInbound = new Date(now.getTime() - WINDOW_MS - 1);
    const status = waitStatus({ since: lastInbound.toISOString(), lastInboundAt: lastInbound.toISOString() }, now);
    expect(status.urgency).toBe("closed");
    expect(status.left).toBeNull();
  });
});

describe("formatBadgeCount", () => {
  it("caps the nav badge at 99+", () => {
    expect(formatBadgeCount(1)).toBe("1");
    expect(formatBadgeCount(99)).toBe("99");
    expect(formatBadgeCount(100)).toBe("99+");
  });
});
