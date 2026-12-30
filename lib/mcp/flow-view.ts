/** How the MCP tools show a flow: the editor's format without layout and row internals. */

import { issuerUrl } from "@/lib/oauth/config";
import type { FlowValidation } from "@/lib/flows/manage";
import type { EditorTrigger, FlowGraph } from "@/lib/flows/types";
import type { FlowIssue } from "@/lib/flows/validate";
import { hideWebhookHeaders } from "./webhook-secrets";

export function flowEditUrl(flowId: string): string {
  return `${issuerUrl()}/flows/${flowId}`;
}

function issueView(issue: FlowIssue) {
  return {
    ...(issue.nodeId ? { stepId: issue.nodeId } : {}),
    ...(issue.triggerId ? { triggerId: issue.triggerId } : {}),
    message: issue.message,
  };
}

export function validationView(validation: FlowValidation) {
  const { errors, warnings } = validation;
  return {
    readyToActivate: errors.length === 0,
    problems: errors.map(issueView),
    warnings: warnings.map(issueView),
  };
}

export function graphView(graph: unknown): unknown {
  const value = graph as FlowGraph | null;
  if (!value || !Array.isArray(value.nodes)) return graph;
  return {
    startNodeId: value.startNodeId,
    nodes: hideWebhookHeaders(value.nodes).map((node) => Object.fromEntries(Object.entries(node).filter(([key]) => key !== "position"))),
  };
}

export function triggersView(triggers: unknown): unknown {
  if (!Array.isArray(triggers)) return triggers;
  return (triggers as EditorTrigger[]).map((trigger) =>
    Object.fromEntries(Object.entries(trigger).filter(([key]) => key !== "version" && key !== "automationId"))
  );
}

interface FlowLike {
  id: string;
  name: string;
  status: string;
  instagramAccount: { id: string; username: string };
  graph: unknown;
  triggers: unknown;
  updatedAt: Date;
}

/** `version` goes back into update_flow, so an edit never overwrites a newer one. */
export function flowView(flow: FlowLike, validation: FlowValidation) {
  return {
    ...flowSummary(flow, validation),
    triggers: triggersView(flow.triggers),
    graph: graphView(flow.graph),
  };
}

export function flowSummary(flow: FlowLike, validation: FlowValidation) {
  return {
    id: flow.id,
    name: flow.name,
    status: flow.status,
    version: flow.updatedAt.toISOString(),
    editUrl: flowEditUrl(flow.id),
    instagramAccount: { id: flow.instagramAccount.id, username: flow.instagramAccount.username },
    ...validationView(validation),
  };
}
