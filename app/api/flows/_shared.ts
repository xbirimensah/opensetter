/**
 * HTTP helpers shared by the /api/flows routes (not a route itself).
 * The flow logic lives in lib/flows/manage.ts, shared with the MCP tools.
 */

import { NextResponse } from "next/server";
import { FlowServiceError } from "@/lib/flows/manage";
import {
  canManageWorkspace,
  getCurrentWorkspaceContext,
  type WorkspaceContext,
} from "@/lib/workspace-access";

/** Flow graphs are small; anything bigger than this is not an editor save. */
export const MAX_FLOW_BODY_BYTES = 1024 * 1024;

export function jsonError(status: number, error: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ success: false, error, ...extra }, { status });
}

/** Workspace context, optionally requiring owner/admin. */
export async function requireWorkspace(
  options: { manage?: boolean; action?: string } = {}
): Promise<WorkspaceContext | NextResponse> {
  const context = await getCurrentWorkspaceContext();
  if (!context) return jsonError(401, "Unauthorized");
  if (options.manage && !canManageWorkspace(context.role)) {
    return jsonError(403, `Only owners and admins can ${options.action ?? "change flows"}`);
  }
  return context;
}

/** Parse a JSON body with a size cap; the failure carries a ready 400/413 response. */
export async function readJsonBody(request: Request): Promise<{ ok: true; body: unknown } | { ok: false; response: NextResponse }> {
  const raw = await request.text();
  if (raw.length > MAX_FLOW_BODY_BYTES) {
    return { ok: false, response: jsonError(413, "This flow is too large to save") };
  }
  try {
    return { ok: true, body: raw ? JSON.parse(raw) : {} };
  } catch {
    return { ok: false, response: jsonError(400, "Invalid JSON body") };
  }
}

/** A flow service error as its HTTP response; anything else is rethrown. */
export function flowErrorResponse(error: unknown): NextResponse {
  if (error instanceof FlowServiceError) return jsonError(error.status, error.message, error.extra);
  throw error;
}
