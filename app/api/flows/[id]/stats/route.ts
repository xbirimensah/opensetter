import { NextRequest, NextResponse } from "next/server";
import { flowStats } from "@/lib/flows/stats";
import { jsonError, requireWorkspace } from "../../_shared";

export const dynamic = "force-dynamic";

type RouteProps = { params: Promise<{ id: string }> };

const MAX_DAYS = 365;

/**
 * GET /api/flows/:id/stats?days=30
 *
 * Per-step event counts and run totals. Without `days` the counts cover
 * the flow's whole life.
 */
export async function GET(request: NextRequest, { params }: RouteProps) {
  const context = await requireWorkspace();
  if (context instanceof NextResponse) return context;
  const { id } = await params;

  const rawDays = request.nextUrl.searchParams.get("days");
  let days: number | null = null;
  if (rawDays !== null && rawDays !== "" && rawDays !== "all") {
    const parsed = Number(rawDays);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_DAYS) {
      return jsonError(400, `days must be a whole number from 1 to ${MAX_DAYS}`);
    }
    days = parsed;
  }

  const data = await flowStats(context.workspaceId, id, days);
  if (!data) return jsonError(404, "Flow not found");
  return NextResponse.json({ success: true, data }, { headers: { "Cache-Control": "no-store" } });
}
