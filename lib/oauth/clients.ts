/**
 * Which app is asking. Two kinds of client_id:
 * - a metadata document URL (CIMD), fetched from a trusted host only;
 * - an id we issued on registration (DCR). It carries the registered data
 *   and our signature, so an open registration endpoint stores nothing.
 */

import { createHmac, timingSafeEqual } from "crypto";
import { z } from "zod";
import { requestGuarded } from "@/lib/ai-setter/providers/guarded-request";
import { requireEnv } from "@/lib/env";
import { assertPublicHttpsUrl } from "@/lib/flows/safe-http";
import { isAllowedRedirect, isLoopbackUrl, isTrustedClientHost } from "./config";

export interface OAuthClient {
  clientId: string;
  name: string;
  redirectUris: string[];
}

const REGISTERED_PREFIX = "dcr_";
const CLIENT_ID_MAX = 4_000;
const NAME_MAX = 80;
const REDIRECTS_MAX = 5;
const DOCUMENT_MAX_BYTES = 64 * 1024;
const DOCUMENT_TIMEOUT_MS = 5_000;
const DOCUMENT_CACHE_MS = 5 * 60_000;
const DOCUMENT_CACHE_MAX = 50;

const redirectUrisSchema = z
  .array(z.string().max(500).refine(isAllowedRedirect, "This redirect address is not allowed on this server"))
  .min(1)
  .max(REDIRECTS_MAX);

/** One printable line: the name is shown on the consent page. */
const nameSchema = z
  .string()
  .transform((name) => name.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "").trim().slice(0, NAME_MAX))
  .transform((name) => name || "Unnamed app");

export const registrationSchema = z.object({
  redirect_uris: redirectUrisSchema,
  client_name: nameSchema.default("Unnamed app"),
});

const documentSchema = z.object({
  client_id: z.string(),
  client_name: nameSchema.default("Unnamed app"),
  redirect_uris: redirectUrisSchema,
});

const registeredSchema = z.object({ n: z.string(), r: z.array(z.string()) });

function sign(payload: string): string {
  return createHmac("sha256", requireEnv("NEXTAUTH_SECRET")).update(`mcp-client:${payload}`).digest("base64url");
}

export function registerClient(input: z.output<typeof registrationSchema>): OAuthClient {
  const payload = Buffer.from(JSON.stringify({ n: input.client_name, r: input.redirect_uris })).toString("base64url");
  return {
    clientId: `${REGISTERED_PREFIX}${payload}.${sign(payload)}`,
    name: input.client_name,
    redirectUris: input.redirect_uris,
  };
}

function readRegistered(clientId: string): OAuthClient | null {
  const [payload, signature, ...rest] = clientId.slice(REGISTERED_PREFIX.length).split(".");
  if (!payload || !signature || rest.length > 0) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const data = registeredSchema.parse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
    // Checked again: the operator may have removed a host since.
    return data.r.every(isAllowedRedirect) ? { clientId, name: data.n, redirectUris: data.r } : null;
  } catch {
    return null;
  }
}

const documents = new Map<string, { client: OAuthClient; expiresAt: number }>();

async function fetchDocument(clientId: string): Promise<OAuthClient | null> {
  let url: URL;
  try {
    url = assertPublicHttpsUrl(clientId);
  } catch {
    return null;
  }
  if (!isTrustedClientHost(url.host) || url.pathname === "/" || url.hash || url.search) return null;

  const cached = documents.get(clientId);
  if (cached && cached.expiresAt > Date.now()) return cached.client;
  try {
    const response = await requestGuarded(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0 (compatible; OpenSetter/1.0)" },
      timeoutMs: DOCUMENT_TIMEOUT_MS,
      allowPrivate: false,
      maxBytes: DOCUMENT_MAX_BYTES,
    });
    if (response.status !== 200) return null;
    const parsed = documentSchema.safeParse(JSON.parse(response.body));
    if (!parsed.success || parsed.data.client_id !== clientId) return null;
    const client = { clientId, name: parsed.data.client_name, redirectUris: parsed.data.redirect_uris };
    if (documents.size >= DOCUMENT_CACHE_MAX) documents.clear();
    documents.set(clientId, { client, expiresAt: Date.now() + DOCUMENT_CACHE_MS });
    return client;
  } catch (error) {
    console.warn("[oauth] client document failed:", error instanceof Error ? error.message : error);
    return null;
  }
}

export async function resolveClient(clientId: string): Promise<OAuthClient | null> {
  if (!clientId || clientId.length > CLIENT_ID_MAX) return null;
  return clientId.startsWith(REGISTERED_PREFIX) ? readRegistered(clientId) : fetchDocument(clientId);
}

/** Exact match; a local app may use any port (RFC 8252). */
export function redirectMatches(client: OAuthClient, requested: string): boolean {
  if (!isAllowedRedirect(requested)) return false;
  if (client.redirectUris.includes(requested)) return true;
  const target = new URL(requested);
  if (!isLoopbackUrl(target)) return false;
  return client.redirectUris.some((registered) => {
    const url = new URL(registered);
    return (
      isLoopbackUrl(url) &&
      url.hostname === target.hostname &&
      url.pathname === target.pathname &&
      url.search === target.search
    );
  });
}
