import { NextResponse } from "next/server";
import { requireIntegrationManager } from "@/lib/integrations/manage";
import { mcpUrl } from "@/lib/oauth/config";
import { listConnections } from "@/lib/oauth/connections";

export const dynamic = "force-dynamic";

/** GET /api/mcp-connections : the MCP address and the workspace's connected apps. */
export async function GET() {
  const access = await requireIntegrationManager();
  if (!access.ok) return access.response;
  return NextResponse.json({
    success: true,
    data: { url: mcpUrl(), connections: await listConnections(access.context.workspaceId) },
  });
}
