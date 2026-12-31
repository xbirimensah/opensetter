/**
 * Where the workspace's own setup sends data: flow steps that call an outside
 * address and own AI provider addresses. Host names only, because the rest of
 * a URL often holds a token. Nothing here says who added an address.
 */

import type { FlowStatus } from "@/app/generated/prisma/client";
import { PROVIDER_CATALOG } from "@/lib/ai-setter/providers/catalog";
import { prisma } from "@/lib/db/client";
import type { FlowAction, FlowGraph } from "@/lib/flows/types";

export interface OutsideFlow {
  name: string;
  active: boolean;
  hosts: string[];
}

export interface OutsideAddresses {
  flows: OutsideFlow[];
  aiHosts: string[];
}

// The catalog has no default for Anthropic: its SDK knows the address.
const ANTHROPIC_HOST = "api.anthropic.com";

function hostOf(url: string | null | undefined): string | null {
  try {
    return new URL(url ?? "").hostname || null;
  } catch {
    return null;
  }
}

function uniqueHosts(urls: Array<string | null | undefined>): string[] {
  return [...new Set(urls.map(hostOf).filter((host) => host !== null))];
}

/** Stored graphs are not checked again when read, so an odd one must not break the page. */
function actionsOf(graph: unknown): FlowAction[] {
  const nodes = (graph as Partial<FlowGraph> | null)?.nodes;
  if (!Array.isArray(nodes)) return [];
  return nodes
    .flatMap((node) => (node?.type === "action" && Array.isArray(node.actions) ? node.actions : []))
    .filter(Boolean);
}

function toOutsideFlow(row: { name: string; status: FlowStatus; graph: unknown }): OutsideFlow {
  const urls = actionsOf(row.graph).flatMap((action) => (action.type === "webhook" ? [action.url] : []));
  return { name: row.name, active: row.status === "ACTIVE", hosts: uniqueHosts(urls) };
}

function ownAddress({ provider, baseUrl }: { provider: string; baseUrl: string | null }): string | null {
  const catalogUrl = Object.entries(PROVIDER_CATALOG).find(([id]) => id === provider)?.[1].defaultBaseUrl;
  const usualHost = provider === "anthropic" ? ANTHROPIC_HOST : hostOf(catalogUrl);
  return hostOf(baseUrl) === usualHost ? null : baseUrl;
}

/** Active flows first, then by name. */
export async function listOutsideAddresses(workspaceId: string): Promise<OutsideAddresses> {
  const [flows, credentials] = await Promise.all([
    prisma.flow.findMany({
      where: { workspaceId },
      orderBy: { name: "asc" },
      select: { name: true, status: true, graph: true },
    }),
    prisma.aiProviderCredential.findMany({
      where: { workspaceId, baseUrl: { not: null } },
      select: { provider: true, baseUrl: true },
    }),
  ]);
  const outside = flows.map(toOutsideFlow).filter((flow) => flow.hosts.length > 0);
  return {
    flows: [...outside.filter((flow) => flow.active), ...outside.filter((flow) => !flow.active)],
    aiHosts: uniqueHosts(credentials.map(ownAddress)),
  };
}
