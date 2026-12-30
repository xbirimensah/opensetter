import { prisma } from "@/lib/db/client";
import { CONNECTION_SELECT, toFacts } from "@/lib/instagram/connection-check";
import { buildConnectionReport } from "@/lib/instagram/connection-report";

/** One sentence per account that does not work, for the banner on every page. */
export async function listConnectionAlerts(workspaceId: string): Promise<string[]> {
  const rows = await prisma.instagramAccount.findMany({
    where: { workspaceId },
    select: { ...CONNECTION_SELECT, loginMethod: true },
  });
  return rows.flatMap((row) => {
    const { state, checks } = buildConnectionReport(toFacts(row));
    if (state === "disconnected") return [`@${row.username} is disconnected. Comments and messages are not answered.`];
    if (state === "problem") {
      const problem = checks.find((check) => check.status === "problem");
      return [`@${row.username}: ${problem?.detail ?? "The Instagram connection needs your attention."}`];
    }
    // Accounts connected before live events were recorded are not nagged.
    const isUntested = row.loginMethod !== null && !row.lastCommentEventAt && !row.lastMessageEventAt;
    return isUntested
      ? [`@${row.username} is connected, but no live comment or message has arrived yet. Run the short test in Settings.`]
      : [];
  });
}
