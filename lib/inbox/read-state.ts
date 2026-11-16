/**
 * Server-side reads for unread and unanswered (rules in reply-state.ts).
 * Both compare message times with the thread, which Prisma's query API
 * cannot express, so these are parameterized raw queries. Every query is
 * scoped by the caller to one workspace or one Instagram account.
 *
 * A deleted inbound message (kind "deleted" or deletedAt set) counts for
 * neither state: there is nothing left to read or answer.
 */

import { prisma } from "@/lib/db/client";
import type { ReplyStats } from "@/lib/inbox/reply-state";

/** Most unread threads a filter narrows to (matches the search cap). */
const UNREAD_IDS_MAX = 5_000;

/** Threads in the workspace with an inbound message newer than the read point. */
export async function countUnreadConversations(workspaceId: string): Promise<number> {
  const rows = await prisma.$queryRaw<Array<{ count: number }>>`
    SELECT COUNT(*)::int AS count
    FROM "DmConversation" c
    JOIN "InstagramAccount" a ON a."id" = c."instagramAccountId"
    WHERE a."workspaceId" = ${workspaceId}
      AND EXISTS (
        SELECT 1 FROM "DmMessage" m
        WHERE m."conversationId" = c."id"
          AND m."direction" = 'IN'
          AND m."deletedAt" IS NULL
          AND m."kind" <> 'deleted'
          AND (c."lastReadAt" IS NULL OR m."sentAt" > c."lastReadAt")
      )`;
  return rows[0]?.count ?? 0;
}

/** Ids of the unread threads of one Instagram account. */
export async function unreadConversationIds(instagramAccountId: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT c."id"
    FROM "DmConversation" c
    WHERE c."instagramAccountId" = ${instagramAccountId}
      AND EXISTS (
        SELECT 1 FROM "DmMessage" m
        WHERE m."conversationId" = c."id"
          AND m."direction" = 'IN'
          AND m."deletedAt" IS NULL
          AND m."kind" <> 'deleted'
          AND (c."lastReadAt" IS NULL OR m."sentAt" > c."lastReadAt")
      )
    LIMIT ${UNREAD_IDS_MAX}`;
  return rows.map((row) => row.id);
}

interface ReplyStatsRow {
  id: string;
  lastInboundAt: Date | null;
  lastOutboundAt: Date | null;
  firstUnansweredAt: Date | null;
}

/**
 * Newest inbound, newest outbound and first unanswered inbound message
 * per thread. The caller passes ids it already scoped to one account.
 */
export async function loadReplyStats(conversationIds: string[]): Promise<Map<string, ReplyStats>> {
  if (conversationIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<ReplyStatsRow[]>`
    WITH s AS (
      SELECT m."conversationId" AS id,
        MAX(m."sentAt") FILTER (
          WHERE m."direction" = 'IN' AND m."deletedAt" IS NULL AND m."kind" <> 'deleted'
        ) AS "lastInboundAt",
        MAX(m."sentAt") FILTER (WHERE m."direction" = 'OUT') AS "lastOutboundAt"
      FROM "DmMessage" m
      WHERE m."conversationId" = ANY(${conversationIds})
      GROUP BY m."conversationId"
    )
    SELECT s.id, s."lastInboundAt", s."lastOutboundAt",
      (
        SELECT MIN(m."sentAt") FROM "DmMessage" m
        WHERE m."conversationId" = s.id
          AND m."direction" = 'IN'
          AND m."deletedAt" IS NULL
          AND m."kind" <> 'deleted'
          AND (s."lastOutboundAt" IS NULL OR m."sentAt" > s."lastOutboundAt")
      ) AS "firstUnansweredAt"
    FROM s`;
  return new Map(
    rows.map((row) => [
      row.id,
      {
        lastInboundAt: row.lastInboundAt,
        lastOutboundAt: row.lastOutboundAt,
        firstUnansweredAt: row.firstUnansweredAt,
      },
    ])
  );
}
