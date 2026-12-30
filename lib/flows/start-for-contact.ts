/**
 * Start an active flow for one contact, by request of an integration (the
 * v1 API and the MCP server). Instagram only allows messages within 24
 * hours of the contact's last message; outside that window nothing is sent.
 */

import { prisma } from "@/lib/db/client";
import { FlowLockBusyError } from "@/lib/flows/lock";
import { startFlowForConversation } from "@/lib/flows/service";
import { findContactConversation, type ContactRef } from "@/lib/integrations/v1";

export type StartForContactResult =
  | { ok: true; data: { runId: string; status: string; messagesSent: number } }
  | { ok: false; status: number; error: string };

export async function startFlowForContact(params: {
  workspaceId: string;
  flowId: string;
  contact: ContactRef;
  /** Runs right before the start, e.g. a rate limit; a string refuses with 429. */
  beforeStart?: (account: { instagramId: string }) => Promise<string | null>;
}): Promise<StartForContactResult> {
  const flow = await prisma.flow.findFirst({
    where: { id: params.flowId, workspaceId: params.workspaceId },
    select: {
      id: true,
      status: true,
      instagramAccount: { select: { id: true, instagramId: true, workspaceId: true, accessToken: true } },
    },
  });
  if (!flow) return { ok: false, status: 404, error: "Flow not found" };
  if (flow.status !== "ACTIVE") return { ok: false, status: 409, error: "The flow is not active; publish it first" };

  const conversationId = await findContactConversation(flow.instagramAccount.id, params.contact);
  if (!conversationId) return { ok: false, status: 404, error: "Contact not found (they appear once they message the account)" };

  const refusal = await params.beforeStart?.(flow.instagramAccount);
  if (refusal) return { ok: false, status: 429, error: refusal };

  try {
    const state = await startFlowForConversation({
      account: flow.instagramAccount,
      conversationId,
      flowId: flow.id,
      context: { trigger: "api" },
    });
    if (!state) return { ok: false, status: 409, error: "The flow could not start" };
    if (state.status === "EXPIRED") {
      return { ok: false, status: 409, error: "Outside Instagram's 24h messaging window: the contact has to message you first" };
    }
    if (state.status === "FAILED") return { ok: false, status: 502, error: state.lastError ?? "The flow failed" };
    return { ok: true, data: { runId: state.id, status: state.status, messagesSent: state.sends } };
  } catch (error) {
    if (error instanceof FlowLockBusyError) return { ok: false, status: 409, error: "The contact is busy in another flow step; retry shortly" };
    console.error("[flows] start for contact failed:", error);
    return { ok: false, status: 500, error: "Could not start the flow" };
  }
}
