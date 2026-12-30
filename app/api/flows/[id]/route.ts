import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { getFlow, updateFlow, updateFlowSchema } from "@/lib/flows/manage";
import { parseFlowGraphShape, referencedFlowIds } from "@/lib/flows/validate";
import { flowErrorResponse, jsonError, readJsonBody, requireWorkspace } from "../_shared";

export const dynamic = "force-dynamic";

type RouteProps = { params: Promise<{ id: string }> };

/** GET /api/flows/:id : the flow (comment triggers merged in) and its validation. */
export async function GET(_request: NextRequest, { params }: RouteProps) {
  const context = await requireWorkspace();
  if (context instanceof NextResponse) return context;
  const { id } = await params;
  const found = await getFlow(context.workspaceId, id);
  if (!found) return jsonError(404, "Flow not found");
  return NextResponse.json(
    { success: true, data: found.flow, validation: found.validation },
    { headers: { "Cache-Control": "no-store" } }
  );
}

/**
 * PUT /api/flows/:id { name?, status?, graph?, triggers?, triggerVersions? }
 * (see updateFlow for the save rules).
 */
export async function PUT(request: NextRequest, { params }: RouteProps) {
  const context = await requireWorkspace({
    manage: true,
    action: "change flows",
  });
  if (context instanceof NextResponse) return context;
  const { id } = await params;

  const read = await readJsonBody(request);
  if (!read.ok) return read.response;
  const parsed = updateFlowSchema.safeParse(read.body);
  if (!parsed.success) {
    return jsonError(400, "Invalid input", { details: parsed.error.flatten() });
  }
  try {
    const { flow, validation } = await updateFlow(context.workspaceId, id, parsed.data);
    return NextResponse.json({ success: true, data: flow, validation });
  } catch (error) {
    return flowErrorResponse(error);
  }
}

/**
 * DELETE /api/flows/:id : deletes the flow and its comment triggers (their
 * Automation rows and send history) together, so no campaign is ever left
 * without its flow. Refused (409) while other flows start this one.
 */
export async function DELETE(_request: NextRequest, { params }: RouteProps) {
  const context = await requireWorkspace({
    manage: true,
    action: "delete flows",
  });
  if (context instanceof NextResponse) return context;
  const { id } = await params;

  const flow = await prisma.flow.findFirst({
    where: { id, workspaceId: context.workspaceId },
    select: { id: true, name: true },
  });
  if (!flow) return jsonError(404, "Flow not found");

  // Other flows that start this one would break silently, so refuse.
  const siblings = await prisma.flow.findMany({
    where: { workspaceId: context.workspaceId, id: { not: flow.id } },
    select: { id: true, name: true, graph: true },
  });
  const starters = siblings
    .filter((sibling) => {
      const graph = parseFlowGraphShape(sibling.graph);
      return (
        graph.ok &&
        referencedFlowIds(graph.value).some((ref) => ref.flowId === flow.id)
      );
    })
    .map((sibling) => ({ id: sibling.id, name: sibling.name }));
  if (starters.length > 0) {
    const names = starters.map((s) => `"${s.name}"`).join(", ");
    return jsonError(
      409,
      `The ${starters.length === 1 ? "flow" : "flows"} ${names} ${starters.length === 1 ? "starts" : "start"} this flow. Remove those steps or buttons first.`,
      { flows: starters },
    );
  }

  // Automation.flowId is onDelete: SetNull; a comment row left without its
  // flow would fall back to the classic DM pipeline. Delete them together.
  const [deletedTriggers] = await prisma.$transaction([
    prisma.automation.deleteMany({
      where: { flowId: flow.id, workspaceId: context.workspaceId },
    }),
    prisma.flow.delete({ where: { id: flow.id } }),
  ]);
  return NextResponse.json({
    success: true,
    data: { deleted: true, commentTriggers: deletedTriggers.count },
  });
}
