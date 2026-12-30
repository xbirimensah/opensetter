"use client";

/**
 * Settings > Connect to Claude: the MCP address, how to add it, and the
 * connected apps with a way to end each. Owners and admins only.
 */

import { useCallback, useEffect, useState } from "react";
import type { McpConnectionView } from "@/lib/oauth/connections";

interface ConnectionsData {
  url: string;
  connections: McpConnectionView[];
}

function formatWhen(iso: string | null): string {
  if (!iso) return "never";
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 select-all overflow-x-auto whitespace-nowrap rounded-lg bg-fill px-2.5 py-2 text-footnote text-foreground">
        {value}
      </code>
      <button
        type="button"
        aria-label={`Copy ${label}`}
        className="btn btn-secondary btn-sm shrink-0"
        onClick={() => {
          void navigator.clipboard?.writeText(value);
          setCopied(true);
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

export default function ClaudeSettings() {
  const [data, setData] = useState<ConnectionsData | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const payload = await (await fetch("/api/mcp-connections")).json();
      if (payload.success) setData(payload.data);
      else setError(payload.error ?? "Could not load the connections");
    } catch {
      setError("Could not load the connections");
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function revoke(id: string) {
    setBusy(id);
    setError(null);
    try {
      const payload = await (await fetch(`/api/mcp-connections/${id}`, { method: "DELETE" })).json();
      if (payload.success) {
        setData((current) =>
          current ? { ...current, connections: current.connections.filter((c) => c.id !== id) } : current
        );
      } else setError(payload.error ?? "Could not end the connection");
    } catch {
      setError("Network error, try again");
    } finally {
      setBusy(null);
    }
  }

  const url = data?.url ?? "";
  const connections = data?.connections ?? [];
  return (
    <section aria-labelledby="settings-claude" className="space-y-3">
      <div className="px-1">
        <h2 id="settings-claude" className="section-title">
          Connect to Claude
        </h2>
        <p className="mt-1 text-footnote text-muted">
          Tell Claude what should happen, and it builds the flow here as a draft.
        </p>
      </div>

      {error && (
        <p role="alert" className="px-1 text-sm text-error">
          {error}
        </p>
      )}

      <div className="panel overflow-hidden">
        <div className="space-y-4 px-4 py-3.5 sm:px-5">
          {url && <CopyRow label="the address" value={url} />}
          <div>
            <p className="text-footnote font-semibold text-foreground">Claude on the web or desktop</p>
            <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-footnote text-muted">
              <li>Open Customize, then Connectors, and choose Add custom connector.</li>
              <li>Paste the address above and add it.</li>
              <li>Sign in here, pick the account and allow it.</li>
            </ol>
          </div>
          <div className="space-y-1.5">
            <p className="text-footnote font-semibold text-foreground">Claude Code</p>
            {url && <CopyRow label="the command" value={`claude mcp add --transport http opensetter ${url}`} />}
            <p className="text-footnote text-muted">
              Then run /mcp in Claude Code to sign in. Or skip the sign-in with an API key from Integrations, sent as
              Authorization: Bearer.
            </p>
          </div>
        </div>

        <p className="border-t border-border px-4 pt-3.5 text-footnote font-semibold text-muted sm:px-5">
          Active connections
        </p>
        {connections.length === 0 && (
          <p className="px-4 pb-3.5 pt-1.5 text-footnote text-muted sm:px-5">Nothing connected yet.</p>
        )}
        {connections.map((connection, index) => (
          <div
            key={connection.id}
            className={`flex items-center justify-between gap-3 px-4 py-3 sm:px-5 ${index > 0 ? "border-t border-border" : ""}`}
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-foreground">
                {connection.clientName}, by {connection.connectedBy}
              </p>
              <p className="truncate text-caption text-muted">Last used {formatWhen(connection.lastUsedAt)}</p>
              <p className={`truncate text-caption ${connection.canGoLive ? "text-warning" : "text-muted"}`}>
                {connection.canGoLive ? "Live actions allowed" : "Drafts only"}
              </p>
            </div>
            <button
              type="button"
              className="btn btn-quiet btn-sm shrink-0 text-error"
              disabled={busy === connection.id}
              onClick={() => void revoke(connection.id)}
            >
              {busy === connection.id ? "Revoking…" : "Revoke"}
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
