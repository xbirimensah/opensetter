/**
 * Integrations belong to the workspace but act for whoever set them up: an
 * API key keeps working, a webhook keeps receiving contact data and an open
 * invitation still lets someone in. All of them end when that person stops
 * managing the workspace.
 */

import type { Prisma } from "@/app/generated/prisma/client";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/db/client";
import type { WorkspaceContext } from "@/lib/workspace-access";
import { canManageWorkspace } from "@/lib/workspace-role";

export interface EndedIntegrations {
  keyIds: string[];
  endpointIds: string[];
  invitationIds: string[];
}

/**
 * Revoke their API keys, pause the webhooks whose address they set and cancel
 * the open invitations they sent (last), in this workspace only. Call it after the membership change, in the same
 * transaction: writeAsManager relies on that order.
 */
export async function endIntegrationsOf(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  userId: string
): Promise<EndedIntegrations> {
  const keys = await tx.apiKey.updateManyAndReturn({
    where: { workspaceId, createdById: userId, revokedAt: null },
    data: { revokedAt: new Date() },
    select: { id: true },
  });
  const endpoints = await tx.webhookEndpoint.updateManyAndReturn({
    where: { workspaceId, urlSetById: userId, isActive: true },
    data: { isActive: false },
    select: { id: true },
  });
  const invitations = await tx.workspaceInvitation.updateManyAndReturn({
    where: { workspaceId, invitedByUserId: userId, status: "PENDING" },
    data: { status: "REVOKED" },
    select: { id: true },
  });
  const ids = (rows: Array<{ id: string }>) => rows.map((row) => row.id);
  return { keyIds: ids(keys), endpointIds: ids(endpoints), invitationIds: ids(invitations) };
}

/** One audit entry per key, webhook and invitation, after the transaction committed. */
export async function auditEndedIntegrations(
  ended: EndedIntegrations,
  ids: { workspaceId: string; actorUserId: string; userId: string }
): Promise<void> {
  const { workspaceId, actorUserId, userId } = ids;
  await Promise.all([
    ...ended.keyIds.map((keyId) =>
      audit({ action: "api_keys.revoked", workspaceId, actorUserId, detail: { keyId, createdByUserId: userId } })
    ),
    ...ended.endpointIds.map((endpointId) =>
      audit({ action: "webhooks.endpoint_paused", workspaceId, actorUserId, detail: { endpointId, setByUserId: userId } })
    ),
    ...ended.invitationIds.map((invitationId) =>
      audit({ action: "workspace.invitation_revoked", workspaceId, actorUserId, detail: { invitationId, invitedByUserId: userId } })
    ),
  ]);
}

/**
 * Run a write only while the caller still manages the workspace; null when
 * they no longer do. The lock on their membership makes a removal wait for
 * this write (and then end it too), or this write see the removal. Not FOR
 * SHARE: shared locks let steady writes hold a removal up forever.
 */
export async function writeAsManager<T>(
  context: Pick<WorkspaceContext, "workspaceId" | "userId">,
  write: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T | null> {
  return prisma.$transaction(async (tx) => {
    const [membership] = await tx.$queryRaw<Array<{ role: WorkspaceContext["role"] }>>`
      SELECT "role"::text AS "role" FROM "WorkspaceMember"
      WHERE "workspaceId" = ${context.workspaceId} AND "userId" = ${context.userId}
      FOR NO KEY UPDATE`;
    return membership && canManageWorkspace(membership.role) ? write(tx) : null;
  });
}

export interface IntegrationCounts {
  apiKeys: number;
  webhooks: number;
  /** Open invitations they sent. */
  invitations: number;
}

/** What would stop working, per person, for the warning before a removal. */
export async function countIntegrationsByUser(workspaceId: string): Promise<(userId: string) => IntegrationCounts> {
  const [keys, endpoints, invitations] = await Promise.all([
    prisma.apiKey.findMany({ where: { workspaceId, revokedAt: null }, select: { createdById: true } }),
    prisma.webhookEndpoint.findMany({ where: { workspaceId, isActive: true }, select: { urlSetById: true } }),
    prisma.workspaceInvitation.findMany({ where: { workspaceId, status: "PENDING" }, select: { invitedByUserId: true } }),
  ]);
  return (userId) => ({
    apiKeys: keys.filter((row) => row.createdById === userId).length,
    webhooks: endpoints.filter((row) => row.urlSetById === userId).length,
    invitations: invitations.filter((row) => row.invitedByUserId === userId).length,
  });
}
