import { prisma } from "@/lib/db/client";
import type { Workspace, WorkspaceRole } from "@/app/generated/prisma/client";
import type { WorkspaceSummary } from "@/lib/workspace-summary";

function normalizeInviteEmail(email: string) {
  return email.trim().toLowerCase();
}

export async function acceptPendingInvitationsForUser(
  userId: string,
  email?: string | null
): Promise<void> {
  if (!email) return;

  const normalizedEmail = normalizeInviteEmail(email);
  const now = new Date();
  const invitations = await prisma.workspaceInvitation.findMany({
    where: {
      email: normalizedEmail,
      status: "PENDING",
      expiresAt: { gt: now },
    },
  });

  for (const invitation of invitations) {
    await prisma.$transaction([
      prisma.workspaceMember.upsert({
        where: {
          workspaceId_userId: {
            workspaceId: invitation.workspaceId,
            userId,
          },
        },
        create: {
          workspaceId: invitation.workspaceId,
          userId,
          role: invitation.role,
        },
        update: {
          role: invitation.role,
        },
      }),
      prisma.workspaceInvitation.update({
        where: { id: invitation.id },
        data: {
          status: "ACCEPTED",
          acceptedAt: now,
        },
      }),
    ]);
  }
}

export type WorkspaceMembership = {
  workspace: Workspace;
  role: WorkspaceRole;
};

/**
 * The membership to act in: the preferred workspace when the user really
 * is a member of it, otherwise their first (oldest) membership. A
 * preference is never trusted on its own, so a forged id cannot open a
 * workspace the user does not belong to.
 */
export async function resolveWorkspaceMembership(
  userId: string,
  preferredWorkspaceId?: string | null
): Promise<WorkspaceMembership | null> {
  if (preferredWorkspaceId) {
    const preferred = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: preferredWorkspaceId, userId } },
      include: { workspace: true },
    });
    if (preferred) return { workspace: preferred.workspace, role: preferred.role };
  }

  const membership = await prisma.workspaceMember.findFirst({
    where: { userId },
    include: { workspace: true },
    orderBy: { createdAt: "asc" },
  });

  if (!membership) return null;

  return {
    workspace: membership.workspace,
    role: membership.role,
  };
}

export async function getWorkspaceMembership(
  userId: string,
  preferredWorkspaceId?: string | null
): Promise<WorkspaceMembership | null> {
  return resolveWorkspaceMembership(userId, preferredWorkspaceId);
}

/** Every account the user belongs to, oldest first, with its Instagram handle. */
export async function listWorkspaceMemberships(userId: string): Promise<WorkspaceSummary[]> {
  const rows = await prisma.workspaceMember.findMany({
    where: { userId },
    orderBy: { createdAt: "asc" },
    select: {
      role: true,
      workspace: {
        select: {
          id: true,
          name: true,
          instagramAccounts: {
            orderBy: { connectedAt: "asc" },
            take: 1,
            select: { username: true },
          },
        },
      },
    },
  });
  return rows.map((row) => ({
    id: row.workspace.id,
    name: row.workspace.name,
    role: row.role,
    instagramUsername: row.workspace.instagramAccounts[0]?.username ?? null,
  }));
}

export async function ensureWorkspaceForUser(
  userId: string,
  email?: string | null
): Promise<Workspace> {
  await acceptPendingInvitationsForUser(userId, email);

  const existingMembership = await getWorkspaceMembership(userId);
  if (existingMembership) {
    return existingMembership.workspace;
  }

  const workspaceName = email ? `${email.split("@")[0]}'s workspace` : "My workspace";

  return prisma.workspace.create({
    data: {
      name: workspaceName,
      ownerId: userId,
      members: {
        create: {
          userId,
          role: "OWNER",
        },
      },
    },
  });
}

export async function getPrimaryWorkspace(userId: string): Promise<Workspace | null> {
  const membership = await getWorkspaceMembership(userId);
  return membership?.workspace ?? null;
}
