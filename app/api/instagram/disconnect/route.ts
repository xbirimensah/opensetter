import { NextRequest, NextResponse } from "next/server";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/db/client";
import { deleteStoredEvents } from "@/lib/instagram/live-events";
import { unsubscribeInstagramAccountFromWebhooks } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";
import {
  canManageWorkspace,
  getCurrentWorkspaceContext,
} from "@/lib/workspace-access";

/** The token is erased; flows, chats and statistics stay for a reconnect. */
const DISCONNECTED = {
  accessToken: "",
  tokenExpiresAt: null,
  tokenRefreshFailedAt: null,
  webhookSubscribed: false,
};

function normalizeUsername(value: unknown): string | null {
  return typeof value === "string" ? value.trim().replace(/^@/, "").toLowerCase() : null;
}

/** Best effort: disconnecting must work even when Meta refuses the old token. */
async function stopNotifications(account: { instagramId: string; accessToken: string }): Promise<void> {
  if (!account.accessToken) return;
  try {
    await unsubscribeInstagramAccountFromWebhooks(account.instagramId, decryptToken(account.accessToken));
  } catch (error) {
    console.warn("[Instagram disconnect] Unsubscribe failed:", error instanceof Error ? error.message : error);
  }
}

/**
 * Disconnects an account. By default only the access ends. With
 * `deleteData: true` and the typed username, everything stored for the
 * account is deleted as well.
 */
export async function POST(request: NextRequest) {
  const context = await getCurrentWorkspaceContext();
  if (!context) {
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 }
    );
  }

  if (!canManageWorkspace(context.role)) {
    return NextResponse.json(
      { success: false, error: "Only owners and admins can disconnect accounts" },
      { status: 403 }
    );
  }

  const body = (await request.json().catch(() => null)) ?? {};
  const instagramAccountId =
    typeof body.instagramAccountId === "string" && body.instagramAccountId.length <= 64
      ? body.instagramAccountId
      : null;
  // One account at a time: a request without an id must never wipe them all.
  if (!instagramAccountId) {
    return NextResponse.json({ success: false, error: "Name the account to disconnect" }, { status: 400 });
  }

  const account = await prisma.instagramAccount.findFirst({
    where: { id: instagramAccountId, workspaceId: context.workspaceId },
    select: { id: true, username: true, instagramId: true, accessToken: true },
  });
  if (!account) {
    return NextResponse.json({ success: false, error: "Account not found" }, { status: 404 });
  }
  const deleteData = body.deleteData === true;
  // Deleting takes the flows and chats with it, so the username has to be
  // typed: a stray click or an old client can only ever disconnect.
  if (deleteData && normalizeUsername(body.confirmUsername) !== normalizeUsername(account.username)) {
    return NextResponse.json(
      { success: false, error: "Type the Instagram username to confirm the deletion" },
      { status: 400 }
    );
  }

  await stopNotifications(account);
  if (deleteData) {
    await prisma.instagramAccount.delete({ where: { id: account.id } });
    await deleteStoredEvents(account.instagramId);
  } else {
    await prisma.instagramAccount.update({ where: { id: account.id }, data: { ...DISCONNECTED, disconnectedAt: new Date() } });
  }
  await audit({
    action: deleteData ? "instagram.deleted" : "instagram.disconnected",
    workspaceId: context.workspaceId,
    actorUserId: context.userId,
    detail: { username: account.username },
  });

  return NextResponse.json({ success: true });
}
