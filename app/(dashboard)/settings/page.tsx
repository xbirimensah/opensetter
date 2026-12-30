"use client";

import { Suspense, useEffect, useState } from "react";
import AccountNameSettings from "@/components/account-name-settings";
import TeamSettings from "@/components/team-settings";
import { InstagramConnectNotice } from "@/components/instagram-connect-notice";
import { ConnectionSettings } from "@/components/instagram/connection-settings";
import PasswordSettings from "@/components/password-settings";
import ClaudeSettings from "@/components/claude-settings";
import IntegrationsSettings from "@/components/integrations-settings";

interface SettingsData {
  workspace: {
    name: string;
    dmsSentThisPeriod: number;
  };
}

interface ActiveAccount {
  name: string;
  role: "OWNER" | "ADMIN" | "MEMBER";
}

export default function SettingsPage() {
  const [data, setData] = useState<SettingsData | null>(null);
  const [activeAccount, setActiveAccount] = useState<ActiveAccount | null>(null);
  const [loading, setLoading] = useState(true);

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

      <ConnectionSettings />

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
