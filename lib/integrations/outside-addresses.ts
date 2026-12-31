/**
 * Where the workspace's own setup sends data: flow steps that call an outside
 * address and own AI provider addresses. Host names only, because the rest of
 * a URL often holds a token. Nothing here says who added an address.
 */

import type { FlowStatus } from "@/app/generated/prisma/client";
import { PROVIDER_CATALOG } from "@/lib/ai-setter/providers/catalog";
import { prisma } from "@/lib/db/client";
import type { FlowGraph } from "@/lib/flows/types";

export interface OutsideFlow {
  name: string;
  active: boolean;
  hosts: string[];
}

export interface OutsideAddresses {
  flows: OutsideFlow[];
  aiHosts: string[];
}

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

function toOutsideFlow(row: { name: string; status: FlowStatus; graph: unknown }): OutsideFlow {
  const nodes = (row.graph as Partial<FlowGraph> | null)?.nodes ?? [];
  const urls = nodes.flatMap((node) =>
    node.type === "action" ? node.actions.flatMap((action) => (action.type === "webhook" ? [action.url] : [])) : []
  );
  return { name: row.name, active: row.status === "ACTIVE", hosts: uniqueHosts(urls) };
}

function ownAddress({ provider, baseUrl }: { provider: string; baseUrl: string | null }): string | null {
  const usual = Object.entries(PROVIDER_CATALOG).find(([id]) => id === provider)?.[1].defaultBaseUrl;
  return hostOf(baseUrl) === hostOf(usual) ? null : baseUrl;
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
