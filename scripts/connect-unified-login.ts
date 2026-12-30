/**
 * Connects an Instagram account by hand with a system user token created in
 * Meta Business settings. Normally not needed: Settings, Connect Instagram does
 * all of this. The Instagram account and the app must be assigned to the user.
 * The token is read from stdin so it never shows up in the shell history.
 *
 *   npx tsx --env-file=.env scripts/connect-unified-login.ts <workspaceId> <instagramId> < token.txt
 */
import { readFileSync } from "node:fs";
import { prisma } from "@/lib/db/client";
import { connectInstagramAccount } from "@/lib/instagram/connect-account";
import { isUnifiedLoginToken } from "@/lib/meta/client";
import { inspectToken } from "@/lib/meta/unified-login";

async function main() {
  const [workspaceId, instagramId] = process.argv.slice(2);
  const token = readFileSync(0, "utf8").trim();
  if (!workspaceId || !/^\d+$/.test(instagramId ?? "")) throw new Error("Usage: <workspaceId> <instagramId> < token");
  if (!isUnifiedLoginToken(token)) throw new Error("Not a Unified Login token (they start with EAA)");

  const { scopes, expiresAt, appId } = await inspectToken(token);
  const result = await connectInstagramAccount({
    workspaceId,
    actorUserId: null,
    instagramId,
    access: { accessToken: token, expiresAt, metaAppId: appId, scopes, method: "unified" },
  });
  if (!result.ok) throw new Error(`Cannot connect: ${result.reason}`);
  console.log(`@${result.username} connected, token until ${expiresAt?.toISOString() ?? "never"}, scopes ${scopes.join(", ")}`);
  console.log("Now open Settings and run the live test: the connection is only proven once a comment and a DM arrive.");
}

main()
  .catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
