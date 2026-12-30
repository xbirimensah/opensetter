import { prisma } from "@/lib/db/client";

/**
 * Whether an Instagram account may be connected to a workspace. Each
 * OpenSetter account (workspace) holds exactly one Instagram account,
 * ManyChat style: reconnecting that same account is fine (fresh token),
 * a different one needs its own OpenSetter account. Workspaces that
 * already hold several (from before this rule) keep working; they just
 * cannot add more. A disconnected account still counts: its flows and chats
 * are kept for it until someone deletes them in Settings.
 */
export async function canConnectInstagramAccount({
  workspaceId,
  instagramId,
}: {
  workspaceId: string;
  instagramId: string;
}) {
  const existingAccount = await prisma.instagramAccount.findUnique({
    where: { instagramId },
    select: { workspaceId: true },
  });

  if (existingAccount && existingAccount.workspaceId !== workspaceId) {
    return {
      allowed: false as const,
      reason: "already_connected" as const,
    };
  }

  if (!existingAccount) {
    const connectedCount = await prisma.instagramAccount.count({ where: { workspaceId } });
    if (connectedCount > 0) {
      return {
        allowed: false as const,
        reason: "one_per_account" as const,
      };
    }
  }

  return {
    allowed: true as const,
    reason: null,
  };
}

export async function getWorkspaceInstagramAccount(
  workspaceId: string,
  instagramAccountId?: string | null
) {
  if (instagramAccountId && instagramAccountId !== "all") {
    return prisma.instagramAccount.findFirst({
      where: { id: instagramAccountId, workspaceId },
    });
  }

  return prisma.instagramAccount.findFirst({
    where: { workspaceId },
    orderBy: { connectedAt: "desc" },
  });
}

