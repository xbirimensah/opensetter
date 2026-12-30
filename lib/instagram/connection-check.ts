/**
 * Asks Meta about one connected account and stores the answer, so the
 * settings page can show it without calling Meta on every load.
 */

import { prisma } from "@/lib/db/client";
import { probeSchema, type ConnectionFacts, type ConnectionProbe } from "@/lib/instagram/connection-report";
import { subscribeLinkedPage } from "@/lib/instagram/page-subscription";
import {
  getAccountIdentity,
  getConversations,
  getSubscribedWebhookFields,
  isUnifiedLoginToken,
  subscribeInstagramAccountToWebhooks,
  TokenExpiredError,
} from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";
import { inspectToken } from "@/lib/meta/unified-login";

const NEEDED_FIELDS = ["comments", "messages"];
/** Texts from Meta's "Eligibility and troubleshooting" page; the codes alone are shared by many errors. */
const NOT_PROFESSIONAL = /not business or creator/i;
const MESSAGE_ACCESS_OFF = /disabled access to instagram direct/i;

export const CONNECTION_SELECT = {
  id: true,
  workspaceId: true,
  instagramId: true,
  username: true,
  accessToken: true,
  tokenExpiresAt: true,
  tokenRefreshFailedAt: true,
  webhookSubscribed: true,
  grantedScopes: true,
  disconnectedAt: true,
  lastCommentEventAt: true,
  lastMessageEventAt: true,
  connectionCheck: true,
  connectionCheckedAt: true,
} as const;

export interface ConnectionRow extends Omit<ConnectionFacts, "probe"> {
  id: string;
  workspaceId: string;
  instagramId: string;
  accessToken: string;
  webhookSubscribed: boolean;
  connectionCheck: unknown;
  connectionCheckedAt: Date | null;
}

export function toFacts(row: ConnectionRow): ConnectionFacts {
  const probe = probeSchema.safeParse(row.connectionCheck);
  return {
    username: row.username,
    disconnectedAt: row.disconnectedAt,
    tokenExpiresAt: row.tokenExpiresAt,
    tokenRefreshFailedAt: row.tokenRefreshFailedAt,
    grantedScopes: row.grantedScopes,
    lastCommentEventAt: row.lastCommentEventAt,
    lastMessageEventAt: row.lastMessageEventAt,
    probe: probe.success ? probe.data : null,
  };
}

/** What the text of a failed Meta call says about the account. */
export function classifyAccessError(error: unknown): ConnectionProbe["access"] {
  if (error instanceof TokenExpiredError) return "expired";
  return error instanceof Error && NOT_PROFESSIONAL.test(error.message) ? "not_professional" : "unknown";
}

async function probeAccess(token: string, instagramId: string): Promise<ConnectionProbe["access"]> {
  try {
    await getAccountIdentity(token, instagramId);
    return "ok";
  } catch (error) {
    return classifyAccessError(error);
  }
}

async function probeMessageAccess(token: string, instagramId: string): Promise<ConnectionProbe["messageAccess"]> {
  try {
    await getConversations(token, instagramId);
    return "ok";
  } catch (error) {
    return error instanceof Error && MESSAGE_ACCESS_OFF.test(error.message) ? "off" : "unknown";
  }
}

async function probeSubscription(token: string, row: ConnectionRow): Promise<ConnectionProbe["subscription"]> {
  const fields = await getSubscribedWebhookFields(row.instagramId, token);
  if (fields === null) return row.webhookSubscribed ? "on" : "unknown";
  return NEEDED_FIELDS.every((field) => fields.includes(field)) ? "on" : "off";
}

/** Permissions of a Facebook-type token; Instagram Login reports them only at login. */
async function readScopes(token: string, stored: string[]): Promise<string[]> {
  if (!isUnifiedLoginToken(token)) return stored;
  try {
    const { scopes } = await inspectToken(token);
    return scopes.length > 0 ? scopes : stored;
  } catch {
    return stored;
  }
}

/** Checks the account at Meta. With `repair`, the subscriptions are set again first. */
export async function runConnectionCheck(row: ConnectionRow, options: { repair?: boolean } = {}): Promise<ConnectionRow> {
  if (row.disconnectedAt || !row.accessToken) return row;
  const token = decryptToken(row.accessToken);
  const grantedScopes = await readScopes(token, row.grantedScopes);
  const previousPage = toFacts(row).probe?.page ?? "not_used";

  let page: { status: ConnectionProbe["page"]; pageId: string | null } | null = null;
  let subscribed = false;
  if (options.repair) {
    subscribed = await subscribeInstagramAccountToWebhooks(row.instagramId, token)
      .then((result) => Boolean(result.success))
      .catch((error) => {
        console.warn("[Instagram check] Subscription failed:", error instanceof Error ? error.message : error);
        return false;
      });
    if (isUnifiedLoginToken(token)) page = await subscribeLinkedPage(token, row.instagramId, grantedScopes);
  }

  const known = { ...row, webhookSubscribed: row.webhookSubscribed || subscribed };
  const [access, messageAccess, subscription] = await Promise.all([
    probeAccess(token, row.instagramId),
    probeMessageAccess(token, row.instagramId),
    probeSubscription(token, known),
  ]);
  const probe: ConnectionProbe = { access, messageAccess, subscription, page: page?.status ?? previousPage };

  const { count } = await prisma.instagramAccount.updateMany({
    // Not after a reconnect or disconnect that happened meanwhile.
    where: { id: row.id, accessToken: row.accessToken },
    data: {
      connectionCheck: probe,
      connectionCheckedAt: new Date(),
      grantedScopes,
      ...(subscription === "unknown" ? {} : { webhookSubscribed: subscription === "on" }),
      ...(page?.pageId ? { facebookPageId: page.pageId } : {}),
    },
  });
  if (count === 0) return row;
  return prisma.instagramAccount.findUniqueOrThrow({ where: { id: row.id }, select: CONNECTION_SELECT });
}
