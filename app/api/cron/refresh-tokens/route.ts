import { NextRequest, NextResponse } from "next/server";
import { rejectUnauthorizedCron } from "@/lib/cron-auth";
import { prisma } from "@/lib/db/client";
import { decryptToken, encryptToken } from "@/lib/meta/oauth";
import { isUnifiedLoginToken, refreshLongLivedToken } from "@/lib/meta/client";
import { refreshSystemUserToken } from "@/lib/meta/unified-login";
import { deleteExpiredPendingLogins } from "@/lib/instagram/pending-login";
import { sendOpsAlert } from "@/lib/ops/alerts";

const DAYS_BEFORE_EXPIRY = 10;

/**
 * Only the app that issued a system user token can renew it. Tokens made by
 * hand or by another Meta app keep failing here with a clear message.
 */
async function renewToken(token: string, metaAppId: string | null): Promise<{ accessToken: string; expiresAt: Date | null }> {
  if (isUnifiedLoginToken(token) && metaAppId && metaAppId === process.env.META_APP_ID) {
    return refreshSystemUserToken(token);
  }
  const { accessToken, expiresIn } = await refreshLongLivedToken(token);
  return { accessToken, expiresAt: new Date(Date.now() + expiresIn * 1000) };
}

export async function GET(request: NextRequest) {
  const rejected = rejectUnauthorizedCron(request);
  if (rejected) return rejected;

  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() + DAYS_BEFORE_EXPIRY);
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  await deleteExpiredPendingLogins();

  const usageReset = await prisma.workspace.updateMany({
    where: { usagePeriodStart: { lt: monthStart } },
    data: {
      usagePeriodStart: monthStart,
      dmsSentThisPeriod: 0,
    },
  });

  const accountsToRefresh = await prisma.instagramAccount.findMany({
    where: {
      accessToken: { not: "" },
      tokenExpiresAt: {
        not: null,
        lte: cutoffDate,
      },
    },
    select: {
      id: true,
      workspaceId: true,
      username: true,
      accessToken: true,
      metaAppId: true,
    },
  });

  const results: Array<{
    instagramAccountId: string;
    username: string;
    status: "refreshed" | "failed";
    error?: string;
  }> = [];

  for (const account of accountsToRefresh) {
    try {
      const currentToken = decryptToken(account.accessToken);
      const renewed = await renewToken(currentToken, account.metaAppId);

      // Only if nobody reconnected or disconnected the account meanwhile.
      await prisma.instagramAccount.updateMany({
        where: { id: account.id, accessToken: account.accessToken },
        data: {
          accessToken: encryptToken(renewed.accessToken),
          tokenExpiresAt: renewed.expiresAt,
          tokenRefreshFailedAt: null,
        },
      });

      results.push({
        instagramAccountId: account.id,
        username: account.username,
        status: "refreshed",
      });
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : "Unknown error";
      // Shown to the account's team on every page until it is solved.
      await prisma.instagramAccount.updateMany({
        where: { id: account.id, accessToken: account.accessToken },
        data: { tokenRefreshFailedAt: new Date() },
      });
      await prisma.operationalEvent.create({
        data: {
          workspaceId: account.workspaceId,
          source: "TOKEN_REFRESH",
          level: "ERROR",
          message: `Token refresh failed for @${account.username}: ${errorMessage}`,
          payload: {
            instagramAccountId: account.id,
            username: account.username,
          },
        },
      });

      results.push({
        instagramAccountId: account.id,
        username: account.username,
        status: "failed",
        error: errorMessage,
      });
      // A token that expires stops every automation on the account.
      await sendOpsAlert({
        key: `token-refresh:${account.id}`,
        level: "error",
        title: `Token refresh failed for @${account.username}`,
        message: `${errorMessage}\n\nReconnect the account in Settings before the token expires.`,
      });
    }
  }

  return NextResponse.json({
    success: true,
    data: {
      totalProcessed: accountsToRefresh.length,
      workspacesReset: usageReset.count,
      results,
    },
  });
}
