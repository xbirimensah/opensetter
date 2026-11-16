import { NextResponse } from "next/server";
import { getCurrentWorkspaceContext } from "@/lib/workspace-access";
import { countUnreadConversations } from "@/lib/inbox/read-state";
import type { InboxUnreadCountResponse } from "@/lib/inbox/types";

const NO_STORE = { "Cache-Control": "no-store" };

/** Unread threads in the active account, for the Inbox badge in the nav. */
export async function GET() {
  const context = await getCurrentWorkspaceContext();
  if (!context) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }
  try {
    const data: InboxUnreadCountResponse = { count: await countUnreadConversations(context.workspaceId) };
    return NextResponse.json({ success: true, data }, { headers: NO_STORE });
  } catch (err) {
    console.error("[Inbox] Unread count error:", err);
    return NextResponse.json(
      { success: false, error: "Failed to count unread conversations" },
      { status: 500, headers: NO_STORE }
    );
  }
}
