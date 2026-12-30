/**
 * Webhook headers often hold a password or token. Clients see their names
 * only; sent back unchanged, the placeholder keeps the stored value.
 */

import type { FlowGraph } from "@/lib/flows/types";
import type { ParseResult } from "@/lib/flows/validate";

export const HIDDEN_VALUE = "(hidden)";

function mapHeaders(headers: Record<string, string>, fn: (name: string, value: string) => string): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, fn(name, value)]));
}

export function hideWebhookHeaders(nodes: FlowGraph["nodes"]): FlowGraph["nodes"] {
  return nodes.map((node) =>
    node.type !== "action"
      ? node
      : {
          ...node,
          actions: node.actions.map((action) =>
            action.type === "webhook" && action.headers
              ? { ...action, headers: mapHeaders(action.headers, () => HIDDEN_VALUE) }
              : action
          ),
        }
  );
}

/** Puts stored values back, but never sends them to another address than before. */
export function restoreWebhookHeaders(graph: FlowGraph, stored: FlowGraph | null): ParseResult<FlowGraph> {
  const known = new Map(
    (stored?.nodes ?? []).flatMap((node) =>
      node.type === "action"
        ? node.actions.flatMap((action) => (action.type === "webhook" ? [[action.id, action] as const] : []))
        : []
    )
  );
  const errors: string[] = [];
  const nodes = graph.nodes.map((node) => {
    if (node.type !== "action") return node;
    const actions = node.actions.map((action) => {
      if (action.type !== "webhook" || !action.headers) return action;
      const before = known.get(action.id);
      const headers = mapHeaders(action.headers, (name, value) => {
        if (value !== HIDDEN_VALUE) return value;
        const old = before?.url === action.url ? before.headers?.[name] : undefined;
        if (old === undefined) {
          errors.push(
            `"${node.name ?? node.id}", webhook header "${name}": the hidden value only stays when the action id and url stay the same. Ask the user for the value or leave the header out.`
          );
        }
        return old ?? value;
      });
      return { ...action, headers };
    });
    return { ...node, actions };
  });
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: { ...graph, nodes } };
}
