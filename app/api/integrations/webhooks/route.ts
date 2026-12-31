import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { audit } from "@/lib/audit";
import { encryptToken } from "@/lib/meta/oauth";
import { newWebhookSecret } from "@/lib/integrations/events";
import {
  badRequest,
  createEndpointSchema,
  ENDPOINT_VIEW_SELECT,
  MAX_ENDPOINTS,
  notManager,
  readJson,
  requireIntegrationManager,
  toEndpointViews,
} from "@/lib/integrations/manage";
import { writeAsManager } from "@/lib/integrations/member-access";

export async function GET() {
  const access = await requireIntegrationManager();
  if (!access.ok) return access.response;
  const { workspaceId } = access.context;
  const rows = await prisma.webhookEndpoint.findMany({
    where: { workspaceId },
    select: ENDPOINT_VIEW_SELECT,
    orderBy: { createdAt: "asc" },
  });
  return NextResponse.json({ success: true, data: { endpoints: await toEndpointViews(workspaceId, rows) } });
}

/** Add an endpoint. The signing secret is returned once, here only. */
export async function POST(request: NextRequest) {
  const access = await requireIntegrationManager();
  if (!access.ok) return access.response;
  const parsed = createEndpointSchema.safeParse(await readJson(request));
  if (!parsed.success) return badRequest(parsed.error);

  const { workspaceId, userId } = access.context;
  const count = await prisma.webhookEndpoint.count({ where: { workspaceId } });
  if (count >= MAX_ENDPOINTS) return badRequest(`A workspace can have up to ${MAX_ENDPOINTS} webhooks.`);

  const secret = newWebhookSecret();
  const row = await writeAsManager({ workspaceId, userId }, (tx) =>
    tx.webhookEndpoint.create({
      data: {
        workspaceId,
        url: parsed.data.url,
        urlSetById: userId,
        events: parsed.data.events,
        secret: encryptToken(secret),
      },
      select: ENDPOINT_VIEW_SELECT,
    })
  );
  if (!row) return notManager();
  await audit({
    action: "webhooks.endpoint_saved",
    workspaceId,
    actorUserId: userId,
    detail: { endpointId: row.id, host: new URL(row.url).host },
  });
  const [endpoint] = await toEndpointViews(workspaceId, [row]);
  return NextResponse.json({ success: true, data: { endpoint, secret } }, { status: 201 });
}
