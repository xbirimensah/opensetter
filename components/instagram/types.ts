import type { ConnectionReport } from "@/lib/instagram/connection-report";

export interface ConnectionAccount extends ConnectionReport {
  id: string;
  username: string;
  checkedAt: string | null;
}

export interface MetaSetup {
  login: string;
  redirectUri: string;
  webhookUrl: string;
  webhookFields: string[];
  permissions: string[];
  missingEnv: string[];
}

export interface ConnectionData {
  canManage: boolean;
  accounts: ConnectionAccount[];
  /** Only for the person who runs this server. */
  setup: MetaSetup | null;
}

/** Calls an own API route; a network error reads like any other error. */
export async function callApi<T>(url: string, body?: unknown): Promise<{ data: T | null; error: string | null }> {
  try {
    const response = await fetch(
      url,
      body === undefined
        ? { cache: "no-store" }
        : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
    );
    const payload = await response.json();
    if (payload.success) return { data: (payload.data ?? null) as T | null, error: null };
    return { data: null, error: payload.error ?? "Something went wrong. Please try again." };
  } catch {
    return { data: null, error: "OpenSetter did not answer. Check your internet connection and try again." };
  }
}
