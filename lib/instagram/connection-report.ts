/**
 * Turns what we know about a connected account into plain words. Pure: no
 * database, no Meta calls, so it can run on every poll of the settings page.
 *
 * Rule: "working" needs a live comment AND a live DM since the last connect.
 * Meta's subscription list can say yes while nothing is delivered.
 */

import { z } from "zod";
import { INSIGHTS_PERMISSION, REQUIRED_PERMISSIONS, missingPermissions } from "@/lib/instagram/login-config";

export const probeSchema = z.object({
  access: z.enum(["ok", "expired", "not_professional", "unknown"]),
  messageAccess: z.enum(["ok", "off", "unknown"]),
  subscription: z.enum(["on", "off", "unknown"]),
  page: z.enum(["not_used", "no_page", "subscribed", "failed"]),
});
export type ConnectionProbe = z.infer<typeof probeSchema>;

export interface ConnectionFacts {
  username: string;
  disconnectedAt: Date | null;
  tokenExpiresAt: Date | null;
  tokenRefreshFailedAt: Date | null;
  grantedScopes: string[];
  lastCommentEventAt: Date | null;
  lastMessageEventAt: Date | null;
  probe: ConnectionProbe | null;
}

export type CheckStatus = "ok" | "problem" | "waiting" | "unknown";
export type CheckFix = "reconnect" | "repair" | "recheck" | null;

export interface ConnectionCheck {
  id: "access" | "professional" | "permissions" | "messageAccess" | "subscription" | "liveComment" | "liveMessage";
  status: CheckStatus;
  title: string;
  detail: string;
  fix: CheckFix;
  /** ISO time of the last live event, for the browser to format. */
  at?: string;
}

export type ConnectionState = "disconnected" | "problem" | "waiting" | "working";

export interface ConnectionReport {
  state: ConnectionState;
  headline: string;
  checks: ConnectionCheck[];
}

const PERMISSION_LABELS: Record<string, string> = {
  instagram_basic: "read the profile and posts",
  instagram_manage_comments: "see and answer comments",
  instagram_manage_messages: "read and send messages",
};
const DAY_MS = 24 * 60 * 60 * 1000;
/** The daily job renews 10 days ahead, so fewer days left means it is not working. */
const EXPIRY_WARNING_DAYS = 7;

export function describePermissions(names: readonly string[]): string {
  return names.map((name) => PERMISSION_LABELS[name] ?? name).join(", ");
}

function accessCheck(facts: ConnectionFacts, now: number): ConnectionCheck {
  const base = { id: "access" as const, title: "Access to Instagram" };
  const expiresAt = facts.tokenExpiresAt?.getTime() ?? null;
  if (facts.probe?.access === "expired" || (expiresAt !== null && expiresAt <= now)) {
    return { ...base, status: "problem", detail: "The access has ended. Sign in at Meta again, your flows and chats stay.", fix: "reconnect" };
  }
  const daysLeft = expiresAt === null ? null : Math.ceil((expiresAt - now) / DAY_MS);
  if (daysLeft !== null && (facts.tokenRefreshFailedAt || daysLeft <= EXPIRY_WARNING_DAYS)) {
    return {
      ...base,
      status: "problem",
      detail: `The access could not be renewed and ends in ${daysLeft} ${daysLeft === 1 ? "day" : "days"}. Reconnect before then, your flows and chats stay.`,
      fix: "reconnect",
    };
  }
  if (!facts.probe || facts.probe.access === "unknown") {
    return { ...base, status: "unknown", detail: "Not checked yet, or Meta did not answer.", fix: "recheck" };
  }
  return {
    ...base,
    status: "ok",
    detail: expiresAt === null ? "Active, with no end date." : "Active. It is renewed automatically.",
    fix: null,
  };
}

function professionalCheck(probe: ConnectionProbe | null): ConnectionCheck {
  const base = { id: "professional" as const, title: "Business or creator account" };
  if (probe?.access === "not_professional") {
    return {
      ...base,
      status: "problem",
      detail: "This is a personal account. In the Instagram app open Settings and activity, Account type and tools, Switch to professional account. Then reconnect.",
      fix: "reconnect",
    };
  }
  if (probe?.access !== "ok") return { ...base, status: "unknown", detail: "Could not be checked.", fix: "recheck" };
  return { ...base, status: "ok", detail: "The account type is right.", fix: null };
}

function permissionCheck(facts: ConnectionFacts): ConnectionCheck {
  const base = { id: "permissions" as const, title: "Permissions" };
  if (facts.grantedScopes.length === 0) {
    return { ...base, status: "unknown", detail: "Meta did not say which permissions were given.", fix: "recheck" };
  }
  const missing = missingPermissions(facts.grantedScopes, REQUIRED_PERMISSIONS);
  if (missing.length > 0) {
    return {
      ...base,
      status: "problem",
      detail: `OpenSetter is not allowed to: ${describePermissions(missing)}. Reconnect and leave every permission switched on.`,
      fix: "reconnect",
    };
  }
  if (missingPermissions(facts.grantedScopes, [INSIGHTS_PERMISSION]).length > 0) {
    return { ...base, status: "ok", detail: "Complete for comments and messages. Post statistics were not allowed, so views and reach stay empty.", fix: null };
  }
  return { ...base, status: "ok", detail: "Complete.", fix: null };
}

function messageAccessCheck(facts: ConnectionFacts): ConnectionCheck {
  const base = { id: "messageAccess" as const, title: "Message access in Instagram" };
  if (facts.probe?.messageAccess === "off") {
    return {
      ...base,
      status: "problem",
      detail: "Instagram blocks other apps from your messages. In the Instagram app open Settings and activity, Messages and story replies, Message controls, Connected tools, and switch on Allow access to messages. Then check again.",
      fix: "recheck",
    };
  }
  if (facts.probe?.messageAccess === "ok") return { ...base, status: "ok", detail: "Switched on.", fix: null };
  return { ...base, status: "unknown", detail: "Could not be checked.", fix: "recheck" };
}

function subscriptionCheck(facts: ConnectionFacts): ConnectionCheck {
  const base = { id: "subscription" as const, title: "Live notifications" };
  if (facts.lastCommentEventAt && facts.lastMessageEventAt) {
    return { ...base, status: "ok", detail: "Meta delivers comments and messages.", fix: null };
  }
  if (facts.probe?.subscription === "off") {
    return { ...base, status: "problem", detail: "Notifications from Meta are switched off for this account.", fix: "repair" };
  }
  if (facts.probe?.subscription === "on") {
    const page = facts.probe.page === "failed" ? " The linked Facebook Page could not be switched on, which only matters if nothing arrives." : "";
    return { ...base, status: "waiting", detail: `Switched on at Meta. The test below shows whether they really arrive.${page}`, fix: page ? "repair" : null };
  }
  return { ...base, status: "unknown", detail: "Meta did not say whether they are switched on.", fix: "repair" };
}

function liveCheck(id: "liveComment" | "liveMessage", at: Date | null): ConnectionCheck {
  const isComment = id === "liveComment";
  const title = isComment ? "Last live comment" : "Last live message";
  if (at) return { id, title, status: "ok", detail: "Received", fix: null, at: at.toISOString() };
  return {
    id,
    title,
    status: "waiting",
    detail: isComment
      ? "None yet. Comment on one of your posts now, from another Instagram account."
      : "None yet. Send your account a message now, from another Instagram account.",
    fix: null,
  };
}

function waitingHeadline(facts: ConnectionFacts): string {
  if (!facts.lastCommentEventAt && !facts.lastMessageEventAt) return "Connected, but not tested yet";
  return facts.lastCommentEventAt ? "Comments arrive, messages not tested yet" : "Messages arrive, comments not tested yet";
}

export function buildConnectionReport(facts: ConnectionFacts, now = Date.now()): ConnectionReport {
  if (facts.disconnectedAt) {
    return { state: "disconnected", headline: "Disconnected. Your flows and chats are still here.", checks: [] };
  }
  const checks = [
    accessCheck(facts, now),
    professionalCheck(facts.probe),
    permissionCheck(facts),
    messageAccessCheck(facts),
    subscriptionCheck(facts),
    liveCheck("liveComment", facts.lastCommentEventAt),
    liveCheck("liveMessage", facts.lastMessageEventAt),
  ];
  const problems = checks.filter((check) => check.status === "problem").length;
  if (problems > 0) {
    return { state: "problem", headline: problems === 1 ? "One thing needs your attention" : `${problems} things need your attention`, checks };
  }
  if (!facts.lastCommentEventAt || !facts.lastMessageEventAt) {
    return { state: "waiting", headline: waitingHeadline(facts), checks };
  }
  return { state: "working", headline: "Everything works", checks };
}
