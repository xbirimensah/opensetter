/**
 * Profile picture of an account's Instagram, for the account switcher.
 * Members only. Redirects to Instagram's (short-lived) CDN URL, looked up
 * live through the Graph API and remembered for a while per account.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { parseWorkspaceId } from "@/lib/active-workspace";
import { getCurrentUserId } from "@/lib/auth";
import { getUserInfo } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";

export const dynamic = "force-dynamic";

type RouteProps = { params: Promise<{ id: string }> };

/** Instagram's picture URLs stay valid for days; an hour is safe. */
const CACHE_MS = 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;
const cache = new Map<string, { url: string | null; at: number }>();

function notFound() {
  return new NextResponse(null, { status: 404, headers: { "Cache-Control": "no-store" } });
}

async function pictureUrl(account: { id: string; instagramId: string; accessToken: string }): Promise<string | null> {
  const hit = cache.get(account.id);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.url;
  let url: string | null = null;
  try {
    url = (await getUserInfo(decryptToken(account.accessToken), account.instagramId)).profile_picture_url ?? null;
  } catch (error) {
    console.warn("[Account avatar] Profile lookup failed:", error instanceof Error ? error.message : error);
  }
  if (cache.size >= MAX_CACHE_ENTRIES) cache.clear();
  cache.set(account.id, { url, at: Date.now() });
  return url;
}

export async function GET(_request: NextRequest, { params }: RouteProps) {
  const userId = await getCurrentUserId();
  if (!userId) return notFound();
  const workspaceId = parseWorkspaceId((await params).id);
  if (!workspaceId) return notFound();

  const membership = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: { id: true },
  });
  if (!membership) return notFound();

  const account = await prisma.instagramAccount.findFirst({
    where: { workspaceId },
    orderBy: { connectedAt: "asc" },
    select: { id: true, instagramId: true, accessToken: true },
  });
  if (!account) return notFound();

  const url = await pictureUrl(account);
  if (!url || !url.startsWith("https://")) return notFound();
  return NextResponse.redirect(url, { headers: { "Cache-Control": "private, max-age=3600" } });
}
