/**
 * Switch the active account. Only to an account the signed-in person is a
 * member of; anything else is refused and the cookie is left as it was.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { parseWorkspaceId, setActiveWorkspaceCookie } from "@/lib/active-workspace";
import { getCurrentUserId } from "@/lib/auth";

export async function POST(request: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const workspaceId = parseWorkspaceId((body as { workspaceId?: unknown }).workspaceId);
  if (!workspaceId) {
    return NextResponse.json({ success: false, error: "Name the account to switch to" }, { status: 400 });
  }

  const membership = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: { workspaceId: true },
  });
  // Same answer for "does not exist" and "not yours": no probing for ids.
  if (!membership) {
    return NextResponse.json({ success: false, error: "Account not found" }, { status: 404 });
  }

  const response = NextResponse.json({ success: true, data: { workspaceId } });
  setActiveWorkspaceCookie(response, workspaceId);
  return response;
}
