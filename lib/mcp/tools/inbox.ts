/**
 * Contacts, conversations and numbers. Everything is read from our own
 * database (the mirror); nothing here asks Meta for chats.
 */

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { CONTACT_LIMITS, contactPatchSchema, firstIssueMessage } from "@/lib/inbox/contact";
import { updateContact } from "@/lib/inbox/contact-update";
import { CONTACT_ROW_SELECT, toContactRow } from "@/lib/inbox/contacts-list";
import { conversationWhere, FILTER_LIMITS } from "@/lib/inbox/filters";
import { loadInboxContact, MESSAGE_SELECT, toInboxMessage } from "@/lib/inbox/server";
import type { InboxMessage } from "@/lib/inbox/types";
import { calculateCtr, normalizeTopKeywords, summarizeDmStatuses } from "@/lib/tracking/analytics";
import { hasScope, type McpCaller } from "../caller";
import { usedByLiveFlows } from "../live-vocabulary";
import { defineTool, McpToolError, untrusted, UNTRUSTED_NOTE } from "../tool";
import { accountIdSchema, pickAccount } from "./accounts";

const MESSAGE_TEXT_MAX = 2_000;
const conversationIdSchema = z.string().min(1).max(64).describe("Id from list_contacts or list_conversations.");
const cursorSchema = z.string().max(64).optional().describe("nextCursor of the previous page.");

const filterSchema = {
  query: z.string().trim().max(FILTER_LIMITS.queryMax).optional().describe("Part of the username, email or phone."),
  tag: z.string().trim().max(FILTER_LIMITS.tagMax).optional(),
  hasEmail: z.boolean().optional(),
};

/** Attachments keep their kind and title; file URLs are signed or private and stay out. */
function messageView(message: InboxMessage) {
  return {
    from: message.fromMe ? "account" : "contact",
    sentBy: message.source,
    kind: message.kind,
    text: message.deletedAt ? "" : message.text.slice(0, MESSAGE_TEXT_MAX),
    ...(message.deletedAt ? { deleted: true } : {}),
    sentAt: message.sentAt,
  };
}

async function workspaceStats(workspaceId: string, instagramAccountId: string, days: number) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const scope = { workspaceId, instagramAccountId };
  const [contacts, newContacts, messages, statuses, clicks, keywords, flows, runs] = await Promise.all([
    prisma.dmConversation.count({ where: { instagramAccountId, instagramAccount: { workspaceId } } }),
    prisma.dmConversation.count({ where: { instagramAccountId, instagramAccount: { workspaceId }, createdAt: { gte: since } } }),
    prisma.dmMessage.groupBy({
      by: ["direction"],
      where: { conversation: { instagramAccountId, instagramAccount: { workspaceId } }, sentAt: { gte: since } },
      _count: { _all: true },
    }),
    prisma.dmLog.groupBy({ by: ["status"], where: { ...scope, createdAt: { gte: since } }, _count: { _all: true } }),
    prisma.linkClick.count({ where: { ...scope, createdAt: { gte: since } } }),
    prisma.dmLog.groupBy({
      by: ["matchedKeyword"],
      where: { ...scope, matchedKeyword: { not: null }, createdAt: { gte: since } },
      _count: { _all: true },
    }),
    prisma.flow.groupBy({ by: ["status"], where: scope, _count: { _all: true } }),
    prisma.flowRun.groupBy({
      by: ["status"],
      where: { flow: scope, startedAt: { gte: since } },
      _count: { _all: true },
    }),
  ]);
  const byKey = <T extends { _count: { _all: number } }>(rows: T[], key: keyof T) =>
    Object.fromEntries(rows.map((row) => [String(row[key]).toLowerCase(), row._count._all]));
  const commentDms = summarizeDmStatuses(statuses.map((row) => ({ status: row.status, _count: row._count._all })));
  const direction = byKey(messages, "direction");
  return {
    days,
    contacts: { total: contacts, new: newContacts },
    messages: { received: direction.in ?? 0, sent: direction.out ?? 0 },
    commentDms,
    linkClicks: clicks,
    clickRatePercent: calculateCtr(clicks, commentDms.sent),
    topKeywords: normalizeTopKeywords(
      keywords.map((row) => ({ matchedKeyword: row.matchedKeyword, _count: row._count._all }))
    ),
    flows: byKey(flows, "status"),
    flowRuns: byKey(runs, "status"),
  };
}

export function registerInboxTools(server: McpServer, caller: McpCaller): void {
  const { workspaceId } = caller;

  defineTool(server, caller, {
    name: "list_contacts",
    title: "List contacts",
    description: `People who wrote to the account, with email, phone, tags and custom fields. Newest activity first. ${UNTRUSTED_NOTE}`,
    scope: "read",
    input: z.object({
      instagramAccountId: accountIdSchema,
      ...filterSchema,
      limit: z.int().min(1).max(100).default(25),
      cursor: cursorSchema,
    }),
    run: async ({ instagramAccountId, query, tag, hasEmail, limit, cursor }) => {
      const account = await pickAccount(workspaceId, instagramAccountId);
      const rows = await prisma.dmConversation.findMany({
        where: conversationWhere(account.id, { q: query, tag, hasEmail }),
        select: CONTACT_ROW_SELECT,
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        take: limit + 1,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      const page = rows.slice(0, limit);
      return untrusted({
        contacts: page.map(toContactRow),
        nextCursor: rows.length > limit ? page[page.length - 1].id : null,
      });
    },
  });

  defineTool(server, caller, {
    name: "list_conversations",
    title: "List conversations",
    description: `Chats of the account with their last message, newest first. ${UNTRUSTED_NOTE}`,
    scope: "read",
    input: z.object({
      instagramAccountId: accountIdSchema,
      ...filterSchema,
      searchMessages: z.boolean().optional().describe("Also look for the query inside message texts."),
      limit: z.int().min(1).max(50).default(20),
    }),
    run: async ({ instagramAccountId, query, tag, hasEmail, searchMessages, limit }) => {
      const account = await pickAccount(workspaceId, instagramAccountId);
      const latest = await prisma.dmMessage.groupBy({
        by: ["conversationId"],
        where: { conversation: conversationWhere(account.id, { q: query, tag, hasEmail }, { searchMessages }) },
        _max: { sentAt: true },
        orderBy: { _max: { sentAt: "desc" } },
        take: limit,
      });
      const rows = await prisma.dmConversation.findMany({
        where: { id: { in: latest.map((row) => row.conversationId) }, instagramAccountId: account.id },
        select: {
          id: true,
          participantId: true,
          participantUsername: true,
          tags: true,
          messages: { orderBy: [{ sentAt: "desc" }, { id: "desc" }], take: 1, select: MESSAGE_SELECT },
        },
      });
      const byId = new Map(rows.map((row) => [row.id, row] as const));
      return untrusted({
        conversations: latest.flatMap(({ conversationId }) => {
          const row = byId.get(conversationId);
          if (!row) return [];
          const last = row.messages[0];
          return [
            {
              conversationId: row.id,
              contactId: row.participantId,
              username: row.participantUsername,
              tags: row.tags,
              lastMessage: last ? messageView(toInboxMessage(last)) : null,
            },
          ];
        }),
      });
    },
  });

  defineTool(server, caller, {
    name: "get_conversation",
    title: "Read a conversation",
    description: `The contact's profile and the newest messages of one chat, oldest first. ${UNTRUSTED_NOTE}`,
    scope: "read",
    input: z.object({
      conversationId: conversationIdSchema,
      limit: z.int().min(1).max(100).default(30),
      before: z.iso.datetime().optional().describe("Only messages sent before this time, to page back."),
    }),
    run: async ({ conversationId, limit, before }) => {
      const contact = await loadInboxContact(conversationId, workspaceId);
      if (!contact) throw new McpToolError("Conversation not found in this workspace.");
      const rows = await prisma.dmMessage.findMany({
        where: {
          conversationId: contact.conversationId,
          conversation: { instagramAccount: { workspaceId } },
          ...(before ? { sentAt: { lt: new Date(before) } } : {}),
        },
        orderBy: [{ sentAt: "desc" }, { id: "desc" }],
        take: limit,
        select: MESSAGE_SELECT,
      });
      return untrusted({ contact, messages: rows.reverse().map((row) => messageView(toInboxMessage(row))) });
    },
  });

  defineTool(server, caller, {
    name: "update_contact",
    title: "Tag or annotate a contact",
    description:
      "Adds or removes tags and sets or clears custom fields of one contact, for example a note. Sends nothing by itself. Tags and fields that a live flow reads can only be changed with the live permission. Webhooks the user has set up for contact changes still fire.",
    scope: "drafts",
    destructive: true,
    idempotent: true,
    input: z.object({
      conversationId: conversationIdSchema,
      addTags: z.array(z.string()).max(CONTACT_LIMITS.tagsPerRequest).optional(),
      removeTags: z.array(z.string()).max(CONTACT_LIMITS.tagsPerRequest).optional(),
      setFields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      unsetFields: z.array(z.string()).max(CONTACT_LIMITS.fieldsPerRequest).optional(),
    }),
    run: async ({ conversationId, ...input }) => {
      const patch = contactPatchSchema.safeParse(input);
      if (!patch.success) throw new McpToolError(firstIssueMessage(patch.error));
      if (!hasScope(caller, "live")) {
        const { addTags = [], removeTags = [], setFields = {}, unsetFields = [] } = patch.data;
        const used = await usedByLiveFlows(workspaceId, {
          tags: [...addTags, ...removeTags],
          fields: [...Object.keys(setFields), ...unsetFields],
        });
        if (used.length > 0) {
          throw new McpToolError(
            `Nothing changed: a live flow reads ${used.join(", ")}, so this would change what the person receives. This connection has no permission for live actions. The user can change it in the OpenSetter inbox.`
          );
        }
      }
      const result = await updateContact(conversationId, workspaceId, patch.data);
      if (!result.ok) throw new McpToolError(result.error);
      const contact = await loadInboxContact(conversationId, workspaceId);
      return untrusted({ changed: result.changed, contact });
    },
  });

  defineTool(server, caller, {
    name: "get_stats",
    title: "Read basic stats",
    description:
      "Contacts, messages, DMs sent from comments, link clicks, top keywords, flows and runs of one Instagram account for the last days.",
    scope: "read",
    input: z.object({ instagramAccountId: accountIdSchema, days: z.int().min(1).max(365).default(30) }),
    run: async ({ instagramAccountId, days }) => {
      const account = await pickAccount(workspaceId, instagramAccountId);
      return { account: { id: account.id, username: account.username }, ...(await workspaceStats(workspaceId, account.id, days)) };
    },
  });
}
