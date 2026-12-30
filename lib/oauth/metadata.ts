/** The two discovery documents (RFC 9728 and RFC 8414) and how they are served. */

import { BASE_SCOPES, issuerUrl, MCP_SCOPES, mcpUrl, OFFLINE_SCOPE } from "./config";

export function protectedResourceMetadata() {
  return {
    resource: mcpUrl(),
    authorization_servers: [issuerUrl()],
    // `live` is not asked for up front: people add it on the consent page.
    scopes_supported: [...BASE_SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: "OpenSetter",
  };
}

export function authorizationServerMetadata() {
  const issuer = issuerUrl();
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/api/oauth/token`,
    registration_endpoint: `${issuer}/api/oauth/register`,
    revocation_endpoint: `${issuer}/api/oauth/revoke`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [...MCP_SCOPES, OFFLINE_SCOPE],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
}

/** Public, secret-free documents: readable from any origin. */
export function metadataResponse(document: object): Response {
  return Response.json(document, {
    headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" },
  });
}
