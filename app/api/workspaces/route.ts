/**
 * The accounts (workspaces) of the signed-in person, ManyChat style.
 *   GET    list only the accounts they are a member of, and the active one
 *   POST   add an account (operators only); the creator becomes OWNER and
 *          it becomes the active account, ready for Connect Instagram
 *   PATCH  rename the active account (owners and admins)
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/db/client";
import { isOperatorEmail } from "@/lib/ai-setter/operator";
import { setActiveWorkspaceCookie } from "@/lib/active-workspace";
import { getCurrentUserId } from "@/lib/auth";
import { listWorkspaceMemberships } from "@/lib/workspace";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

/** Placeholder until Instagram is connected; the callback renames it to @handle. */
const NEW_ACCOUNT_NAME = "New account";
/** Accounts one person may own; a guard against runaway clicks or scripts. */
const MAX_OWNED_WORKSPACES = 50;

const renameSchema = z.strictObject({ name: z.string().trim().min(1, "Name the account").max(60) });

function jsonError(status: number, error: string) {
  return NextResponse.json({ success: false, error }, { status });
}

export async function GET() {
  const context = await getCurrentWorkspaceContext();
  if (!context) return jsonError(401, "Unauthorized");
  const workspaces = await listWorkspaceMemberships(context.userId);
  return NextResponse.json({
    success: true,
    data: { activeWorkspaceId: context.workspaceId, workspaces },
  });
}

export async function POST() {
  const userId = await getCurrentUserId();
  if (!userId) return jsonError(401, "Unauthorized");

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!user || !isOperatorEmail(user.email)) {
    return jsonError(403, "Only the person who runs this OpenSetter can add accounts.");
  }
  const owned = await prisma.workspace.count({ where: { ownerId: userId } });
  if (owned >= MAX_OWNED_WORKSPACES) {
    return jsonError(400, `You can own up to ${MAX_OWNED_WORKSPACES} accounts.`);
  }

  const workspace = await prisma.workspace.create({
    data: {
      name: NEW_ACCOUNT_NAME,
      ownerId: userId,
      members: { create: { userId, role: "OWNER" } },
    },
    select: { id: true, name: true },
  });
  await audit({ action: "workspace.created", workspaceId: workspace.id, actorUserId: userId });

  const response = NextResponse.json({ success: true, data: { workspace } });
  setActiveWorkspaceCookie(response, workspace.id);
  return response;
}

export async function PATCH(request: NextRequest) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return jsonError(401, "Unauthorized");
  if (!canManageWorkspace(context.role)) return jsonError(403, "Only owners and admins can rename the account");

  const parsed = renameSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "Invalid name");

  const workspace = await prisma.workspace.update({
    where: { id: context.workspaceId },
    data: { name: parsed.data.name },
    select: { id: true, name: true },
  });
  await audit({
    action: "workspace.renamed",
    workspaceId: context.workspaceId,
    actorUserId: context.userId,
    detail: { from: context.workspace.name, to: workspace.name },
  });
  return NextResponse.json({ success: true, data: { workspace } });
}
