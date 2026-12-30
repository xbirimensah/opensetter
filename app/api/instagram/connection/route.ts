/**
 * The state of the Instagram connection, in plain words.
 *   GET   from the database only, cheap enough to poll during the live test
 *   POST  { instagramAccountId, repair? }  ask Meta now (owners and admins)
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { isOperatorEmail } from "@/lib/ai-setter/operator";
import { prisma } from "@/lib/db/client";
import { CONNECTION_SELECT, runConnectionCheck, toFacts, type ConnectionRow } from "@/lib/instagram/connection-check";
import { buildConnectionReport } from "@/lib/instagram/connection-report";
import {
  getLoginMethod,
  getMissingLoginEnv,
  getRedirectUri,
  getWebhookUrl,
  INSIGHTS_PERMISSION,
  REQUIRED_PERMISSIONS,
  WEBHOOK_FIELDS,
} from "@/lib/instagram/login-config";
import { withinWindowLimit } from "@/lib/utils/window-limit";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";

const bodySchema = z.strictObject({
  instagramAccountId: z.string().min(1).max(64),
  repair: z.boolean().optional(),
});
/** Checks per account and minute. Each is several calls against the Meta app all accounts share. */
const CHECKS_PER_MINUTE = 10;
/** Clicking faster than this returns the last result. */
const MIN_CHECK_INTERVAL_MS = 5_000;

function jsonError(status: number, error: string) {
  return NextResponse.json({ success: false, error }, { status });
}

function present(row: ConnectionRow) {
  return {
    id: row.id,
    username: row.username,
    checkedAt: row.connectionCheckedAt?.toISOString() ?? null,
    ...buildConnectionReport(toFacts(row)),
  };
}

/** Exactly what has to be entered in the Meta app dashboard. No secrets. */
function metaSetup() {
  const isUnified = getLoginMethod() === "unified";
  return {
    login: isUnified ? "Unified Login" : "Instagram Login",
    redirectUri: getRedirectUri(),
    webhookUrl: getWebhookUrl(),
    webhookFields: [...WEBHOOK_FIELDS],
    permissions: [...REQUIRED_PERMISSIONS, INSIGHTS_PERMISSION].map((name) =>
      isUnified ? name : name.replace(/^instagram_/, "instagram_business_")
    ),
    missingEnv: getMissingLoginEnv(),
  };
}

export async function GET() {
  const context = await getCurrentWorkspaceContext();
  if (!context) return jsonError(401, "Unauthorized");
  const [rows, session] = await Promise.all([
    prisma.instagramAccount.findMany({
      where: { workspaceId: context.workspaceId },
      orderBy: { connectedAt: "desc" },
      select: CONNECTION_SELECT,
    }),
    auth(),
  ]);
  return NextResponse.json({
    success: true,
    data: {
      canManage: canManageWorkspace(context.role),
      accounts: rows.map(present),
      setup: isOperatorEmail(session?.user?.email) ? metaSetup() : null,
    },
  });
}

export async function POST(request: NextRequest) {
  const context = await getCurrentWorkspaceContext();
  if (!context) return jsonError(401, "Unauthorized");
  if (!canManageWorkspace(context.role)) return jsonError(403, "Only owners and admins can check the connection");
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "Name the account to check");

  const row = await prisma.instagramAccount.findFirst({
    where: { id: parsed.data.instagramAccountId, workspaceId: context.workspaceId },
    select: CONNECTION_SELECT,
  });
  if (!row) return jsonError(404, "Account not found");
  const age = row.connectionCheckedAt ? Date.now() - row.connectionCheckedAt.getTime() : Infinity;
  if (!parsed.data.repair && age < MIN_CHECK_INTERVAL_MS) {
    return NextResponse.json({ success: true, data: { account: present(row) } });
  }
  if (!(await withinWindowLimit(`instagram-check:${row.id}`, CHECKS_PER_MINUTE, 60))) {
    return jsonError(429, "That was a lot of checks. Please wait a minute.");
  }
  try {
    const checked = await runConnectionCheck(row, { repair: parsed.data.repair });
    return NextResponse.json({ success: true, data: { account: present(checked) } });
  } catch (error) {
    console.error("[Instagram check] Failed:", error instanceof Error ? error.message : error);
    return jsonError(502, "The check could not finish. Please try again in a minute.");
  }
}
