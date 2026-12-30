/**
 * Between "signed in at Meta" and "picked an account". The token waits here,
 * encrypted, for ten minutes; the browser only gets the id of this row, and
 * only the person who signed in can use it, in the same workspace.
 */

import { z } from "zod";
import { prisma } from "@/lib/db/client";
import type { GrantedAccess } from "@/lib/instagram/connect-account";
import { decryptToken, encryptToken } from "@/lib/meta/oauth";
import type { GrantedInstagramAccount } from "@/lib/meta/unified-login";

const MAX_AGE_MS = 10 * 60 * 1000;
const accountsSchema = z.array(z.object({ id: z.string(), username: z.string() }));

export interface LoginOwner {
  workspaceId: string;
  userId: string;
}

export async function savePendingLogin(
  owner: LoginOwner,
  access: GrantedAccess,
  accounts: GrantedInstagramAccount[]
): Promise<string> {
  await prisma.pendingInstagramLogin.deleteMany({
    where: { OR: [{ expiresAt: { lte: new Date() } }, { workspaceId: owner.workspaceId, userId: owner.userId }] },
  });
  const row = await prisma.pendingInstagramLogin.create({
    data: {
      ...owner,
      accessToken: encryptToken(access.accessToken),
      tokenExpiresAt: access.expiresAt,
      metaAppId: access.metaAppId,
      grantedScopes: access.scopes,
      accounts: accounts.map(({ id, username }) => ({ id, username })),
      expiresAt: new Date(Date.now() + MAX_AGE_MS),
    },
    select: { id: true },
  });
  return row.id;
}

export async function listPendingAccounts(id: string, owner: LoginOwner): Promise<GrantedInstagramAccount[] | null> {
  const row = await prisma.pendingInstagramLogin.findFirst({
    where: { id, ...owner, expiresAt: { gt: new Date() } },
    select: { accounts: true },
  });
  return row ? accountsSchema.parse(row.accounts) : null;
}

/** The access for one of the listed accounts, or null when expired or not listed. */
export async function readPendingLogin(
  id: string,
  owner: LoginOwner,
  instagramId: string
): Promise<GrantedAccess | null> {
  const row = await prisma.pendingInstagramLogin.findFirst({
    where: { id, ...owner, expiresAt: { gt: new Date() } },
  });
  if (!row || !accountsSchema.parse(row.accounts).some((account) => account.id === instagramId)) return null;
  return {
    accessToken: decryptToken(row.accessToken),
    expiresAt: row.tokenExpiresAt,
    metaAppId: row.metaAppId,
    scopes: row.grantedScopes,
    method: "unified",
  };
}

export async function deletePendingLogin(id: string): Promise<void> {
  await prisma.pendingInstagramLogin.deleteMany({ where: { id } });
}

export async function deleteExpiredPendingLogins(): Promise<void> {
  await prisma.pendingInstagramLogin.deleteMany({ where: { expiresAt: { lte: new Date() } } });
}
