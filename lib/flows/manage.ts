/**
 * Flow reads and writes for one workspace. The /api/flows routes and the
 * MCP tools both go through here, so a flow made by either obeys the same
 * shape, rules and comment trigger sync. Every function takes the
 * workspaceId of an already authorized caller and never looks outside it.
 */

import { z } from "zod";
import { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import {
  automationActiveFor,
  COMMENT_AUTOMATION_SELECT,
  commentTriggerData,
  commentTriggerFromRow,
  commentTriggerName,
  parseEditorTriggersShape,
  planCommentTriggerSync,
  rowVersion,
  type CommentAutomationRow,
} from "@/lib/flows/comment-triggers";
import {
  automationRefs,
  buildValidation,
  defaultFlowGraph,
  mergedTriggers,
  OPEN_RUN_STATUSES,
  type FlowValidation,
} from "@/lib/flows/server-validation";
import { flowFromTemplateSlug } from "@/lib/flows/template-flow";
import type { CommentTrigger, FlowGraph, FlowTrigger } from "@/lib/flows/types";
import { flowFirstText, parseFlowGraphShape, parseFlowTriggersShape } from "@/lib/flows/validate";
import { getCampaignTemplateSlugs } from "@/lib/templates/campaign-templates";

/** An expected failure with the HTTP status and payload the routes answer. */
export class FlowServiceError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly extra: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = "FlowServiceError";
  }
}

export const createFlowSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  /** Defaults to the most recently connected account. */
  instagramAccountId: z.string().min(1).max(64).optional(),
  graph: z.unknown().optional(),
  /** Editor triggers; comment triggers become DRAFT (inactive) Automation rows. */
  triggers: z.unknown().optional(),
  /** Build the flow from a campaign template (public template pages). */
  template: z.enum(getCampaignTemplateSlugs() as [string, ...string[]]).optional(),
});

export type CreateFlowInput = z.infer<typeof createFlowSchema>;

export const updateFlowSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  status: z.enum(["DRAFT", "ACTIVE", "PAUSED"]).optional(),
  graph: z.unknown().optional(),
  /** Editor triggers: Flow.triggers entries plus comment triggers. */
  triggers: z.unknown().optional(),
  /** automationId -> version the editor last saw (comment trigger concurrency). */
  triggerVersions: z.record(z.string().max(64), z.string().max(64)).optional(),
});

export type UpdateFlowInput = z.infer<typeof updateFlowSchema>;

const FLOW_INCLUDE = {
  instagramAccount: { select: { id: true, username: true, name: true } },
  automations: {
    select: COMMENT_AUTOMATION_SELECT,
    orderBy: { createdAt: "asc" },
  },
} as const;

type FlowWithRows = Prisma.FlowGetPayload<{ include: typeof FLOW_INCLUDE }>;

async function countOpenRuns(flowId: string): Promise<number> {
  return prisma.flowRun.count({
    where: { flowId, status: { in: [...OPEN_RUN_STATUSES] } },
  });
}

/** The flow as the editor reads it: comment triggers merged into `triggers`. */
function serializeFlow(flow: FlowWithRows, activeRuns: number) {
  const rows = flow.automations as CommentAutomationRow[];
  return {
    id: flow.id,
    name: flow.name,
    status: flow.status,
    instagramAccountId: flow.instagramAccountId,
    instagramAccount: flow.instagramAccount,
    graph: flow.graph,
    triggers: mergedTriggers(flow.triggers, rows),
    automations: automationRefs(rows),
    triggerVersions: Object.fromEntries(
      rows.map((row) => [row.id, rowVersion(row)]),
    ),
    activeRuns,
    createdAt: flow.createdAt,
    updatedAt: flow.updatedAt,
  };
}

/** Sends per automation (DmLog SENT), for list stats. */
async function sentCounts(workspaceId: string): Promise<Map<string, number>> {
  const rows = await prisma.dmLog.groupBy({
    by: ["automationId"],
    where: { workspaceId, status: "SENT" },
    _count: { _all: true },
  });
  return new Map(rows.map((row) => [row.automationId, row._count._all] as const));
}

/**
 * The workspace's flows (comment triggers merged into each trigger list),
 * its classic campaigns (comment automations without a flow) and accounts.
 */
export async function listFlows(workspaceId: string, accountId?: string | null) {
  const accountFilter = accountId && accountId !== "all" ? { instagramAccountId: accountId } : {};

  const [flows, classic, accounts, sends] = await Promise.all([
    prisma.flow.findMany({
      where: { workspaceId, ...accountFilter },
      include: {
        instagramAccount: { select: { id: true, username: true } },
        automations: { select: COMMENT_AUTOMATION_SELECT, orderBy: { createdAt: "asc" } },
      },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.automation.findMany({
      where: { workspaceId, flowId: null, ...accountFilter },
      select: {
        ...COMMENT_AUTOMATION_SELECT,
        instagramAccountId: true,
        instagramAccount: { select: { id: true, username: true } },
        dmMessage: true,
      },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.instagramAccount.findMany({
      where: { workspaceId },
      select: { id: true, username: true, instagramId: true, name: true },
      orderBy: { connectedAt: "desc" },
    }),
    sentCounts(workspaceId),
  ]);

  const flowIds = flows.map((f) => f.id);
  const runRows = flowIds.length
    ? await prisma.flowRun.groupBy({
        by: ["flowId", "status"],
        where: { flowId: { in: flowIds } },
        _count: { _all: true },
      })
    : [];
  const runs = new Map<string, { total: number; open: number }>();
  for (const row of runRows) {
    const entry = runs.get(row.flowId) ?? { total: 0, open: 0 };
    entry.total += row._count._all;
    if ((OPEN_RUN_STATUSES as readonly string[]).includes(row.status)) entry.open += row._count._all;
    runs.set(row.flowId, entry);
  }

  const data = flows.map((flow) => {
    const graph = parseFlowGraphShape(flow.graph);
    const stored = parseFlowTriggersShape(flow.triggers);
    const rows = flow.automations as CommentAutomationRow[];
    const run = runs.get(flow.id) ?? { total: 0, open: 0 };
    return {
      id: flow.id,
      name: flow.name,
      status: flow.status,
      instagramAccountId: flow.instagramAccountId,
      instagramAccount: flow.instagramAccount,
      triggers: [...rows.map(commentTriggerFromRow), ...(stored.ok ? stored.value : [])],
      nodeCount: graph.ok ? graph.value.nodes.length : 0,
      firstText: graph.ok ? flowFirstText(graph.value) : null,
      automations: automationRefs(rows),
      activeRuns: run.open,
      totalRuns: run.total,
      sends: rows.reduce((sum, row) => sum + (sends.get(row.id) ?? 0), 0),
      createdAt: flow.createdAt,
      updatedAt: flow.updatedAt,
    };
  });

  const classicCampaigns = classic.map((row) => ({
    id: row.id,
    name: row.name,
    isActive: row.isActive,
    instagramAccountId: row.instagramAccountId,
    instagramAccount: row.instagramAccount,
    trigger: commentTriggerFromRow(row),
    dmMessage: row.dmMessage,
    sends: sends.get(row.id) ?? 0,
    updatedAt: row.updatedAt,
  }));

  return { flows: data, classicCampaigns, accounts };
}

/** One flow with its validation, or null when this workspace has no such flow. */
export async function getFlow(workspaceId: string, id: string) {
  const flow = await prisma.flow.findFirst({
    where: { id, workspaceId },
    include: FLOW_INCLUDE,
  });
  if (!flow) return null;

  const [activeRuns, validation] = await Promise.all([
    countOpenRuns(flow.id),
    buildValidation({
      workspaceId: workspaceId,
      flowId: flow.id,
      instagramAccountId: flow.instagramAccountId,
      graph: flow.graph,
      triggers: flow.triggers,
      commentTriggers: (flow.automations as CommentAutomationRow[]).map(
        commentTriggerFromRow,
      ),
    }),
  ]);

  return { flow: serializeFlow(flow, activeRuns), validation };
}

/**
 * Creates a DRAFT flow. Comment triggers (submitted or the template's) are
 * created as inactive Automation rows linked to it.
 */
export async function createFlow(workspaceId: string, input: CreateFlowInput) {
  const account = await prisma.instagramAccount.findFirst({
    where: input.instagramAccountId ? { id: input.instagramAccountId, workspaceId } : { workspaceId },
    orderBy: { connectedAt: "desc" },
    select: { id: true },
  });
  if (!account) throw new FlowServiceError(400, "Connect an Instagram account first");

  const fromTemplate = input.template ? flowFromTemplateSlug(input.template) : null;
  const name = input.name ?? fromTemplate?.name ?? "Untitled flow";

  let graph: FlowGraph;
  if (fromTemplate) graph = fromTemplate.graph;
  else if (input.graph === undefined) graph = defaultFlowGraph();
  else {
    const shape = parseFlowGraphShape(input.graph);
    if (!shape.ok) throw new FlowServiceError(400, "The flow steps are malformed", { errors: shape.errors });
    graph = shape.value;
  }

  let flowTriggers: FlowTrigger[] = [];
  let commentTriggers: CommentTrigger[] = fromTemplate?.triggers ?? [];
  if (!fromTemplate && input.triggers !== undefined) {
    const split = parseEditorTriggersShape(input.triggers);
    if (!split.ok) throw new FlowServiceError(400, "The flow triggers are malformed", { errors: split.errors });
    flowTriggers = split.value.flowTriggers;
    commentTriggers = split.value.commentTriggers;
  }

  const flow = await prisma.$transaction(async (tx) => {
    const created = await tx.flow.create({
      data: {
        workspaceId,
        instagramAccountId: account.id,
        name,
        status: "DRAFT",
        graph: graph as unknown as Prisma.InputJsonValue,
        triggers: flowTriggers as unknown as Prisma.InputJsonValue,
      },
    });
    for (const [index, trigger] of commentTriggers.entries()) {
      await tx.automation.create({
        data: {
          ...commentTriggerData(trigger),
          name: commentTriggerName(name, index, commentTriggers.length),
          dmMessage: "",
          flowId: created.id,
          isActive: false,
          workspaceId,
          instagramAccountId: account.id,
        },
      });
    }
    return tx.flow.findFirstOrThrow({
      where: { id: created.id },
      include: {
        instagramAccount: { select: { id: true, username: true, name: true } },
        automations: { select: COMMENT_AUTOMATION_SELECT, orderBy: { createdAt: "asc" } },
      },
    });
  });

  const rows = flow.automations as CommentAutomationRow[];
  const validation = await buildValidation({
    workspaceId,
    flowId: flow.id,
    instagramAccountId: flow.instagramAccountId,
    graph: flow.graph,
    triggers: flow.triggers,
    commentTriggers: rows.map(commentTriggerFromRow),
  });

  return {
    flow: {
      ...flow,
      triggers: mergedTriggers(flow.triggers, rows),
      automations: automationRefs(rows),
      activeRuns: 0,
    },
    validation,
  };
}

class FlowSaveConflict extends Error {}

export interface FlowUpdateGuard {
  /** Refuse (409) when the flow changed since this updatedAt was read. */
  expectedUpdatedAt?: string;
  /**
   * Refuse (403) when the change could reach people: the flow is active, or
   * runs are still in flight (they finish on the saved steps even after a
   * pause).
   */
  onlyIdle?: boolean;
}

async function assertFlowGuard(tx: Pick<Prisma.TransactionClient, "flow" | "flowRun">, flowId: string, guard: FlowUpdateGuard): Promise<void> {
  if (!guard.expectedUpdatedAt && !guard.onlyIdle) return;
  const row = await tx.flow.findUniqueOrThrow({ where: { id: flowId }, select: { status: true, updatedAt: true } });
  if (guard.onlyIdle) {
    if (row.status === "ACTIVE") {
      throw new FlowServiceError(403, "This flow is live, so a change reaches people at once.");
    }
    const open = await tx.flowRun.count({ where: { flowId, status: { in: [...OPEN_RUN_STATUSES] } } });
    if (open > 0) {
      throw new FlowServiceError(403, `${open} ${open === 1 ? "person is" : "people are"} still inside this flow, so a change reaches them.`);
    }
  }
  if (guard.expectedUpdatedAt && row.updatedAt.toISOString() !== guard.expectedUpdatedAt) {
    throw new FlowServiceError(409, "This flow changed since you read it. Read it again and redo your change on the current version.");
  }
}

/**
 * Updates a flow. Drafts save with rule errors (the caller shows them); a
 * flow that is or becomes ACTIVE must have none. Comment triggers are
 * synced to their Automation rows in the same transaction as the flow, and
 * every linked row's isActive follows the flow status.
 */
export async function updateFlow(
  workspaceId: string,
  id: string,
  input: UpdateFlowInput,
  guard: FlowUpdateGuard = {}
) {
  const existing = await prisma.flow.findFirst({
    where: { id, workspaceId: workspaceId },
    include: FLOW_INCLUDE,
  });
  if (!existing) throw new FlowServiceError(404, "Flow not found");
  // Checked again below on the locked row; here so a refusal comes before
  // a list of problems the caller may not fix anyway.
  await assertFlowGuard(prisma, existing.id, guard);
  const existingRows = existing.automations as CommentAutomationRow[];

  const data: Prisma.FlowUpdateInput = {};
  const nextName = input.name ?? existing.name;
  if (input.name !== undefined) data.name = input.name;
  if (input.status !== undefined) data.status = input.status;

  let graphInput: unknown = existing.graph;
  if (input.graph !== undefined) {
    const graph = parseFlowGraphShape(input.graph);
    if (!graph.ok)
      throw new FlowServiceError(400, "The flow steps are malformed", {
        errors: graph.errors,
      });
    graphInput = graph.value;
    data.graph = graph.value as unknown as Prisma.InputJsonValue;
  }

  let triggersInput: unknown = existing.triggers;
  // undefined: the request leaves the comment triggers alone.
  let submittedComments: CommentTrigger[] | undefined;
  if (input.triggers !== undefined) {
    const split = parseEditorTriggersShape(input.triggers);
    if (!split.ok)
      throw new FlowServiceError(400, "The flow triggers are malformed", {
        errors: split.errors,
      });
    triggersInput = split.value.flowTriggers;
    submittedComments = split.value.commentTriggers;
    data.triggers = split.value
      .flowTriggers as unknown as Prisma.InputJsonValue;
  }
  const commentTriggers =
    submittedComments ?? existingRows.map(commentTriggerFromRow);

  const plan = submittedComments
    ? planCommentTriggerSync({
        existing: existingRows,
        submitted: submittedComments,
        flowName: nextName,
        renamed: nextName !== existing.name,
        versions: input.triggerVersions,
      })
    : null;
  if (plan && plan.conflicts.length > 0) {
    const rowById = new Map(existingRows.map((row) => [row.id, row] as const));
    throw new FlowServiceError(
      409,
      "A comment trigger changed outside the editor. It was refreshed; check it and save again.",
      {
        conflicts: plan.conflicts.map((conflict) => ({
          clientId: conflict.clientId,
          trigger: commentTriggerFromRow(
            rowById.get(conflict.id) as CommentAutomationRow,
          ),
        })),
      },
    );
  }

  const validation = await buildValidation({
    workspaceId: workspaceId,
    flowId: existing.id,
    instagramAccountId: existing.instagramAccountId,
    graph: graphInput,
    triggers: triggersInput,
    commentTriggers,
  });

  const nextStatus = input.status ?? existing.status;
  if (nextStatus === "ACTIVE" && validation.errors.length > 0) {
    const count = validation.errors.length;
    throw new FlowServiceError(
      400,
      `Fix ${count} ${count === 1 ? "problem" : "problems"} before this flow can go live.`,
      { errors: validation.errors.map((issue) => issue.message), validation },
    );
  }

  const isActive = automationActiveFor(nextStatus);
  const idMap: Record<string, string> = {};
  try {
    await prisma.$transaction(async (tx) => {
      // One save per flow at a time: lock the flow row, then make sure its
      // comment rows are still the ones this save was planned against, so two
      // concurrent saves can't both create the same trigger.
      await tx.$queryRaw`SELECT 1 FROM "Flow" WHERE "id" = ${existing.id} FOR UPDATE`;
      // Going live: what was validated above has to be what is stored now.
      await assertFlowGuard(tx, existing.id, input.status === "ACTIVE" ? { expectedUpdatedAt: existing.updatedAt.toISOString(), ...guard } : guard);
      const current = await tx.automation.findMany({
        where: { flowId: existing.id },
        select: { id: true },
      });
      const planned = new Set(existingRows.map((row) => row.id));
      if (
        current.length !== planned.size ||
        current.some((row) => !planned.has(row.id))
      ) {
        throw new FlowSaveConflict();
      }
      await tx.flow.update({ where: { id: existing.id }, data });

      if (plan) {
        for (const match of plan.matches) idMap[match.clientId] = match.id;
        if (plan.deletes.length > 0) {
          await tx.automation.deleteMany({
            where: { id: { in: plan.deletes }, flowId: existing.id },
          });
        }
        for (const update of plan.updates) {
          await tx.automation.update({
            where: { id: update.id },
            data: update.data,
          });
        }
        for (const create of plan.creates) {
          const row = await tx.automation.create({
            data: {
              ...create.data,
              name: create.name,
              // Flow-backed rows never send the simple DM; the flow brings its own.
              dmMessage: "",
              flowId: existing.id,
              isActive,
              workspaceId: workspaceId,
              instagramAccountId: existing.instagramAccountId,
            },
            select: { id: true },
          });
          idMap[create.clientId] = row.id;
        }
      } else if (nextName !== existing.name) {
        // Renamed without touching the triggers: rename the rows anyway.
        for (const [index, row] of existingRows.entries()) {
          const name = commentTriggerName(nextName, index, existingRows.length);
          if (row.name !== name)
            await tx.automation.update({
              where: { id: row.id },
              data: { name },
            });
        }
      }

      // Only rows that disagree, so untouched rows keep their updatedAt.
      await tx.automation.updateMany({
        where: { flowId: existing.id, isActive: !isActive },
        data: { isActive },
      });
    });
  } catch (error) {
    if (error instanceof FlowSaveConflict) {
      throw new FlowServiceError(
        409,
        "This flow was just saved somewhere else. Reload to get the latest version.",
      );
    }
    throw error;
  }

  const flow = (await prisma.flow.findFirst({
    where: { id: existing.id, workspaceId },
    include: FLOW_INCLUDE,
  })) as FlowWithRows;

  return {
    flow: { ...serializeFlow(flow, await countOpenRuns(flow.id)), idMap },
    validation,
  };
}

export type { FlowValidation };
