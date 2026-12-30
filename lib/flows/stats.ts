/** Per-step event counts and run totals of one flow. */

import { prisma } from "@/lib/db/client";

/** Event types counted per step. */
const NODE_EVENT_TYPES = [
  "SENT",
  "CLICKED",
  "INPUT_VALID",
  "INPUT_INVALID",
  "REPLIED",
  "CONDITION_TRUE",
  "CONDITION_FALSE",
  "SEND_FAILED",
] as const;

type NodeEventType = (typeof NODE_EVENT_TYPES)[number];

const RUN_STATUSES = ["RUNNING", "WAITING", "COMPLETED", "FAILED", "CANCELLED", "EXPIRED"] as const;

function emptyNodeCounts(): Record<NodeEventType, number> {
  return Object.fromEntries(NODE_EVENT_TYPES.map((type) => [type, 0])) as Record<NodeEventType, number>;
}

/** Null when the workspace has no such flow. `days` null covers the flow's whole life. */
export async function flowStats(workspaceId: string, id: string, days: number | null) {
  const since = days ? new Date(Date.now() - days * 24 * 60 * 60 * 1000) : null;

  const flow = await prisma.flow.findFirst({
    where: { id, workspaceId: workspaceId },
    select: { id: true },
  });
  if (!flow) return null;

  const [eventRows, runRows] = await Promise.all([
    prisma.flowEvent.groupBy({
      by: ["nodeId", "type"],
      where: {
        flowId: flow.id,
        type: { in: [...NODE_EVENT_TYPES] },
        ...(since ? { createdAt: { gte: since } } : {}),
      },
      _count: { _all: true },
    }),
    prisma.flowRun.groupBy({
      by: ["status"],
      where: { flowId: flow.id, ...(since ? { startedAt: { gte: since } } : {}) },
      _count: { _all: true },
    }),
  ]);

  const nodes: Record<string, Record<NodeEventType, number>> = {};
  const totals = emptyNodeCounts();
  for (const row of eventRows) {
    const type = row.type as NodeEventType;
    nodes[row.nodeId] ??= emptyNodeCounts();
    nodes[row.nodeId][type] += row._count._all;
    totals[type] += row._count._all;
  }

  const runs = Object.fromEntries(RUN_STATUSES.map((status) => [status, 0])) as Record<
    (typeof RUN_STATUSES)[number],
    number
  > & { total?: number };
  let totalRuns = 0;
  for (const row of runRows) {
    runs[row.status as (typeof RUN_STATUSES)[number]] = row._count._all;
    totalRuns += row._count._all;
  }

  return { days, since: since?.toISOString() ?? null, nodes, totals, runs: { ...runs, total: totalRuns } };
}
