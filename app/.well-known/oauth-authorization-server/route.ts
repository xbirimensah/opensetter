import { authorizationServerMetadata, metadataResponse } from "@/lib/oauth/metadata";

// The base URL comes from the environment at runtime, not at build time.
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return metadataResponse(authorizationServerMetadata());
}
