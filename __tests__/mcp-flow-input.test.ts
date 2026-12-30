/** Flows an MCP client writes: defaults, refusals, the guide and its examples. */

import { describe, expect, it } from "vitest";
import { validateCommentTriggers } from "@/lib/flows/comment-triggers";
import {
  flowGraphShapeSchema,
  flowTriggersShapeSchema,
  lintFlow,
  RULE_OPS,
  validateFlowGraph,
  validateFlowTriggers,
} from "@/lib/flows/validate";
import { FLOW_EXAMPLES } from "@/lib/mcp/flow-examples";
import { flowGuideText } from "@/lib/mcp/flow-guide";
import { normalizeGraph, normalizeTriggers } from "@/lib/mcp/flow-input";
import type { FlowGraph } from "@/lib/flows/types";

function graphOf(input: unknown, stored: FlowGraph | null = null): FlowGraph {
  const result = normalizeGraph(input, stored);
  if (!result.ok) throw new Error(result.errors.join("\n"));
  return result.value;
}

function errorsOf(result: { ok: boolean; errors?: string[] }): string {
  return (result.errors ?? []).join("\n");
}

const opener = (buttons: unknown[], next?: string | null) => ({
  id: "opener",
  type: "message",
  name: "Opener",
  contents: [{ type: "text", text: "Hi", buttons }],
  ...(next !== undefined ? { next } : {}),
});
const second = { id: "second", type: "message", name: "Second", contents: [{ type: "text", text: "More" }] };

describe("normalizeGraph", () => {
  it("fills in ids, empty next and a layout, so the editor can open the flow", () => {
    const graph = graphOf({ nodes: [opener([{ type: "next", title: "Go" }])] });
    expect(graph.startNodeId).toBe("opener");
    expect(graph.triggerPosition).toBeDefined();
    const [node] = graph.nodes;
    expect(node.position).toBeDefined();
    if (node.type !== "message" || node.contents[0].type !== "text") throw new Error("wrong node");
    expect(node.contents[0].id).toMatch(/^c_/);
    expect(node.contents[0].buttons?.[0]).toMatchObject({ type: "next", title: "Go", next: null });
    expect(flowGraphShapeSchema.safeParse(graph).success).toBe(true);
  });

  it("does not change the input", () => {
    const input = { nodes: [opener([{ type: "next", title: "Go" }])] };
    const before = JSON.stringify(input);
    graphOf(input);
    expect(JSON.stringify(input)).toBe(before);
  });

  it("keeps the layout of steps that already exist", () => {
    const stored = graphOf({ nodes: [{ ...second, position: { x: 7, y: 9 } }] });
    const edited = graphOf({ nodes: [{ ...second, name: "Renamed" }] }, stored);
    expect(edited.nodes[0].position).toEqual({ x: 7, y: 9 });
  });

  it("names fields the format does not have instead of dropping them", () => {
    const result = normalizeGraph({ nodes: [{ ...second, buttons: [], contents: [{ type: "text", text: "a", link: "x" }] }] });
    expect(errorsOf(result as never)).toContain("graph.nodes[0].contents[0].link");
    expect(errorsOf(result as never)).toContain("graph.nodes[0].buttons");
  });

  it("names the step and the allowed types for an unknown type", () => {
    const result = normalizeGraph({ nodes: [{ id: "a", type: "message", name: "Hello", contents: [{ type: "picture" }] }] });
    expect(errorsOf(result as never)).toContain('"Hello", block 1, type: unknown type. Use one of: text, image');
  });

  it("refuses input that is not a graph", () => {
    expect(normalizeGraph("[]").ok).toBe(false);
    expect(normalizeGraph({ nodes: "x" }).ok).toBe(false);
  });
});

describe("normalizeTriggers", () => {
  it("fills in a comment trigger from the few fields that matter", () => {
    const result = normalizeTriggers([{ type: "comment", matchAnyPost: true, keywords: ["guide"], publicReplyMessages: ["Sent!"] }]);
    if (!result.ok) throw new Error(errorsOf(result));
    expect(result.value.commentTriggers[0]).toMatchObject({ publicReplyEnabled: true, wholeWordMatch: true, matchAnyWord: false });
    expect(validateCommentTriggers(result.value.commentTriggers)).toEqual([]);
  });

  it("keeps the row of a known comment trigger and no other", () => {
    const trigger = { type: "comment", matchAnyPost: true, keywords: ["a"] };
    const result = normalizeTriggers([{ ...trigger, id: "row1" }, { ...trigger, id: "foreign" }], ["row1"]);
    if (!result.ok) throw new Error(errorsOf(result));
    expect(result.value.commentTriggers.map((t) => t.automationId)).toEqual(["row1", undefined]);
  });

  it("refuses two post choices at once, unknown fields and unknown types", () => {
    expect(errorsOf(normalizeTriggers([{ type: "comment", postId: "1", matchAnyPost: true }]) as never)).toContain("only one of");
    expect(errorsOf(normalizeTriggers([{ type: "dm_keyword", keywords: ["a"], keyword: "b" }]) as never)).toContain("triggers[0].keyword");
    expect(errorsOf(normalizeTriggers([{ type: "dm" }]) as never)).toContain("Use one of: comment, dm_keyword");
  });
});

describe("the one-message rule after a comment", () => {
  const lint = (graph: unknown, commentTriggered = true) =>
    lintFlow(graphOf(graph), { commentTriggered }).map((issue) => issue.message).join("\n");
  const link = [{ type: "url", title: "Open", url: "https://example.com" }];

  it("warns when a second message follows without a tap, also after a delay", () => {
    expect(lint({ nodes: [opener(link, "second"), second] })).toContain('"Second": follows the first message');
    const delayed = { nodes: [opener(link, "wait"), { id: "wait", type: "delay", seconds: 60, next: "second" }, second] };
    expect(lint(delayed)).toContain("does not count as a tap");
  });

  it("is quiet when the second message sits behind a button, or without a comment trigger", () => {
    expect(lint({ nodes: [opener([{ type: "next", title: "Go", next: "second" }]), second] })).toBe("");
    expect(lint({ nodes: [opener(link, "second"), second] }, false)).toBe("");
  });
});

describe("guide", () => {
  const guide = flowGuideText();

  it.each(FLOW_EXAMPLES)("example $key is valid and has no warnings", (example) => {
    const graph = graphOf(example.graph);
    const triggers = normalizeTriggers(example.triggers);
    if (!triggers.ok) throw new Error(errorsOf(triggers));
    const { commentTriggers, flowTriggers } = triggers.value;
    expect(validateFlowGraph(graph)).toEqual([]);
    expect(validateFlowTriggers(flowTriggers)).toEqual([]);
    expect(validateCommentTriggers(commentTriggers)).toEqual([]);
    expect(lintFlow(graph, { commentTriggered: commentTriggers.length > 0 })).toEqual([]);
  });

  /** Every `type` literal and field name anywhere in the editor's schema. */
  function vocabulary(schema: { toJSONSchema: () => unknown }): Set<string> {
    const words = new Set<string>();
    const walk = (value: unknown) => {
      if (Array.isArray(value)) return value.forEach(walk);
      if (!value || typeof value !== "object") return;
      const record = value as Record<string, unknown>;
      if (typeof record.const === "string") words.add(record.const);
      if (record.properties && typeof record.properties === "object") Object.keys(record.properties).forEach((key) => words.add(key));
      Object.values(record).forEach(walk);
    };
    walk(schema.toJSONSchema());
    return words;
  }

  it("names every type and field of the editor's schema", () => {
    const words = [...vocabulary(flowGraphShapeSchema), ...vocabulary(flowTriggersShapeSchema)];
    expect(words.length).toBeGreaterThan(40);
    // Layout coordinates are filled in for the client.
    const missing = words.filter((word) => !["x", "y"].includes(word) && !new RegExp(`\\b${word}\\b`).test(guide));
    expect(missing).toEqual([]);
    for (const [subject, ops] of Object.entries(RULE_OPS)) expect(guide).toContain(`${subject}: ${ops.join(", ")}`);
  });

  it("uses no em dash and no middle dot", () => {
    expect(guide).not.toMatch(/[\u2014\u00b7]/);
  });
});
