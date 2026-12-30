/**
 * Tags and custom fields that live flows depend on. Changing one on a
 * contact changes what that person receives, so it counts as a live action.
 */

import { prisma } from "@/lib/db/client";
import { OPEN_RUN_STATUSES } from "@/lib/flows/server-validation";

const FIELD_VARIABLE = /\{\{\s*field\.([\w.-]+)\s*\}\}/g;

type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => typeof value === "object" && value !== null;

/** Tag names (lower case) and field names a stored graph reads. */
export function readByGraph(graph: unknown): { tags: Set<string>; fields: Set<string> } {
  const tags = new Set<string>();
  const fields = new Set<string>();
  const visit = (value: unknown): void => {
    if (typeof value === "string") {
      for (const match of value.matchAll(FIELD_VARIABLE)) fields.add(match[1]);
    } else if (Array.isArray(value)) {
      value.forEach(visit);
    } else if (isRecord(value)) {
      if (value.subject === "tag" && typeof value.value === "string") tags.add(value.value.trim().toLowerCase());
      if (value.subject === "field" && typeof value.key === "string") fields.add(value.key);
      Object.values(value).forEach(visit);
    }
  };
  visit(graph);
  return { tags, fields };
}

/** The given tags and fields that a live flow, or one with people inside, reads. */
export async function usedByLiveFlows(
  workspaceId: string,
  change: { tags: readonly string[]; fields: readonly string[] }
): Promise<string[]> {
  if (change.tags.length === 0 && change.fields.length === 0) return [];
  const flows = await prisma.flow.findMany({
    where: { workspaceId, OR: [{ status: "ACTIVE" }, { runs: { some: { status: { in: [...OPEN_RUN_STATUSES] } } } }] },
    select: { graph: true },
  });
  const read = flows.map((flow) => readByGraph(flow.graph));
  return [
    ...change.tags.filter((tag) => read.some(({ tags }) => tags.has(tag.trim().toLowerCase()))).map((tag) => `tag "${tag}"`),
    ...change.fields.filter((key) => read.some(({ fields }) => fields.has(key.trim()))).map((key) => `field "${key}"`),
  ];
}
