import type { WorkspaceInvitation } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { auditEndedIntegrations, endIntegrationsOf } from "@/lib/integrations/member-access";
import { canManageWorkspace } from "@/lib/workspace-role";

/**
 * Accept an invitation: the person gets the invited role. If that takes
 * away an existing right to manage the workspace, the integrations they set
 * up end with it, like on any other demotion.
 *
 * The invitation is claimed first, and only while it is still open under the
 * same token: one that was cancelled, replaced or used since the caller read
 * it changes nothing and returns false.
 */
export async function joinWorkspace(
  invitation: Pick<WorkspaceInvitation, "id" | "workspaceId" | "token">,
  userId: string
): Promise<boolean> {
  const { id, workspaceId, token } = invitation;
  const key = { workspaceId_userId: { workspaceId, userId } };
  const joined = await prisma.$transaction(async (tx) => {
    const now = new Date();
    const [claimed] = await tx.workspaceInvitation.updateManyAndReturn({
      where: { id, token, status: "PENDING", expiresAt: { gt: now } },
      data: { status: "ACCEPTED", acceptedAt: now },
      select: { role: true },
    });
    if (!claimed) return null;
    const { role } = claimed;
    const before = await tx.workspaceMember.findUnique({ where: key, select: { role: true } });
    await tx.workspaceMember.upsert({ where: key, create: { workspaceId, userId, role }, update: { role } });
    const losesManaging = before !== null && canManageWorkspace(before.role) && !canManageWorkspace(role);
    return { ended: losesManaging ? await endIntegrationsOf(tx, workspaceId, userId) : null };
  });
  if (joined?.ended) await auditEndedIntegrations(joined.ended, { workspaceId, actorUserId: userId, userId });
  return joined !== null;
}
