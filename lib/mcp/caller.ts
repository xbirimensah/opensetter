/**
 * Who is calling the MCP server. Built only by lib/mcp/authenticate.ts from
 * a verified token or key; the workspace in it is the only one any tool of
 * this request can reach.
 */

import type { McpScope } from "@/lib/oauth/config";

export interface McpCaller {
  readonly workspaceId: string;
  readonly scopes: ReadonlySet<McpScope>;
  readonly via: "oauth" | "api_key";
  /** Connection or API key id, for the audit trail and rate limits. */
  readonly credentialId: string;
  /** The person who approved the connection; null for API keys. */
  readonly userId: string | null;
}

export function hasScope(caller: McpCaller, scope: McpScope): boolean {
  return caller.scopes.has(scope);
}
