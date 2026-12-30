import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateApiRequest } from "@/lib/integrations/api-keys";
import { firstIssueMessage } from "@/lib/inbox/contact";
import { startFlowForContact } from "@/lib/flows/start-for-contact";
import { apiError, contactRefSchema, hasContactRef } from "@/lib/integrations/v1";

const bodySchema = z.object({
  flowId: z.string().min(1).max(64),
  contact: contactRefSchema.omit({ instagramAccountId: true }),
});

/**
 * Start an active flow for a contact. Instagram only allows messages
 * within 24 hours of the contact's last message, so a contact outside
 * that window gets 409 and nothing is sent.
 */
export async function POST(request: NextRequest) {
  const auth = await authenticateApiRequest(request);
  if (!auth.ok) return auth.response;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError(400, "Send a JSON body");
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return apiError(400, firstIssueMessage(parsed.error));
  if (!hasContactRef(parsed.data.contact)) return apiError(400, "contact: pass contactId, username or email");

  const result = await startFlowForContact({
    workspaceId: auth.caller.workspaceId,
    flowId: parsed.data.flowId,
    contact: parsed.data.contact,
  });
  if (!result.ok) return apiError(result.status, result.error);
  return NextResponse.json({ success: true, data: result.data });
}
