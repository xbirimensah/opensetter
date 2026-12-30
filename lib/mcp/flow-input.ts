/**
 * Turns the flow JSON an MCP client sends into the editor's own format.
 *
 * The client may leave out what the editor would fill in (ids of blocks and
 * buttons, empty `next`, layout), and gets told about everything else: a
 * field the format does not have is an error here, because the editor's
 * schema would drop it silently. The result always passes the same shape
 * schemas as an editor save.
 */

import { autoLayout } from "@/components/flows/canvas/model";
import { createCommentTrigger, parseEditorTriggersShape, type SplitTriggers } from "@/lib/flows/comment-triggers";
import { randomFlowId } from "@/lib/flows/template-flow";
import type { EditorTrigger, FlowGraph } from "@/lib/flows/types";
import { parseFlowGraphShape, type ParseResult } from "@/lib/flows/validate";
import { restoreWebhookHeaders } from "./webhook-secrets";

type Json = Record<string, unknown>;

/** Unknown fields reported per call; more only repeats the point. */
const MAX_UNKNOWN_FIELDS = 10;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function withId(value: Json, prefix: string): Json {
  return value.id === undefined ? { ...value, id: randomFlowId(prefix) } : value;
}

function mapList(value: unknown, fn: (item: Json) => Json): unknown {
  return Array.isArray(value) ? value.map((item) => (isRecord(item) ? fn(item) : item)) : value;
}

/** Sets defaults only for keys that are absent, never for wrong values. */
function defaults(value: Json, fallback: Json): Json {
  const missing = Object.fromEntries(Object.entries(fallback).filter(([key]) => value[key] === undefined));
  return { ...value, ...missing };
}

const fillButton = (button: Json): Json =>
  withId(button.type === "next" ? defaults(button, { next: null }) : button, "b");

const fillCard = (card: Json): Json => {
  const filled = defaults(withId(card, "k"), { buttons: [] });
  return { ...filled, buttons: mapList(filled.buttons, fillButton) };
};

const fillContent = (content: Json): Json => ({
  ...withId(content, "c"),
  ...(content.buttons !== undefined ? { buttons: mapList(content.buttons, fillButton) } : {}),
  ...(content.cards !== undefined ? { cards: mapList(content.cards, fillCard) } : {}),
});

function fillNode(raw: Json): Json {
  const node = withId(raw, "n");
  switch (node.type) {
    case "message":
      return {
        ...node,
        contents: mapList(node.contents, fillContent),
        ...(node.quickReplies !== undefined
          ? { quickReplies: mapList(node.quickReplies, (q) => defaults(withId(q, "q"), { next: null })) }
          : {}),
      };
    case "condition":
      return {
        ...defaults(node, { match: "all", next: null, elseNext: null }),
        rules: mapList(node.rules, (rule) => withId(rule, "r")),
      };
    case "action":
      return { ...node, actions: mapList(node.actions, (action) => withId(action, "a")) };
    case "randomizer":
      return {
        ...node,
        branches: mapList(node.branches, (branch) => defaults(withId(branch, "br"), { weight: 1, next: null })),
      };
    default:
      return node;
  }
}

function fillTrigger(raw: Json): Json {
  const trigger = withId(raw, "t");
  if (trigger.type === "dm_keyword") return defaults(trigger, { match: "whole_word" });
  if (trigger.type !== "comment") return trigger;
  const hasReplies = Array.isArray(trigger.publicReplyMessages) && trigger.publicReplyMessages.length > 0;
  return defaults(trigger, {
    ...createCommentTrigger(String(trigger.id)),
    publicReplyEnabled: hasReplies,
  });
}

/** Fields in `input` that the parsed value does not have, as readable paths. */
function unknownFields(input: unknown, parsed: unknown, path: string): string[] {
  if (Array.isArray(input) && Array.isArray(parsed)) {
    return input.flatMap((item, i) => unknownFields(item, parsed[i], `${path}[${i}]`));
  }
  if (!isRecord(input) || !isRecord(parsed)) return [];
  return Object.entries(input).flatMap(([key, value]) => {
    if (value === undefined) return [];
    const at = path ? `${path}.${key}` : key;
    return key in parsed ? unknownFields(value, parsed[key], at) : [at];
  });
}

function rejectUnknown(fields: string[]): { ok: false; errors: string[] } {
  return {
    ok: false,
    errors: fields
      .slice(0, MAX_UNKNOWN_FIELDS)
      .map((field) => `${field}: this field does not exist in the flow format. Remove it or use the field get_flow_guide names.`),
  };
}

/** Positions of steps and trigger card that the client did not send, from the stored graph. */
function keepLayout(graph: FlowGraph, stored: FlowGraph | null): FlowGraph {
  if (!stored) return graph;
  const positions = new Map(stored.nodes.map((node) => [node.id, node.position] as const));
  return {
    ...graph,
    triggerPosition: graph.triggerPosition ?? stored.triggerPosition,
    nodes: graph.nodes.map((node) => {
      const position = node.position ?? positions.get(node.id);
      return position ? { ...node, position } : node;
    }),
  };
}

export function normalizeGraph(input: unknown, stored: FlowGraph | null = null): ParseResult<FlowGraph> {
  if (!isRecord(input) || !Array.isArray(input.nodes)) {
    return { ok: false, errors: ['graph: send an object { "startNodeId": "...", "nodes": [ ... ] }.'] };
  }
  const nodes = mapList(input.nodes, fillNode) as unknown[];
  const first = isRecord(nodes[0]) ? nodes[0].id : null;
  const filled = { ...input, nodes, startNodeId: input.startNodeId ?? first ?? null };
  const shape = parseFlowGraphShape(filled);
  if (!shape.ok) return shape;
  const unknown = unknownFields(filled, shape.value, "graph");
  if (unknown.length > 0) return rejectUnknown(unknown);
  const restored = restoreWebhookHeaders(shape.value, stored);
  return restored.ok ? { ok: true, value: autoLayout(keepLayout(restored.value, stored)) } : restored;
}

/**
 * `ownRowIds`: comment triggers the flow already has. A trigger sent back
 * with one of these ids keeps its row, and with it its send history.
 */
export function normalizeTriggers(
  input: unknown,
  ownRowIds: readonly string[] = []
): ParseResult<SplitTriggers & { all: EditorTrigger[] }> {
  if (!Array.isArray(input)) return { ok: false, errors: ["triggers: send a list of triggers."] };
  const own = new Set(ownRowIds);
  const filled = (mapList(input, fillTrigger) as unknown[]).map((trigger) =>
    isRecord(trigger) && trigger.type === "comment" && own.has(String(trigger.id))
      ? { ...trigger, automationId: trigger.id }
      : trigger
  );
  const parsed = parseEditorTriggersShape(filled);
  if (!parsed.ok) return parsed;

  const all: EditorTrigger[] = [...parsed.value.commentTriggers, ...parsed.value.flowTriggers];
  const byId = new Map(all.map((trigger) => [trigger.id, trigger] as const));
  const unknown = filled.flatMap((trigger, i) =>
    unknownFields(trigger, byId.get(String((trigger as Json).id)), `triggers[${i}]`)
  );
  if (unknown.length > 0) return rejectUnknown(unknown);

  const errors = parsed.value.commentTriggers.flatMap((trigger, i) => {
    const scopes = [Boolean(trigger.postId), trigger.matchAnyPost, trigger.pendingNextReel].filter(Boolean).length;
    return scopes > 1
      ? [`Comment trigger ${i + 1}: set only one of postId, matchAnyPost and pendingNextReel.`]
      : [];
  });
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: { ...parsed.value, all } };
}
