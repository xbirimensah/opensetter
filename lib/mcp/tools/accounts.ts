/** The workspace's Instagram accounts, their recent posts, media and vocabulary. */

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { collectFieldNames, collectTags } from "@/components/flows/graph-utils";
import { prisma } from "@/lib/db/client";
import { FLOW_VARIABLES, parseFlowGraphShape } from "@/lib/flows/validate";
import { parseCustomFields } from "@/lib/inbox/contact";
import { importMediaFromUrl, serializeAsset } from "@/lib/media/assets";
import { getUserMedia } from "@/lib/meta/client";
import { decryptToken } from "@/lib/meta/oauth";
import { withinWindowLimit } from "@/lib/utils/window-limit";
import type { McpCaller } from "../caller";
import { defineTool, McpToolError, untrusted, UNTRUSTED_NOTE } from "../tool";

export const accountIdSchema = z
  .string()
  .max(64)
  .optional()
  .describe("Id from list_accounts. Only needed when the workspace has several Instagram accounts.");

const CAPTION_MAX = 300;
const MEDIA_LIST_MAX = 100;
const VOCABULARY_SCAN_MAX = 2_000;
const VOCABULARY_MAX = 200;
/** Each call is one light request to Meta, so it stays far below the app's limit. */
const POSTS_PER_MINUTE = 10;
const IMPORTS_PER_MINUTE = 10;
/** Counted in the database, so it holds even without Redis. */
const FILES_PER_DAY = 100;

/** Never selects the access token; the one tool that needs it reads it itself. */
const ACCOUNT_SELECT = {
  id: true,
  username: true,
  name: true,
  connectedAt: true,
  tokenExpiresAt: true,
  webhookSubscribed: true,
} as const;

/** The named account of this workspace, or its only one. */
export async function pickAccount(workspaceId: string, instagramAccountId?: string) {
  const accounts = await prisma.instagramAccount.findMany({
    where: { workspaceId, ...(instagramAccountId ? { id: instagramAccountId } : {}) },
    select: { id: true, username: true, instagramId: true },
    orderBy: { connectedAt: "desc" },
  });
  if (accounts.length === 1) return accounts[0];
  if (accounts.length === 0) {
    throw new McpToolError(
      instagramAccountId
        ? "Instagram account not found in this workspace. Use list_accounts."
        : "No Instagram account is connected. The user connects one in OpenSetter under Settings."
    );
  }
  throw new McpToolError("This workspace has several Instagram accounts. Ask the user which one and send instagramAccountId.", {
    accounts: accounts.map(({ id, username }) => ({ id, username })),
  });
}

/** Tags and custom fields seen on contacts and in flows, most used first. */
async function vocabulary(workspaceId: string) {
  const [contacts, flows] = await Promise.all([
    prisma.dmConversation.findMany({
      where: { instagramAccount: { workspaceId }, OR: [{ NOT: { tags: { isEmpty: true } } }, { NOT: { customFields: { equals: {} } } }] },
      select: { tags: true, customFields: true },
      orderBy: { updatedAt: "desc" },
      take: VOCABULARY_SCAN_MAX,
    }),
    prisma.flow.findMany({ where: { workspaceId }, select: { graph: true } }),
  ]);
  const tags = new Map<string, number>();
  const fields = new Map<string, number>();
  const count = (map: Map<string, number>, key: string, by: number) => map.set(key, (map.get(key) ?? 0) + by);
  for (const contact of contacts) {
    for (const tag of contact.tags) count(tags, tag, 1);
    for (const key of Object.keys(parseCustomFields(contact.customFields))) count(fields, key, 1);
  }
  for (const flow of flows) {
    const graph = parseFlowGraphShape(flow.graph);
    if (!graph.ok) continue;
    for (const tag of collectTags(graph.value)) count(tags, tag, 0);
    for (const key of collectFieldNames(graph.value)) count(fields, key, 0);
  }
  const view = (map: Map<string, number>) =>
    [...map].sort((a, b) => b[1] - a[1]).slice(0, VOCABULARY_MAX).map(([name, contactCount]) => ({ name, contacts: contactCount }));
  return { tags: view(tags), customFields: view(fields) };
}

export function registerAccountTools(server: McpServer, caller: McpCaller): void {
  const { workspaceId } = caller;

  defineTool(server, caller, {
    name: "list_accounts",
    title: "List Instagram accounts",
    description: "The workspace and its connected Instagram accounts. Never returns access tokens.",
    scope: "read",
    input: z.object({}),
    run: async () => {
      const [workspace, accounts] = await Promise.all([
        prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { name: true } }),
        prisma.instagramAccount.findMany({
          where: { workspaceId },
          select: ACCOUNT_SELECT,
          orderBy: { connectedAt: "desc" },
        }),
      ]);
      return { workspace: workspace.name, permissions: [...caller.scopes], accounts };
    },
  });

  defineTool(server, caller, {
    name: "list_recent_posts",
    title: "List recent posts",
    description:
      "The newest posts and reels of an Instagram account, newest first. Use id as postId and permalink as postUrl in a comment trigger.",
    scope: "read",
    openWorld: true,
    input: z.object({
      instagramAccountId: accountIdSchema,
      limit: z.int().min(1).max(25).default(10),
    }),
    run: async ({ instagramAccountId, limit }) => {
      const picked = await pickAccount(workspaceId, instagramAccountId);
      if (!(await withinWindowLimit(`mcp-posts:${workspaceId}`, POSTS_PER_MINUTE, 60))) {
        throw new McpToolError("Too many post requests. Wait a minute.");
      }
      const { accessToken } = await prisma.instagramAccount.findFirstOrThrow({
        where: { id: picked.id, workspaceId },
        select: { accessToken: true },
      });
      if (!accessToken) {
        throw new McpToolError("This Instagram account is disconnected. The user reconnects it in OpenSetter under Settings.");
      }
      try {
        const posts = await getUserMedia(decryptToken(accessToken), limit, picked.instagramId);
        return {
          account: { id: picked.id, username: picked.username },
          posts: posts.map((post) => ({
            id: post.id,
            type: post.media_product_type === "REELS" ? "reel" : post.media_type.toLowerCase(),
            caption: post.caption?.slice(0, CAPTION_MAX) ?? null,
            permalink: post.permalink ?? null,
            postedAt: post.timestamp,
            comments: post.comments_count ?? null,
          })),
        };
      } catch (error) {
        console.error("[mcp] list_recent_posts failed:", error);
        throw new McpToolError(
          "Instagram did not return the posts. Try again later, or ask the user to pick the post in the editor."
        );
      }
    },
  });

  defineTool(server, caller, {
    name: "list_media",
    title: "List uploaded files",
    description: "Images, videos, audio files and PDFs uploaded to this workspace, newest first. Use id as mediaId in a flow.",
    scope: "read",
    input: z.object({ kind: z.enum(["IMAGE", "VIDEO", "AUDIO", "FILE"]).optional() }),
    run: async ({ kind }) => {
      const assets = await prisma.mediaAsset.findMany({
        where: { workspaceId, ...(kind ? { kind } : {}) },
        orderBy: { createdAt: "desc" },
        take: MEDIA_LIST_MAX,
      });
      return {
        files: assets.map((asset) => {
          const { id, filename, size, createdAt, url } = serializeAsset(asset);
          return { id, kind: asset.kind, filename, size, createdAt, url };
        }),
      };
    },
  });

  defineTool(server, caller, {
    name: "add_media_from_url",
    title: "Add a file by link",
    description:
      "Downloads a file from a public https link into the workspace's uploads and returns its mediaId. PNG or JPEG up to 8 MB; video, audio and PDF up to 25 MB. Only use links the user gave you.",
    scope: "drafts",
    openWorld: true,
    input: z.object({
      url: z.url({ protocol: /^https$/ }).max(2000),
      filename: z.string().trim().min(1).max(120).optional().describe("Name people see, for example guide.pdf."),
    }),
    run: async ({ url, filename }) => {
      if (!(await withinWindowLimit(`mcp-import:${workspaceId}`, IMPORTS_PER_MINUTE, 60))) {
        throw new McpToolError("Too many downloads. Wait a minute.");
      }
      const today = await prisma.mediaAsset.count({
        where: { workspaceId, createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
      });
      if (today >= FILES_PER_DAY) throw new McpToolError("Too many new files today. The user can still upload in the editor.");
      const asset = serializeAsset(await importMediaFromUrl(workspaceId, url, filename));
      return { mediaId: asset.id, kind: asset.kind, filename: asset.filename, size: asset.size, url: asset.url };
    },
  });

  defineTool(server, caller, {
    name: "list_tags_and_fields",
    title: "List tags and custom fields",
    description: `Tags and custom field names already in use on contacts and in flows. Reuse them instead of inventing similar ones. ${UNTRUSTED_NOTE}`,
    scope: "read",
    input: z.object({}),
    run: async () => untrusted({ ...(await vocabulary(workspaceId)), variables: FLOW_VARIABLES }),
  });
}
