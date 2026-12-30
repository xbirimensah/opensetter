/**
 * The MCP endpoint (Streamable HTTP, stateless). Each request is
 * authenticated on its own and gets a server bound to that one workspace.
 */

import { createMcpHandler } from "@modelcontextprotocol/server";
import { authenticateMcp } from "@/lib/mcp/authenticate";
import type { McpCaller } from "@/lib/mcp/caller";
import { buildMcpServer } from "@/lib/mcp/server";
import { issuerUrl } from "@/lib/oauth/config";
import { readLimitedText } from "@/lib/oauth/http";

export const dynamic = "force-dynamic";

/** Same cap as a flow save. */
const MAX_BODY_BYTES = 1024 * 1024;

/** MCP clients are servers or local apps; a browser page from elsewhere has no business here. */
function isForeignOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) return false;
  try {
    return new URL(origin).origin !== new URL(issuerUrl()).origin;
  } catch {
    return true;
  }
}

/** Batches would count as one request against the rate limit; the protocol dropped them in 2025. */
async function withoutBatch(request: Request): Promise<Request | Response> {
  if (request.method !== "POST") return request;
  const body = await readLimitedText(request, MAX_BODY_BYTES);
  if (body === null) return Response.json({ error: "Request body too large" }, { status: 413 });
  if (body.trimStart().startsWith("[")) {
    return Response.json({ error: "Send one JSON-RPC message per request, not a batch" }, { status: 400 });
  }
  return new Request(request.url, { method: "POST", headers: request.headers, body, signal: request.signal });
}

function serve(request: Request, caller: McpCaller): Promise<Response> {
  // A handler per request, so no caller can ever end up in another's server.
  const handler = createMcpHandler(() => buildMcpServer(caller), {
    maxRequestBodySize: MAX_BODY_BYTES,
    maxSubscriptions: 1,
    onerror: (error) => console.error("[mcp] request failed:", error.message),
  });
  return handler.fetch(request);
}

async function handle(request: Request): Promise<Response> {
  if (isForeignOrigin(request)) return Response.json({ error: "Cross-site requests are not allowed" }, { status: 403 });
  const auth = await authenticateMcp(request);
  if (!auth.ok) return auth.response;
  const single = await withoutBatch(request);
  return single instanceof Response ? single : serve(single, auth.caller);
}

export { handle as DELETE, handle as GET, handle as POST };
