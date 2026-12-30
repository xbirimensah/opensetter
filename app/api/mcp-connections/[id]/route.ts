import { NextRequest, NextResponse } from "next/server";
import { audit } from "@/lib/audit";
import { requireIntegrationManager } from "@/lib/integrations/manage";
import { revokeConnection } from "@/lib/oauth/tokens";

type RouteProps = { params: Promise<{ id: string }> };

/** DELETE /api/mcp-connections/:id : ends the connection and all its tokens at once. */
export async function DELETE(_request: NextRequest, { params }: RouteProps) {
  const access = await requireIntegrationManager();
  if (!access.ok) return access.response;
  const { id } = await params;
  const { workspaceId, userId } = access.context;
  if (!(await revokeConnection(workspaceId, id))) {
    return NextResponse.json({ success: false, error: "Connection not found" }, { status: 404 });
  }
  await audit({ action: "mcp.connection_revoked", workspaceId, actorUserId: userId, detail: { connectionId: id } });
  return NextResponse.json({ success: true });
}
