import { metadataResponse, protectedResourceMetadata } from "@/lib/oauth/metadata";

// The base URL comes from the environment at runtime, not at build time.
export const dynamic = "force-dynamic";

/** Served at the root and, as RFC 9728 asks, with the resource path (/mcp) appended. */
export async function GET(_request: Request, { params }: { params: Promise<{ path?: string[] }> }): Promise<Response> {
  const { path } = await params;
  if (path && path.join("/") !== "mcp") return new Response("Not found", { status: 404 });
  return metadataResponse(protectedResourceMetadata());
}
