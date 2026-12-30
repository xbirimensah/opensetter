import type { WorkspaceInvitation } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { auditEndedIntegrations, endIntegrationsOf } from "@/lib/integrations/member-access";
import { canManageWorkspace } from "@/lib/workspace-role";

/**
 * Accept an invitation: the person gets the invited role. If that takes
 * away an existing right to manage the workspace, the integrations they set
 * up end with it, like on any other demotion.
 */
export async function joinWorkspace(
  invitation: Pick<WorkspaceInvitation, "id" | "workspaceId" | "role">,
  userId: string
): Promise<void> {
  const { workspaceId, role } = invitation;
  const key = { workspaceId_userId: { workspaceId, userId } };
  const ended = await prisma.$transaction(async (tx) => {
    const before = await tx.workspaceMember.findUnique({ where: key, select: { role: true } });
    await tx.workspaceMember.upsert({ where: key, create: { workspaceId, userId, role }, update: { role } });
    await tx.workspaceInvitation.update({
      where: { id: invitation.id },
      data: { status: "ACCEPTED", acceptedAt: new Date() },
    });
    const losesManaging = before !== null && canManageWorkspace(before.role) && !canManageWorkspace(role);
    return losesManaging ? endIntegrationsOf(tx, workspaceId, userId) : null;
  });
  if (ended) await auditEndedIntegrations(ended, { workspaceId, actorUserId: userId, userId });
}
