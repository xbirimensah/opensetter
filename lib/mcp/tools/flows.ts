/** Flow building tools: the guide, reading, checking and writing drafts. */

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { triggersForCopy } from "@/lib/flows/comment-triggers";
import { createFlow, FlowServiceError, getFlow, listFlows, updateFlow } from "@/lib/flows/manage";
import { buildValidation } from "@/lib/flows/server-validation";
import { flowStats } from "@/lib/flows/stats";
import { randomFlowId } from "@/lib/flows/template-flow";
import type { EditorTrigger } from "@/lib/flows/types";
import { parseFlowGraphShape } from "@/lib/flows/validate";
import { hasScope, type McpCaller } from "../caller";
import { flowGuideText } from "../flow-guide";
import { normalizeGraph, normalizeTriggers } from "../flow-input";
import { flowEditUrl, flowSummary, flowView, triggersView, validationView } from "../flow-view";
import { defineTool, McpToolError, UNTRUSTED_NOTE } from "../tool";
import { accountIdSchema, pickAccount } from "./accounts";

const idSchema = z.string().min(1).max(64);
const nameSchema = z.string().trim().min(1).max(100);

/** Loose on purpose: the editor's own schema checks it, with messages that name the step. */
const graphSchema = z
  .looseObject({ startNodeId: z.string().nullable().optional(), nodes: z.array(z.looseObject({ type: z.string() })) })
  .describe('Steps of the flow: { "startNodeId", "nodes": [...] }, in the format of get_flow_guide.');
const triggersSchema = z
  .array(z.looseObject({ type: z.string() }))
  .describe("What starts the flow, in the format of get_flow_guide.");

const MAX_LISTED_FLOWS = 200;

function malformed(what: string, errors: string[]): McpToolError {
  return new McpToolError(`${what} not saved: the format is wrong. Fix these points and send it again.`, { problems: errors });
}

function readGraph(input: unknown, stored: unknown = null) {
  const previous = stored ? parseFlowGraphShape(stored) : null;
  const graph = normalizeGraph(input, previous?.ok ? previous.value : null);
  if (!graph.ok) throw malformed("Flow", graph.errors);
  return graph.value;
}

function readTriggers(input: unknown, ownRowIds: string[] = []) {
  const triggers = normalizeTriggers(input, ownRowIds);
  if (!triggers.ok) throw malformed("Flow", triggers.errors);
  return triggers.value;
}

async function mustGetFlow(caller: McpCaller, flowId: string) {
  const found = await getFlow(caller.workspaceId, flowId);
  if (!found) throw new McpToolError("Flow not found. Use list_flows to see the flows of this workspace.");
  return found;
}

function nextStep(ready: boolean): string {
  return ready
    ? "Saved as a draft. Give the user the editUrl. It reaches nobody until it is activated."
    : "Saved as a draft, but it cannot be activated yet. Fix the problems with update_flow.";
}

function registerReads(server: McpServer, caller: McpCaller): void {
  const { workspaceId } = caller;

  defineTool(server, caller, {
    name: "get_flow_guide",
    title: "Read the flow guide",
    description:
      "How a flow is written: all triggers, steps, blocks, buttons, actions, limits, Instagram's one-message rule after a comment, and complete examples. Read it before you create or edit a flow.",
    scope: "read",
    input: z.object({}),
    run: async () => flowGuideText(),
  });

  defineTool(server, caller, {
    name: "list_flows",
    title: "List flows",
    description: `Flows of this workspace with status, triggers, run counts and edit link. ${UNTRUSTED_NOTE}`,
    scope: "read",
    input: z.object({
      instagramAccountId: accountIdSchema,
      status: z.enum(["DRAFT", "ACTIVE", "PAUSED"]).optional(),
    }),
    run: async ({ instagramAccountId, status }) => {
      const { flows } = await listFlows(workspaceId, instagramAccountId);
      const matching = status ? flows.filter((flow) => flow.status === status) : flows;
      return {
        total: matching.length,
        flows: matching.slice(0, MAX_LISTED_FLOWS).map((flow) => ({
          id: flow.id,
          name: flow.name,
          status: flow.status,
          instagramAccount: flow.instagramAccount,
          triggers: triggersView(flow.triggers),
          steps: flow.nodeCount,
          firstText: flow.firstText,
          peopleInside: flow.activeRuns,
          runs: flow.totalRuns,
          updatedAt: flow.updatedAt,
          editUrl: flowEditUrl(flow.id),
        })),
      };
    },
  });

  defineTool(server, caller, {
    name: "get_flow",
    title: "Read a flow",
    description:
      "One flow in full: triggers, steps, status, problems and warnings. The result's version is needed for update_flow. Works well as a pattern for a new flow in the same style.",
    scope: "read",
    input: z.object({ flowId: idSchema }),
    run: async ({ flowId }) => {
      const { flow, validation } = await mustGetFlow(caller, flowId);
      return { ...flowView(flow, validation), peopleInside: flow.activeRuns };
    },
  });

  defineTool(server, caller, {
    name: "validate_flow",
    title: "Check a flow without saving",
    description:
      "Checks steps and triggers against the editor's rules and Instagram's limits and saves nothing. Each problem names the step and the fix.",
    scope: "read",
    input: z.object({
      instagramAccountId: accountIdSchema,
      flowId: idSchema.optional().describe("Set it when this is a new version of an existing flow."),
      graph: graphSchema,
      triggers: triggersSchema,
    }),
    run: async (input) => {
      const existing = input.flowId ? (await mustGetFlow(caller, input.flowId)).flow : null;
      const accountId = existing?.instagramAccountId ?? (await pickAccount(workspaceId, input.instagramAccountId)).id;
      const graph = readGraph(input.graph, existing?.graph);
      const triggers = readTriggers(input.triggers);
      return validationView(
        await buildValidation({
          workspaceId,
          flowId: existing?.id ?? null,
          instagramAccountId: accountId,
          graph,
          triggers: triggers.flowTriggers,
          commentTriggers: triggers.commentTriggers,
        })
      );
    },
  });

  defineTool(server, caller, {
    name: "get_flow_stats",
    title: "Read flow stats",
    description: "Runs of a flow by result, and per step how many messages were sent, tapped and answered.",
    scope: "read",
    input: z.object({
      flowId: idSchema,
      days: z.int().min(1).max(365).optional().describe("Only the last N days. Leave out for all time."),
    }),
    run: async ({ flowId, days }) => {
      const stats = await flowStats(workspaceId, flowId, days ?? null);
      if (!stats) throw new McpToolError("Flow not found. Use list_flows to see the flows of this workspace.");
      return stats;
    },
  });
}

function registerWrites(server: McpServer, caller: McpCaller): void {
  const { workspaceId } = caller;

  defineTool(server, caller, {
    name: "create_flow",
    title: "Create a flow as a draft",
    description:
      "Creates a new flow as a draft, which reaches nobody. Read get_flow_guide first. Returns the edit link plus problems and warnings to fix. Any type the editor knows can be used.",
    scope: "drafts",
    input: z.object({
      name: nameSchema.describe("Short name the user recognizes."),
      instagramAccountId: accountIdSchema,
      triggers: triggersSchema,
      graph: graphSchema,
    }),
    run: async (input) => {
      const account = await pickAccount(workspaceId, input.instagramAccountId);
      const graph = readGraph(input.graph);
      const triggers = readTriggers(input.triggers);
      const { flow, validation } = await createFlow(workspaceId, {
        name: input.name,
        instagramAccountId: account.id,
        graph,
        triggers: triggers.all,
      });
      const summary = flowSummary(flow, validation);
      return { ...summary, triggers: triggersView(flow.triggers), next: nextStep(summary.readyToActivate) };
    },
  });

  defineTool(server, caller, {
    name: "update_flow",
    title: "Edit a flow",
    description:
      "Changes the name, steps or triggers of a flow. Call get_flow first and send its version. graph and triggers each replace the whole list, so send everything that should stay, with the same step and trigger ids. Leaving out a comment trigger deletes it with its send history. A flow that is live, or that people are still inside, can only be changed with the live permission.",
    scope: "drafts",
    destructive: true,
    input: z.object({
      flowId: idSchema,
      version: z.iso.datetime().describe("The version from get_flow, create_flow or the last update_flow."),
      name: nameSchema.optional(),
      graph: graphSchema.optional(),
      triggers: triggersSchema.optional(),
    }),
    run: async (input) => {
      if (input.name === undefined && !input.graph && !input.triggers) {
        throw new McpToolError("Nothing to change: send name, graph or triggers.");
      }
      const current = await mustGetFlow(caller, input.flowId);
      const rowIds = current.flow.automations.map((row) => row.id);
      const { flow, validation } = await updateFlow(
        workspaceId,
        input.flowId,
        {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.graph ? { graph: readGraph(input.graph, current.flow.graph) } : {}),
          ...(input.triggers ? { triggers: readTriggers(input.triggers, rowIds).all } : {}),
        },
        { expectedUpdatedAt: input.version, onlyIdle: !hasScope(caller, "live") }
      ).catch((error: unknown) => {
        throw error instanceof FlowServiceError && error.status === 403
          ? new McpToolError(
              `${error.message} This connection has no permission for live actions. Offer to make the change in a copy (duplicate_flow), or let the user edit it in OpenSetter.`,
              { editUrl: flowEditUrl(input.flowId) }
            )
          : error;
      });
      if (current.flow.status === "ACTIVE" || current.flow.activeRuns > 0) {
        await audit({
          action: "mcp.live_flow_changed",
          workspaceId,
          actorUserId: caller.userId,
          detail: { flowId: flow.id, via: caller.via, credentialId: caller.credentialId },
        });
      }
      const summary = flowSummary(flow, validation);
      return {
        ...summary,
        triggers: triggersView(flow.triggers),
        next:
          flow.status === "ACTIVE"
            ? "Saved. This flow is live, so the change applies now."
            : nextStep(summary.readyToActivate),
      };
    },
  });

  defineTool(server, caller, {
    name: "duplicate_flow",
    title: "Copy a flow as a draft",
    description: "Copies a flow, live or not, into a new draft. The original does not change.",
    scope: "drafts",
    input: z.object({ flowId: idSchema, name: nameSchema.optional() }),
    run: async ({ flowId, name }) => {
      const { flow: source } = await mustGetFlow(caller, flowId);
      const { flow, validation } = await createFlow(workspaceId, {
        name: name ?? `${source.name} (copy)`.slice(0, 100),
        instagramAccountId: source.instagramAccountId,
        graph: source.graph,
        triggers: Array.isArray(source.triggers)
          ? triggersForCopy(source.triggers as EditorTrigger[], () => randomFlowId("t"))
          : [],
      });
      return flowView(flow, validation);
    },
  });
}

export function registerFlowTools(server: McpServer, caller: McpCaller): void {
  registerReads(server, caller);
  registerWrites(server, caller);
}

