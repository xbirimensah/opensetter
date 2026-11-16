import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { getCurrentWorkspaceContext } from "@/lib/workspace-access";
import { isPlausibleId } from "@/lib/inbox/server";

type RouteProps = { params: Promise<{ conversationId: string }> };

const bodySchema = z
  .object({
    /** false marks the thread unread again for everyone. */
    read: z.boolean().default(true),
    /** sentAt of the newest message the reader saw; defaults to now. */
    seenUntil: z.iso.datetime({ offset: true }).optional(),
  })
  .strict();

function json(status: number, error: string) {
  return NextResponse.json({ success: false, error }, { status });
}

/**
 * Shared read state of one thread (team inbox: one read point per thread,
 * not per user). Opening a thread marks it read up to the newest message
 * the reader saw, so a message that lands a moment later stays unread.
 * The read point only moves forward; "mark as unread" clears it.
 */
export async function POST(request: NextRequest, { params }: RouteProps) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return json(401, "Unauthorized");
  const { conversationId } = await params;
  if (!isPlausibleId(conversationId)) return json(400, "Invalid conversation");

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return json(400, "Invalid request body");
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return json(400, "Invalid request body");
  const { read, seenUntil } = parsed.data;

  const conversation = await prisma.dmConversation.findFirst({
    where: { id: conversationId, instagramAccount: { workspaceId: context.workspaceId } },
    select: { id: true },
  });
  if (!conversation) return json(404, "Conversation not found");

  try {
    if (!read) {
      await prisma.dmConversation.updateMany({
        where: { id: conversation.id },
        data: { lastReadAt: null },
      });
      return NextResponse.json({ success: true, data: { read: false } });
    }

    const now = new Date();
    const seen = seenUntil ? new Date(seenUntil) : now;
    // A client clock ahead of ours must not mark future messages read.
    const point = seen.getTime() > now.getTime() ? now : seen;
    await prisma.dmConversation.updateMany({
      where: { id: conversation.id, OR: [{ lastReadAt: null }, { lastReadAt: { lt: point } }] },
      data: { lastReadAt: point },
    });
    return NextResponse.json({ success: true, data: { read: true } });
  } catch (err) {
    console.error("[Inbox] Read state error:", err);
    return json(500, "Failed to update the read state");
  }
}
