/**
 * The Facebook Page linked to an Instagram account, if there is one.
 *
 * Meta's Unified Login guide only asks for a subscription on the Instagram
 * account. In practice some accounts got no live events until their Page was
 * subscribed as well, others did without it. So this is an extra: it runs
 * when the login included the Page permissions, and a failure never stops
 * the connection. Whether notifications work is decided by real events
 * (lib/instagram/connection-report.ts), not by this subscription.
 */

import { z } from "zod";
import { missingPermissions } from "@/lib/instagram/login-config";
import { facebookGraphBase, handleResponse, metaFetch } from "@/lib/meta/client";

const PAGE_WEBHOOK_FIELDS = "messages,messaging_postbacks";
const SUBSCRIBE_PERMISSIONS = ["pages_show_list", "pages_manage_metadata"];
const MAX_LIST_PAGES = 5;

const pagesSchema = z.object({
  data: z.array(
    z.object({
      id: z.string().regex(/^\d+$/),
      access_token: z.string().optional(),
      instagram_business_account: z.object({ id: z.string() }).optional(),
    })
  ),
  paging: z.object({ next: z.string().optional() }).optional(),
});

export type PageSubscription =
  | { status: "not_used"; pageId: null }
  | { status: "no_page"; pageId: null }
  | { status: "subscribed" | "failed"; pageId: string | null };

async function findLinkedPage(token: string, instagramId: string) {
  const first = new URL(`${facebookGraphBase()}/me/accounts`);
  first.searchParams.set("fields", "id,access_token,instagram_business_account");
  first.searchParams.set("limit", "100");
  let next: string | null = first.toString();
  for (let page = 0; next && page < MAX_LIST_PAGES; page += 1) {
    const response = await metaFetch(next, { headers: { Authorization: `Bearer ${token}` } });
    const body = pagesSchema.parse(await handleResponse(response));
    const match = body.data.find((item) => item.instagram_business_account?.id === instagramId);
    if (match) return match;
    next = body.paging?.next ?? null;
  }
  return null;
}

export async function subscribeLinkedPage(
  token: string,
  instagramId: string,
  grantedScopes: readonly string[]
): Promise<PageSubscription> {
  if (missingPermissions(grantedScopes, SUBSCRIBE_PERMISSIONS).length > 0) {
    return { status: "not_used", pageId: null };
  }
  let pageId: string | null = null;
  try {
    const page = await findLinkedPage(token, instagramId);
    if (!page) return { status: "no_page", pageId: null };
    pageId = page.id;
    // The Page token is only needed for this one call and is not stored.
    if (!page.access_token) return { status: "failed", pageId };
    const response = await metaFetch(`${facebookGraphBase()}/${page.id}/subscribed_apps`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${page.access_token}` },
      body: JSON.stringify({ subscribed_fields: PAGE_WEBHOOK_FIELDS }),
    });
    const result = await handleResponse<{ success?: boolean }>(response);
    return { status: result.success ? "subscribed" : "failed", pageId };
  } catch (error) {
    console.warn("[Instagram connect] Page subscription failed:", error instanceof Error ? error.message : error);
    return { status: "failed", pageId };
  }
}
