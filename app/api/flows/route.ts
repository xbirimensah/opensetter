import { NextRequest, NextResponse } from "next/server";
import { createFlow, createFlowSchema, listFlows } from "@/lib/flows/manage";
import { flowErrorResponse, jsonError, readJsonBody, requireWorkspace } from "./_shared";

// Read-your-writes list (a new flow must show up at once): never cache.
export const dynamic = "force-dynamic";

/**
 * GET /api/flows?instagramAccountId= : the workspace's flows (comment
 * triggers merged into each trigger list), its classic campaigns (comment
 * automations without a flow) and its accounts.
 */
export async function GET(request: NextRequest) {
  const context = await requireWorkspace();
  if (context instanceof NextResponse) return context;
  const { flows, classicCampaigns, accounts } = await listFlows(
    context.workspaceId,
    request.nextUrl.searchParams.get("instagramAccountId")
  );
  return NextResponse.json(
    { success: true, data: flows, classicCampaigns, accounts },
    { headers: { "Cache-Control": "no-store" } }
  );
}

/**
 * POST /api/flows { name?, instagramAccountId?, graph?, triggers?, template? }
 * creates a DRAFT flow. Comment triggers in `triggers` (or the template's)
 * are created as inactive Automation rows linked to it.
 */
export async function POST(request: NextRequest) {
  const context = await requireWorkspace({ manage: true, action: "create flows" });
  if (context instanceof NextResponse) return context;

  const read = await readJsonBody(request);
  if (!read.ok) return read.response;
  const parsed = createFlowSchema.safeParse(read.body);
  if (!parsed.success) {
    return jsonError(400, "Invalid input", { details: parsed.error.flatten() });
  }
  try {
    const { flow, validation } = await createFlow(context.workspaceId, parsed.data);
    return NextResponse.json({ success: true, data: flow, validation }, { status: 201 });
  } catch (error) {
    return flowErrorResponse(error);
  }
}
