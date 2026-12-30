/**
 * The account picker after a login that shared several Instagram accounts.
 *   GET   ?login=<id>               the accounts to choose from
 *   POST  { login, instagramId }    connect one of them
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { connectOrExplain, LoginStepError } from "@/lib/instagram/complete-login";
import { deletePendingLogin, listPendingAccounts, readPendingLogin } from "@/lib/instagram/pending-login";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

const EXPIRED = "This login has expired. Click Connect Instagram to start again.";
const loginId = z.string().min(1).max(64);
const bodySchema = z.strictObject({ login: loginId, instagramId: z.string().regex(/^\d{1,32}$/) });

function jsonError(status: number, error: string) {
  return NextResponse.json({ success: false, error }, { status });
}

async function getOwner() {
  const context = await getCurrentWorkspaceContext();
  if (!context) return { error: jsonError(401, "Unauthorized") };
  if (!canManageWorkspace(context.role)) {
    return { error: jsonError(403, "Only owners and admins can connect Instagram") };
  }
  return { owner: { workspaceId: context.workspaceId, userId: context.userId } };
}

export async function GET(request: NextRequest) {
  const { owner, error } = await getOwner();
  if (error) return error;
  const login = loginId.safeParse(request.nextUrl.searchParams.get("login"));
  const accounts = login.success ? await listPendingAccounts(login.data, owner) : null;
  if (!accounts) return jsonError(410, EXPIRED);

  const taken = await prisma.instagramAccount.findMany({
    where: { instagramId: { in: accounts.map((account) => account.id) }, workspaceId: { not: owner.workspaceId } },
    select: { instagramId: true },
  });
  const takenIds = new Set(taken.map((account) => account.instagramId));
  return NextResponse.json({
    success: true,
    data: { accounts: accounts.map((account) => ({ ...account, isTaken: takenIds.has(account.id) })) },
  });
}

export async function POST(request: NextRequest) {
  const { owner, error } = await getOwner();
  if (error) return error;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "Pick one of the accounts");

  const { login, instagramId } = parsed.data;
  const access = await readPendingLogin(login, owner, instagramId);
  if (!access) return jsonError(410, EXPIRED);
  try {
    const outcome = await connectOrExplain(owner, access, instagramId);
    if (outcome.status === "connected") await deletePendingLogin(login);
    return NextResponse.json({ success: true, data: { status: outcome.status } });
  } catch (cause) {
    const step = cause instanceof LoginStepError ? cause.message : "Unknown error";
    console.error("[Instagram select] Failed:", step);
    return jsonError(502, "Instagram did not answer as expected. Please try again.");
  }
}
