/** Active connections as Settings shows them. Never a token or its hash. */

import { prisma } from "@/lib/db/client";

export interface McpConnectionView {
  id: string;
  clientName: string;
  redirectHost: string;
  connectedBy: string;
  canGoLive: boolean;
  lastUsedAt: string | null;
  createdAt: string;
}

export async function listConnections(workspaceId: string): Promise<McpConnectionView[]> {
  const rows = await prisma.mcpConnection.findMany({
    where: { workspaceId, revokedAt: null, activatedAt: { not: null } },
    select: {
      id: true,
      clientName: true,
      redirectHost: true,
      scopes: true,
      lastUsedAt: true,
      createdAt: true,
      user: { select: { name: true, email: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  return rows.map((row) => ({
    id: row.id,
    clientName: row.clientName,
    redirectHost: row.redirectHost,
    connectedBy: row.user.name ?? row.user.email ?? "a team member",
    canGoLive: row.scopes.includes("live"),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }));
}
