/**
 * Shared pieces of the Settings > Integrations API: manager-only access,
 * input schemas and the shapes sent to the browser (never a secret or
 * key hash).
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { assertPublicHttpsUrl } from "@/lib/flows/safe-http";
import { canManageWorkspace, getCurrentWorkspaceContext, type WorkspaceContext } from "@/lib/workspace-access";
import { WEBHOOK_EVENTS } from "./catalog";

export const MAX_ENDPOINTS = 10;
export const MAX_API_KEYS = 10;

/** Integrations move contact data out of the app: owners and admins only. */
export async function requireIntegrationManager(): Promise<
  { ok: true; context: WorkspaceContext } | { ok: false; response: NextResponse }
> {
  const context = await getCurrentWorkspaceContext();
  if (!context) {
    return { ok: false, response: NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 }) };
  }
  if (!canManageWorkspace(context.role)) return { ok: false, response: notManager() };
  return { ok: true, context };
}

export function notManager(): NextResponse {
  return NextResponse.json(
    { success: false, error: "Only workspace owners and admins can manage integrations." },
    { status: 403 }
  );
}

const urlSchema = z
  .string()
  .trim()
  .max(500)
  .refine((value) => {
    try {
      assertPublicHttpsUrl(value);
      return true;
    } catch {
      return false;
    }
  }, "Use a public https URL");

const eventsSchema = z
  .array(z.enum(WEBHOOK_EVENTS))
  .min(1, "Pick at least one event")
  .transform((events) => [...new Set(events)]);

export const createEndpointSchema = z.strictObject({ url: urlSchema, events: eventsSchema });

export const updateEndpointSchema = z
  .strictObject({ url: urlSchema.optional(), events: eventsSchema.optional(), isActive: z.boolean().optional() })
  .refine((value) => Object.values(value).some((v) => v !== undefined), "Nothing to update");

export const createApiKeySchema = z.strictObject({
  name: z.string().trim().min(1, "Name the key").max(60),
  /** Lets the key activate, pause and start flows through /mcp. Off unless asked for. */
  mcpLiveActions: z.boolean().default(false),
});

export interface EndpointView {
  id: string;
  url: string;
  events: string[];
  isActive: boolean;
  lastDeliveryAt: string | null;
  lastStatus: number | null;
  lastError: string | null;
  createdAt: string;
  /** Whoever set the address no longer manages the workspace. */
  setByFormerManager: boolean;
}

type EndpointRow = {
  id: string;
  url: string;
  events: string[];
  isActive: boolean;
  lastDeliveryAt: Date | null;
  lastStatus: number | null;
  lastError: string | null;
  createdAt: Date;
  urlSetById: string | null;
};

export async function toEndpointViews(workspaceId: string, rows: EndpointRow[]): Promise<EndpointView[]> {
  const members = await prisma.workspaceMember.findMany({ where: { workspaceId }, select: { userId: true, role: true } });
  const managerIds = new Set(members.filter((member) => canManageWorkspace(member.role)).map((member) => member.userId));
  return rows.map((row) => toEndpointView(row, row.urlSetById !== null && !managerIds.has(row.urlSetById)));
}

function toEndpointView(row: EndpointRow, setByFormerManager: boolean): EndpointView {
  return {
    id: row.id,
    url: row.url,
    events: row.events,
    isActive: row.isActive,
    lastDeliveryAt: row.lastDeliveryAt?.toISOString() ?? null,
    lastStatus: row.lastStatus,
    lastError: row.lastError,
    createdAt: row.createdAt.toISOString(),
    setByFormerManager,
  };
}

export const ENDPOINT_VIEW_SELECT = {
  id: true,
  url: true,
  events: true,
  isActive: true,
  lastDeliveryAt: true,
  lastStatus: true,
  lastError: true,
  createdAt: true,
  urlSetById: true,
} as const;

export interface ApiKeyView {
  id: string;
  name: string;
  prefix: string;
  mcpLiveActions: boolean;
  lastUsedAt: string | null;
  createdAt: string;
}

export const API_KEY_VIEW_SELECT = { id: true, name: true, prefix: true, mcpLiveActions: true, lastUsedAt: true, createdAt: true } as const;

export function toApiKeyView(row: {
  id: string;
  name: string;
  prefix: string;
  mcpLiveActions: boolean;
  lastUsedAt: Date | null;
  createdAt: Date;
}): ApiKeyView {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    mcpLiveActions: row.mcpLiveActions,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function badRequest(error: z.ZodError | string) {
  const message = typeof error === "string" ? error : error.issues[0]?.message ?? "Invalid request body";
  return NextResponse.json({ success: false, error: message }, { status: 400 });
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}
