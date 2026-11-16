/**
 * Unread and unanswered, the two "does someone need to look at this"
 * states of an inbox thread. Pure and client-safe.
 *
 * Unread: an inbound message is newer than the thread's shared read
 * point (DmConversation.lastReadAt). One read state per thread for the
 * whole team, like a shared inbox.
 *
 * Unanswered: the contact wrote after our last outbound message. Any
 * outbound message counts as the answer (a human, the AI setter, a flow
 * or a campaign), because the lead did get a reply.
 */

import type { InboxUnanswered } from "@/lib/inbox/types";

/** Instagram's standard messaging window after the contact's last message. */
export const WINDOW_MS = 24 * 3_600_000;
/** From here on the window is about to close (the AI nudge fires at 20h). */
export const CLOSING_MS = 4 * 3_600_000;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Up to two days a wait reads in hours ("30h"), then in days. */
const HOURS_UNTIL = 48 * HOUR;

export function isUnread(lastInboundAt: Date | null, lastReadAt: Date | null): boolean {
  if (!lastInboundAt) return false;
  if (!lastReadAt) return true;
  return lastInboundAt.getTime() > lastReadAt.getTime();
}

export interface ReplyStats {
  /** Newest inbound message that was not deleted. */
  lastInboundAt: Date | null;
  /** Newest outbound message from any source. */
  lastOutboundAt: Date | null;
  /** Oldest inbound message after lastOutboundAt (the wait started there). */
  firstUnansweredAt: Date | null;
}

export function unansweredState(stats: ReplyStats): InboxUnanswered | null {
  const { lastInboundAt, lastOutboundAt, firstUnansweredAt } = stats;
  if (!lastInboundAt) return null;
  if (lastOutboundAt && lastOutboundAt.getTime() >= lastInboundAt.getTime()) return null;
  return {
    since: (firstUnansweredAt ?? lastInboundAt).toISOString(),
    lastInboundAt: lastInboundAt.toISOString(),
  };
}

/** "<1m", "12m", "3h", "30h", "2d". */
export function formatWait(ms: number): string {
  if (ms < MINUTE) return "<1m";
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)}m`;
  if (ms < HOURS_UNTIL) return `${Math.floor(ms / HOUR)}h`;
  return `${Math.floor(ms / (24 * HOUR))}d`;
}

export type WaitUrgency = "normal" | "closing" | "closed";

export interface WaitStatus {
  /** How long the contact has been waiting, e.g. "3h". */
  waited: string;
  urgency: WaitUrgency;
  /** Time left in the 24h window, null once it closed. */
  left: string | null;
}

export function waitStatus(
  unanswered: { since: string; lastInboundAt: string },
  now: Date = new Date()
): WaitStatus {
  const nowMs = now.getTime();
  const waited = formatWait(nowMs - new Date(unanswered.since).getTime());
  const remaining = new Date(unanswered.lastInboundAt).getTime() + WINDOW_MS - nowMs;
  if (remaining <= 0) return { waited, urgency: "closed", left: null };
  return {
    waited,
    urgency: remaining <= CLOSING_MS ? "closing" : "normal",
    left: formatWait(remaining),
  };
}

/** Nav badge text: "99+" from 100 on, so the badge stays one small pill. */
export function formatBadgeCount(count: number): string {
  return count > 99 ? "99+" : String(count);
}
