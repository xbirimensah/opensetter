/**
 * Connections and their tokens. Only hashes are stored. Every use checks
 * that the connection is not revoked and that the person who approved it
 * still manages the workspace; otherwise the connection ends.
 */

import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/db/client";
import type { Prisma } from "@/app/generated/prisma/client";
import { canManageWorkspace } from "@/lib/workspace-access";
import {
  ACCESS_TOKEN_TTL_MS,
  BASE_SCOPES,
  CODE_TTL_MS,
  MCP_SCOPES,
  REFRESH_REUSE_GRACE_MS,
  REFRESH_TOKEN_TTL_MS,
  type McpScope,
} from "./config";

type TokenKind = "CODE" | "ACCESS" | "REFRESH";
const PREFIX: Record<TokenKind, string> = { CODE: "osc_", ACCESS: "osa_", REFRESH: "osr_" };
export const ACCESS_TOKEN_PREFIX = PREFIX.ACCESS;

/** A code nobody exchanged leaves an unused connection; dropped after this. */
const ABANDONED_AFTER_MS = 24 * 60 * 60 * 1000;
const LAST_USED_RESOLUTION_MS = 60_000;

/** An OAuth error for the token endpoint (RFC 6749, 5.2). */
export class OAuthRequestError extends Error {
  constructor(
    readonly code: "invalid_request" | "invalid_grant" | "invalid_client" | "unsupported_grant_type" | "invalid_target",
    message: string
  ) {
    super(message);
    this.name = "OAuthRequestError";
  }
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function newToken(kind: TokenKind): { token: string; tokenHash: string } {
  const token = `${PREFIX[kind]}${randomBytes(32).toString("base64url")}`;
  return { token, tokenHash: hashToken(token) };
}

function knownScopes(scopes: readonly string[]): McpScope[] {
  return MCP_SCOPES.filter((scope) => scopes.includes(scope));
}

const CONNECTION_SELECT = {
  id: true,
  workspaceId: true,
  userId: true,
  clientId: true,
  scopes: true,
  lastUsedAt: true,
  revokedAt: true,
  createdAt: true,
  user: { select: { passwordUpdatedAt: true } },
} satisfies Prisma.McpConnectionSelect;

type ConnectionRow = Prisma.McpConnectionGetPayload<{ select: typeof CONNECTION_SELECT }>;

async function endConnection(connectionId: string): Promise<void> {
  await prisma.$transaction([
    prisma.mcpConnection.updateMany({ where: { id: connectionId, revokedAt: null }, data: { revokedAt: new Date() } }),
    prisma.mcpToken.deleteMany({ where: { connectionId } }),
  ]);
}

/**
 * Still valid? Ends the connection when the person lost their role in the
 * workspace, or changed their password after connecting (which also ends
 * their browser sessions).
 */
async function isAlive(connection: ConnectionRow): Promise<boolean> {
  if (connection.revokedAt) return false;
  const member = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: connection.workspaceId, userId: connection.userId } },
    select: { role: true },
  });
  const passwordChanged =
    connection.user.passwordUpdatedAt !== null && connection.user.passwordUpdatedAt > connection.createdAt;
  if (member && canManageWorkspace(member.role) && !passwordChanged) return true;
  await endConnection(connection.id);
  return false;
}

/** Stores the approval and returns the one-time code. The caller has checked the person's role. */
export async function createAuthorization(params: {
  workspaceId: string;
  userId: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge: string;
  allowLive: boolean;
}): Promise<{ code: string; connectionId: string }> {
  const { token, tokenHash } = newToken("CODE");
  const now = Date.now();
  await prisma.mcpConnection.deleteMany({
    where: { workspaceId: params.workspaceId, activatedAt: null, createdAt: { lt: new Date(now - ABANDONED_AFTER_MS) } },
  });
  const connection = await prisma.mcpConnection.create({
    data: {
      workspaceId: params.workspaceId,
      userId: params.userId,
      clientId: params.clientId,
      clientName: params.clientName,
      redirectHost: new URL(params.redirectUri).hostname,
      scopes: params.allowLive ? [...BASE_SCOPES, "live"] : [...BASE_SCOPES],
      tokens: {
        create: {
          kind: "CODE",
          tokenHash,
          redirectUri: params.redirectUri,
          codeChallenge: params.codeChallenge,
          expiresAt: new Date(now + CODE_TTL_MS),
        },
      },
    },
    select: { id: true },
  });
  return { code: token, connectionId: connection.id };
}

export interface TokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}

async function issueTokens(tx: Prisma.TransactionClient, connection: ConnectionRow): Promise<TokenResponse> {
  const access = newToken("ACCESS");
  const refresh = newToken("REFRESH");
  const now = Date.now();
  await tx.mcpToken.createMany({
    data: [
      { connectionId: connection.id, kind: "ACCESS", tokenHash: access.tokenHash, expiresAt: new Date(now + ACCESS_TOKEN_TTL_MS) },
      { connectionId: connection.id, kind: "REFRESH", tokenHash: refresh.tokenHash, expiresAt: new Date(now + REFRESH_TOKEN_TTL_MS) },
    ],
  });
  // Used refresh tokens stay until they expire, so a late replay is noticed.
  await tx.mcpToken.deleteMany({
    where: { connectionId: connection.id, expiresAt: { lt: new Date(now) }, kind: { not: "CODE" } },
  });
  return {
    access_token: access.token,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_MS / 1000,
    refresh_token: refresh.token,
    scope: knownScopes(connection.scopes).join(" "),
  };
}

function verifierMatches(verifier: string, challenge: string | null): boolean {
  if (!challenge || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const computed = Buffer.from(createHash("sha256").update(verifier).digest("base64url"));
  const expected = Buffer.from(challenge);
  return computed.length === expected.length && timingSafeEqual(computed, expected);
}

const INVALID_CODE = "The code is invalid, expired or already used";
const INVALID_REFRESH = "The refresh token is invalid, expired or revoked. Connect again.";

export async function exchangeCode(params: {
  code: string;
  clientId: string;
  redirectUri: string | null;
  codeVerifier: string;
}): Promise<TokenResponse & { connectionId: string }> {
  const row = await prisma.mcpToken.findUnique({
    where: { tokenHash: hashToken(params.code) },
    include: { connection: { select: CONNECTION_SELECT } },
  });
  const matches =
    row?.kind === "CODE" &&
    row.connection.clientId === params.clientId &&
    (params.redirectUri === null || row.redirectUri === params.redirectUri) &&
    verifierMatches(params.codeVerifier, row.codeChallenge);
  if (!row || !matches) throw new OAuthRequestError("invalid_grant", INVALID_CODE);
  if (row.usedAt) {
    // Someone replays a code that already gave out tokens: end all of them.
    await endConnection(row.connectionId);
    throw new OAuthRequestError("invalid_grant", INVALID_CODE);
  }
  if (row.expiresAt <= new Date() || !(await isAlive(row.connection))) {
    throw new OAuthRequestError("invalid_grant", INVALID_CODE);
  }
  const tokens = await prisma.$transaction(async (tx) => {
    const claimed = await tx.mcpToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
    if (claimed.count !== 1) throw new OAuthRequestError("invalid_grant", INVALID_CODE);
    // A revoke that got in between wins.
    const active = await tx.mcpConnection.updateMany({
      where: { id: row.connectionId, revokedAt: null },
      data: { activatedAt: new Date() },
    });
    if (active.count !== 1) throw new OAuthRequestError("invalid_grant", INVALID_CODE);
    return issueTokens(tx, row.connection);
  });
  return { ...tokens, connectionId: row.connectionId };
}

/** New tokens for a refresh token, which then no longer works. */
export async function refreshTokens(params: { refreshToken: string; clientId: string }): Promise<TokenResponse> {
  const row = await prisma.mcpToken.findUnique({
    where: { tokenHash: hashToken(params.refreshToken) },
    include: { connection: { select: CONNECTION_SELECT } },
  });
  if (!row || row.kind !== "REFRESH" || row.connection.clientId !== params.clientId || row.expiresAt <= new Date()) {
    throw new OAuthRequestError("invalid_grant", INVALID_REFRESH);
  }
  if (row.usedAt && Date.now() - row.usedAt.getTime() > REFRESH_REUSE_GRACE_MS) {
    // An old token turning up again means a copy exists: end the connection.
    await endConnection(row.connectionId);
    throw new OAuthRequestError("invalid_grant", INVALID_REFRESH);
  }
  if (!(await isAlive(row.connection))) throw new OAuthRequestError("invalid_grant", INVALID_REFRESH);

  return prisma.$transaction(async (tx) => {
    // Locks the connection row, so a revoke cannot slip in between.
    const active = await tx.mcpConnection.updateMany({
      where: { id: row.connectionId, revokedAt: null },
      data: { lastUsedAt: new Date() },
    });
    if (active.count !== 1) throw new OAuthRequestError("invalid_grant", INVALID_REFRESH);
    await tx.mcpToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
    return issueTokens(tx, row.connection);
  });
}

export interface VerifiedAccess {
  connectionId: string;
  workspaceId: string;
  userId: string;
  clientId: string;
  scopes: McpScope[];
  expiresAt: Date;
}

export async function verifyAccessToken(token: string): Promise<VerifiedAccess | null> {
  if (!token.startsWith(PREFIX.ACCESS) || token.length > 100) return null;
  const row = await prisma.mcpToken.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { connection: { select: CONNECTION_SELECT } },
  });
  const now = new Date();
  if (!row || row.kind !== "ACCESS" || row.expiresAt <= now || !(await isAlive(row.connection))) return null;
  const { connection } = row;
  if (!connection.lastUsedAt || now.getTime() - connection.lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS) {
    await prisma.mcpConnection.update({ where: { id: connection.id }, data: { lastUsedAt: now } }).catch(() => undefined);
  }
  return {
    connectionId: connection.id,
    workspaceId: connection.workspaceId,
    userId: connection.userId,
    clientId: connection.clientId,
    scopes: knownScopes(connection.scopes),
    expiresAt: row.expiresAt,
  };
}

/** RFC 7009: revoking any token of a connection ends the connection. Unknown tokens are fine. */
export async function revokeByToken(token: string, clientId: string | null): Promise<void> {
  const row = await prisma.mcpToken.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { connectionId: true, connection: { select: { clientId: true } } },
  });
  if (row && (clientId === null || row.connection.clientId === clientId)) await endConnection(row.connectionId);
}

/** For someone who may no longer manage the workspace: nothing comes back if they are promoted again. */
export async function endConnectionsOf(workspaceId: string, userId: string): Promise<void> {
  const rows = await prisma.mcpConnection.findMany({ where: { workspaceId, userId, revokedAt: null }, select: { id: true } });
  await Promise.all(rows.map((row) => endConnection(row.id)));
}

/** Revoke from Settings; false when this workspace has no such active connection. */
export async function revokeConnection(workspaceId: string, connectionId: string): Promise<boolean> {
  const row = await prisma.mcpConnection.findFirst({
    where: { id: connectionId, workspaceId, revokedAt: null },
    select: { id: true },
  });
  if (!row) return false;
  await endConnection(row.id);
  return true;
}
