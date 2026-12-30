/**
 * Fixed facts of the MCP server and its sign-in: URLs, permissions,
 * lifetimes and which apps may connect.
 */

import { getBaseUrl } from "@/lib/env";

/**
 * read: look at flows, contacts, messages, stats.
 * drafts: create and edit flows that are not live, add media, tag contacts.
 * live: anything that reaches real people. Off unless a person turns it on.
 */
export const MCP_SCOPES = ["read", "drafts", "live"] as const;
export type McpScope = (typeof MCP_SCOPES)[number];
/** What every connection gets; `live` is only ever added by a person's choice. */
export const BASE_SCOPES: readonly McpScope[] = ["read", "drafts"];
export const OFFLINE_SCOPE = "offline_access";

export const CODE_TTL_MS = 60_000;
export const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;
export const REFRESH_TOKEN_TTL_MS = 60 * 24 * 60 * 60 * 1000;
/** A client that lost the answer to a refresh may repeat it this long. */
export const REFRESH_REUSE_GRACE_MS = 30_000;

export function issuerUrl(): string {
  return getBaseUrl().replace(/\/+$/, "");
}

/** The protected resource: exactly the URL people paste into their client. */
export function mcpUrl(): string {
  return `${issuerUrl()}/mcp`;
}

export function resourceMetadataUrl(): string {
  return `${issuerUrl()}/.well-known/oauth-protected-resource/mcp`;
}

/** Claude's own sign-in callback; no other address on these hosts gets a code. */
const CLAUDE_CALLBACKS = new Set([
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
]);
const CLAUDE_HOSTS = ["claude.ai", "claude.com"];

/** Hosts of other hosted MCP clients the operator trusts (MCP_OAUTH_CLIENT_HOSTS). */
function extraClientHosts(): string[] {
  return (process.env.MCP_OAUTH_CLIENT_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
}

/** Hosts whose client metadata documents are fetched. */
export function isTrustedClientHost(host: string): boolean {
  return [...CLAUDE_HOSTS, ...extraClientHosts()].includes(host.toLowerCase());
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Apps on the person's own computer (Claude Code) listen on a local port. */
export function isLoopbackUrl(url: URL): boolean {
  return url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
}

/**
 * Where a sign-in may return to: Claude's callback, a local app, or a host
 * the operator added. Everyone else would be a stranger asking for access.
 */
export function isAllowedRedirect(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.username || url.password || url.hash) return false;
  if (isLoopbackUrl(url)) return true;
  if (url.protocol !== "https:") return false;
  return CLAUDE_CALLBACKS.has(raw) || extraClientHosts().includes(url.host.toLowerCase());
}
