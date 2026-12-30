"use client";

import { Suspense, useEffect, useState } from "react";
import type { AccountOption } from "@/components/account-select";
import AccountNameSettings from "@/components/account-name-settings";
import TeamSettings from "@/components/team-settings";
import { InstagramConnectNotice } from "@/components/instagram-connect-notice";
import PasswordSettings from "@/components/password-settings";
import ClaudeSettings from "@/components/claude-settings";
import IntegrationsSettings from "@/components/integrations-settings";

interface SettingsData {
  workspace: {
    name: string;
    dmsSentThisPeriod: number;
  };
  instagramAccount: {
    id: string;
    username: string;
    instagramId: string;
    tokenExpiresAt: string | null;
    webhookSubscribed: boolean;
  } | null;
  instagramAccounts: Array<
    AccountOption & {
      tokenExpiresAt: string | null;
      webhookSubscribed: boolean;
    }
  >;
}

interface ActiveAccount {
  name: string;
  role: "OWNER" | "ADMIN" | "MEMBER";
}

export default function SettingsPage() {
  const [data, setData] = useState<SettingsData | null>(null);
  const [activeAccount, setActiveAccount] = useState<ActiveAccount | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      fetch("/api/dashboard/stats").then((res) => res.json()),
      fetch("/api/workspaces").then((res) => res.json()),
    ])
      .then(([statsPayload, accountsPayload]) => {
        if (statsPayload.success) setData(statsPayload.data);
        if (accountsPayload.success) {
          const active = accountsPayload.data.workspaces.find(
            (workspace: ActiveAccount & { id: string }) => workspace.id === accountsPayload.data.activeWorkspaceId
          );
          if (active) setActiveAccount({ name: active.name, role: active.role });
        }
      })
      .finally(() => setLoading(false));
  }, []);

  async function disconnectInstagram(instagramAccountId: string) {
    if (!confirm("Disconnect Instagram? Campaigns for this account will stop sending DMs.")) {
      return;
    }

    setBusy(`disconnect:${instagramAccountId}`);
    await fetch("/api/instagram/disconnect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ instagramAccountId }),
    });
    window.location.reload();
  }

  if (loading) {
    return (
      <div className="max-w-2xl space-y-8" aria-busy="true" aria-label="Loading settings">
        <div className="space-y-3">
          <div className="skeleton h-4 w-24" />
          <div className="panel h-40" />
        </div>
        <div className="space-y-3">
          <div className="skeleton h-4 w-24" />
          <div className="panel h-56" />
        </div>
      </div>
    );
  }

  const accounts = data?.instagramAccounts ?? [];
  const canManageMembers =
    activeAccount?.role === "OWNER" || activeAccount?.role === "ADMIN";
  const accountName = activeAccount?.name ?? data?.workspace.name ?? "this account";

  return (
    <div className="max-w-2xl space-y-10">
      {/* Surfaces the ?instagram= code the OAuth routes redirect back with.
          Needs a Suspense boundary: useSearchParams in a prerendered client
          page fails the production build without one. */}
      <Suspense fallback={null}>
        <InstagramConnectNotice />
      </Suspense>

      {activeAccount && (
        <AccountNameSettings name={activeAccount.name} canEdit={canManageMembers} />
      )}

      <section aria-labelledby="settings-instagram">
        <div className="mb-2.5 flex items-center justify-between gap-3 px-1">
          <h2 id="settings-instagram" className="section-title">
            Instagram connection
          </h2>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-footnote font-medium ${
              accounts.length > 0
                ? "bg-success/12 text-success"
                : "bg-warning/12 text-warning"
            }`}
          >
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${accounts.length > 0 ? "bg-success" : "bg-warning"}`}
            />
            {accounts.length > 0 ? "Connected" : "Not connected"}
          </span>
        </div>
        <div className="panel overflow-hidden">
          <div className="px-4 py-3.5 sm:px-5">
            <p className="text-sm text-muted">
              Comment webhooks and private replies depend on this connection.
            </p>
            <p className="mt-0.5 text-footnote text-faint">
              {accounts.length} connected Instagram profile
              {accounts.length === 1 ? "" : "s"}
            </p>
          </div>

          {accounts.length === 0 && (
            <p className="border-t border-border px-4 py-4 text-sm text-muted sm:px-5">
              Connect an Instagram professional account to launch campaigns.
            </p>
          )}
          {accounts.map((account) => (
            <div
              key={account.id}
              className="flex items-center justify-between gap-3 border-t border-border px-4 py-3.5 sm:px-5"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span
                  aria-hidden="true"
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-fill-strong text-headline font-semibold text-muted"
                >
                  {account.username.charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-foreground">
                    @{account.username}
                  </p>
                  <p className="mt-0.5 text-footnote text-muted">
                    Token expires{" "}
                    {account.tokenExpiresAt
                      ? new Date(account.tokenExpiresAt).toLocaleDateString()
                      : "not available"}{" "}
                    ·{" "}
                    <span className={account.webhookSubscribed ? "text-success" : "text-warning"}>
                      {account.webhookSubscribed ? "Webhook ready" : "Webhook pending"}
                    </span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => disconnectInstagram(account.id)}
                disabled={busy === `disconnect:${account.id}`}
                className="btn btn-secondary btn-sm shrink-0 text-error"
              >
                {busy === `disconnect:${account.id}`
                  ? "Disconnecting…"
                  : "Disconnect"}
              </button>
            </div>
          ))}

          {canManageMembers && (
            <div className="border-t border-border px-4 py-3.5 sm:px-5">
              <a
                href="/api/instagram/connect"
                className={`btn ${accounts.length > 0 ? "btn-secondary" : "btn-primary"}`}
              >
                {accounts.length > 0 ? "Reconnect Instagram" : "Connect Instagram"}
              </a>
              {accounts.length > 0 && (
                <p className="mt-2 text-footnote text-muted">
                  One Instagram account per OpenSetter account. Reconnect renews this account&apos;s access; another Instagram account gets its own OpenSetter account.
                </p>
              )}
            </div>
          )}
        </div>
      </section>

      <PasswordSettings />

      <TeamSettings accountName={accountName} />

      {canManageMembers && <ClaudeSettings />}

      {canManageMembers && <IntegrationsSettings />}

      <section aria-labelledby="settings-usage">
        <h2 id="settings-usage" className="section-title mb-2.5 px-1">
          Usage
        </h2>
        <div className="panel flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
          <div>
            <p className="text-sm font-medium text-foreground">
              DMs sent this month
            </p>
            <p className="mt-0.5 text-footnote text-muted">
              Self-hosted, so there are no plan limits.
            </p>
          </div>
          <span className="text-title-3 font-semibold tabular-nums text-foreground">
            {(data?.workspace.dmsSentThisPeriod ?? 0).toLocaleString()}
          </span>
        </div>
      </section>
    </div>
  );
}
