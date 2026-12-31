import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { audit } from "@/lib/audit";
import {
  badRequest,
  ENDPOINT_VIEW_SELECT,
  notManager,
  readJson,
  requireIntegrationManager,
  toEndpointViews,
  updateEndpointSchema,
} from "@/lib/integrations/manage";
import { writeAsManager } from "@/lib/integrations/member-access";

type RouteProps = { params: Promise<{ id: string }> };

function notFound() {
  return NextResponse.json({ success: false, error: "Webhook not found" }, { status: 404 });
}

export async function PATCH(request: NextRequest, { params }: RouteProps) {
  const access = await requireIntegrationManager();
  if (!access.ok) return access.response;
  const { id } = await params;
  const parsed = updateEndpointSchema.safeParse(await readJson(request));
  if (!parsed.success) return badRequest(parsed.error);

  const { workspaceId, userId } = access.context;
  const { url } = parsed.data;
  const count = await writeAsManager({ workspaceId, userId }, async (tx) => {
    const [current] = await tx.$queryRaw<Array<{ url: string }>>`
      SELECT "url" FROM "WebhookEndpoint" WHERE "id" = ${id} AND "workspaceId" = ${workspaceId} FOR UPDATE`;
    // A new address belongs to whoever set it; sending the old one again changes nothing.
    const urlSetBy = url && current && url !== current.url ? { urlSetById: userId } : {};
    return (await tx.webhookEndpoint.updateMany({ where: { id, workspaceId }, data: { ...parsed.data, ...urlSetBy } })).count;
  });
  if (count === null) return notManager();
  if (count === 0) return notFound();
  const row = await prisma.webhookEndpoint.findFirst({ where: { id, workspaceId }, select: ENDPOINT_VIEW_SELECT });
  if (!row) return notFound();
  if (parsed.data.url) {
    await audit({
      action: "webhooks.endpoint_saved",
      workspaceId,
      actorUserId: userId,
      detail: { endpointId: id, host: new URL(row.url).host },
    });
  }
  const [endpoint] = await toEndpointViews(workspaceId, [row]);
  return NextResponse.json({ success: true, data: { endpoint } });
}

export async function DELETE(_request: NextRequest, { params }: RouteProps) {
  const access = await requireIntegrationManager();
  if (!access.ok) return access.response;
  const { id } = await params;
  const { workspaceId, userId } = access.context;
  const { count } = await prisma.webhookEndpoint.deleteMany({ where: { id, workspaceId } });
  if (count === 0) return notFound();
  await audit({ action: "webhooks.endpoint_removed", workspaceId, actorUserId: userId, detail: { endpointId: id } });
  return NextResponse.json({ success: true });
}
