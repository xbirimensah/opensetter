import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUserId } from "@/lib/auth";
import { prisma } from "@/lib/db/client";
import { badRequest, readJson } from "@/lib/integrations/manage";
import { parseAuthorizeRequest, returnUrl } from "@/lib/oauth/authorize";
import { createAuthorization } from "@/lib/oauth/tokens";
import { canManageWorkspace } from "@/lib/workspace-access";

export const dynamic = "force-dynamic";

const decisionSchema = z.discriminatedUnion("decision", [
  z.strictObject({
    decision: z.literal("approve"),
    query: z.string().max(12_000),
    workspaceId: z.string().min(1).max(64),
    allowLive: z.boolean(),
  }),
  z.strictObject({ decision: z.literal("deny"), query: z.string().max(12_000) }),
]);

function refuse(status: number, error: string) {
  return NextResponse.json({ success: false, error }, { status });
}

/**
 * The person's answer on the consent page. The sign-in request is checked
 * again from its original query, so nothing the page showed is trusted.
 * Answers with the address to go to: a redirect from a form would be
 * stopped by the app's form-action policy.
 */
export async function POST(request: NextRequest) {
  const userId = await getCurrentUserId();
  if (!userId) return refuse(401, "Sign in again");
  const parsed = decisionSchema.safeParse(await readJson(request));
  if (!parsed.success) return badRequest("Invalid request");
  const input = parsed.data;

  const checked = await parseAuthorizeRequest(new URLSearchParams(input.query));
  if (!checked.ok) {
    return "redirectTo" in checked
      ? NextResponse.json({ success: true, data: { redirectTo: checked.redirectTo } })
      : refuse(400, checked.message);
  }
  const { client, redirectUri, state, codeChallenge } = checked.request;
  if (input.decision === "deny") {
    const redirectTo = returnUrl(redirectUri, state, { error: "access_denied", error_description: "The user said no" });
    return NextResponse.json({ success: true, data: { redirectTo } });
  }

  const member = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: input.workspaceId, userId } },
    select: { role: true },
  });
  if (!member || !canManageWorkspace(member.role)) {
    return refuse(403, "Only owners and admins can connect an app to this account.");
  }
  const { code } = await createAuthorization({
    workspaceId: input.workspaceId,
    userId,
    clientId: client.clientId,
    clientName: client.name,
    redirectUri,
    codeChallenge,
    allowLive: input.allowLive,
  });
  return NextResponse.json(
    { success: true, data: { redirectTo: returnUrl(redirectUri, state, { code }) } },
    { headers: { "Cache-Control": "no-store" } }
  );
}
