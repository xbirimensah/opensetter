/**
 * The instance operator: the person who runs this server. Only their
 * workspaces may use server-level resources that aren't tied to a
 * workspace: the local CLI login (claude/codex under the server's user),
 * the env API key fallback, and the knowledge base. Everyone else brings
 * their own provider key, so a teammate's or invitee's workspace can never
 * spend the operator's subscription or read their private notes.
 *
 * OPENSETTER_OPERATOR_EMAILS (comma-separated) names the operators. In
 * production it is required (lib/startup-checks.ts): "oldest account"
 * would silently move to someone else after a restore or a deleted user.
 * Outside production, the first account on the instance is the operator.
 *
 * One person can own many accounts (workspaces), e.g. one they set up for
 * someone else's Instagram. Only the operator's FIRST owned workspace gets
 * the server resources, so a workspace made for another person never reads
 * the operator's knowledge base or spends their CLI login.
 * OPENSETTER_OPERATOR_WORKSPACE_IDS (comma-separated) names the operator
 * workspaces explicitly instead, when more than one should have them.
 */

import { prisma } from "@/lib/db/client";

const CACHE_MS = 60_000;
const cache = new Map<string, { value: boolean; at: number }>();

function configuredOperatorEmails(): string[] | null {
  const raw = process.env.OPENSETTER_OPERATOR_EMAILS?.trim();
  if (!raw) return null;
  return raw
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
}

function configuredOperatorWorkspaceIds(): string[] | null {
  const raw = process.env.OPENSETTER_OPERATOR_WORKSPACE_IDS?.trim();
  if (!raw) return null;
  const ids = raw.split(",").map((id) => id.trim()).filter(Boolean);
  return ids.length > 0 ? ids : null;
}

async function ownerIsOperator(owner: { id: string; email: string | null }): Promise<boolean> {
  const emails = configuredOperatorEmails();
  if (emails) return Boolean(owner.email && emails.includes(owner.email.toLowerCase()));
  if (process.env.NODE_ENV === "production") return false;

  const firstUser = await prisma.user.findFirst({
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  return firstUser?.id === owner.id;
}

async function lookup(workspaceId: string): Promise<boolean> {
  const workspace = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { owner: { select: { id: true, email: true } } },
  });
  if (!workspace?.owner) return false;
  if (!(await ownerIsOperator(workspace.owner))) return false;

  const explicitIds = configuredOperatorWorkspaceIds();
  if (explicitIds) return explicitIds.includes(workspaceId);

  const firstOwned = await prisma.workspace.findFirst({
    where: { ownerId: workspace.owner.id },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  return firstOwned?.id === workspaceId;
}

export async function isOperatorWorkspace(workspaceId: string | null | undefined): Promise<boolean> {
  if (!workspaceId) return false;
  const hit = cache.get(workspaceId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await lookup(workspaceId);
  cache.set(workspaceId, { value, at: Date.now() });
  return value;
}

/**
 * Whether this person runs the instance (and so may add accounts). With
 * OPENSETTER_OPERATOR_EMAILS set, only those emails; without it, anyone
 * outside production (local first run) and nobody in production.
 */
export function isOperatorEmail(email: string | null | undefined): boolean {
  const emails = configuredOperatorEmails();
  if (!emails) return process.env.NODE_ENV !== "production";
  return Boolean(email && emails.includes(email.trim().toLowerCase()));
}
