/**
 * Records that Meta really delivers. Called with a signature-checked webhook
 * payload only; comments and DMs found by polling never count here.
 */

import { prisma } from "@/lib/db/client";

interface PayloadEntry {
  id?: unknown;
  changes?: unknown;
  messaging?: unknown;
}

function list(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter((item) => typeof item === "object" && item !== null) : [];
}

export interface LiveEventIds {
  comments: string[];
  messages: string[];
}

/** Account ids with a comment, and with an inbound DM or button tap. */
export function findLiveEvents(entries: PayloadEntry[]): LiveEventIds {
  const comments = new Set<string>();
  const messages = new Set<string>();
  for (const entry of entries) {
    if (typeof entry.id !== "string") continue;
    // The account's own comment counts: it proves the delivery just as well.
    if (list(entry.changes).some((change) => change.field === "comments")) comments.add(entry.id);
    const inbound = list(entry.messaging).some((event) => {
      const sender = event.sender as { id?: unknown } | undefined;
      if (!sender?.id || sender.id === entry.id) return false;
      const message = event.message as { is_echo?: unknown } | undefined;
      return Boolean(event.postback) || (Boolean(message) && !message?.is_echo);
    });
    if (inbound) messages.add(entry.id);
  }
  return { comments: [...comments], messages: [...messages] };
}

export async function recordLiveEvents(entries: PayloadEntry[], at = new Date()): Promise<void> {
  const { comments, messages } = findLiveEvents(entries);
  try {
    if (comments.length > 0) {
      await prisma.instagramAccount.updateMany({ where: { instagramId: { in: comments } }, data: { lastCommentEventAt: at } });
    }
    if (messages.length > 0) {
      await prisma.instagramAccount.updateMany({ where: { instagramId: { in: messages } }, data: { lastMessageEventAt: at } });
    }
  } catch (error) {
    // Only a display value: never lose a comment or DM over it.
    console.warn("[Webhook] Could not record the live event:", error instanceof Error ? error.message : error);
  }
}

/** Entries of accounts the owner disconnected: nothing of them is stored or answered. */
export async function dropDisconnectedEntries<T extends PayloadEntry>(entries: T[]): Promise<T[]> {
  const ids = [...new Set(entries.map((entry) => entry.id).filter((id): id is string => typeof id === "string"))];
  if (ids.length === 0) return entries;
  const disconnected = await prisma.instagramAccount.findMany({
    where: { instagramId: { in: ids }, disconnectedAt: { not: null } },
    select: { instagramId: true },
  });
  if (disconnected.length === 0) return entries;
  const skip = new Set(disconnected.map((account) => account.instagramId));
  return entries.filter((entry) => typeof entry.id !== "string" || !skip.has(entry.id));
}
