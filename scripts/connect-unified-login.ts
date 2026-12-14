/**
 * Connects (or re-tokens) an Instagram account with a Unified Login token, the
 * only kind newer Meta apps hand out: a system user token created in Meta
 * Business settings, with the Instagram account and the app assigned to it.
 * The token is read from stdin so it never shows up in the shell history.
 *
 *   npx tsx --env-file=.env scripts/connect-unified-login.ts <workspaceId> <instagramId> < token.txt
 */
import { readFileSync } from "node:fs";
import { prisma } from "@/lib/db/client";
import { canConnectInstagramAccount } from "@/lib/instagram-accounts";
import { debugToken, getAccountIdentity, isUnifiedLoginToken } from "@/lib/meta/client";
import { encryptToken } from "@/lib/meta/oauth";

async function main() {
  const [workspaceId, instagramId] = process.argv.slice(2);
  const token = readFileSync(0, "utf8").trim();
  if (!workspaceId || !/^\d+$/.test(instagramId ?? "")) throw new Error("Usage: <workspaceId> <instagramId> < token");
  if (!isUnifiedLoginToken(token)) throw new Error("Not a Unified Login token (they start with EAA)");

  const workspace = await prisma.workspace.findUniqueOrThrow({
    where: { id: workspaceId },
    select: { instagramAccounts: { select: { id: true } } },
  });
  const allowed = await canConnectInstagramAccount({ workspaceId, instagramId });
  if (!allowed.allowed) throw new Error(`Cannot connect: ${allowed.reason}`);

  const { username, name } = await getAccountIdentity(token, instagramId);
  const { data } = (await debugToken(token, token)) as { data: { expires_at?: number; scopes?: string[] } };
  const account = {
    username,
    name,
    accessToken: encryptToken(token),
    tokenExpiresAt: data.expires_at ? new Date(data.expires_at * 1000) : null,
  };
  await prisma.instagramAccount.upsert({
    where: { instagramId },
    create: { workspaceId, instagramId, ...account },
    update: account,
  });
  // Like the normal connect: a new account is named after its handle.
  if (workspace.instagramAccounts.length === 0) {
    await prisma.workspace.update({ where: { id: workspaceId }, data: { name: `@${username}` } });
  }
  console.log(`@${username} connected, token until ${account.tokenExpiresAt?.toISOString() ?? "never"}, scopes ${data.scopes?.join(", ")}`);
}

main()
  .catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
