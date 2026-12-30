"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckList } from "@/components/instagram/check-list";
import { DisconnectPanel } from "@/components/instagram/disconnect-panel";
import { callApi, type ConnectionAccount } from "@/components/instagram/types";
import type { ConnectionState } from "@/lib/instagram/connection-report";

const STATE_STYLE: Record<ConnectionState, { label: string; chip: string; dot: string }> = {
  working: { label: "Working", chip: "bg-success/12 text-success", dot: "bg-success" },
  waiting: { label: "Test open", chip: "bg-warning/12 text-warning", dot: "bg-warning" },
  problem: { label: "Needs attention", chip: "bg-error/12 text-error", dot: "bg-error" },
  disconnected: { label: "Disconnected", chip: "bg-fill-strong text-muted", dot: "bg-muted" },
};

interface AccountCardProps {
  account: ConnectionAccount;
  canManage: boolean;
  onUpdate: (account: ConnectionAccount) => void;
}

export function AccountCard({ account, canManage, onUpdate }: AccountCardProps) {
  const [busy, setBusy] = useState<"check" | "repair" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLeaving, setIsLeaving] = useState(false);
  const style = STATE_STYLE[account.state];
  const isDisconnected = account.state === "disconnected";

  const check = useCallback(
    async (repair: boolean) => {
      setBusy(repair ? "repair" : "check");
      const result = await callApi<{ account: ConnectionAccount }>("/api/instagram/connection", {
        instagramAccountId: account.id,
        ...(repair ? { repair } : {}),
      });
      if (result.data) onUpdate(result.data.account);
      setError(result.error);
      setBusy(null);
    },
    [account.id, onUpdate]
  );

  // Right after connecting nothing has been checked yet: do it once.
  const hasAutoChecked = useRef(false);
  const needsFirstCheck = canManage && !isDisconnected && account.checkedAt === null;
  useEffect(() => {
    if (!needsFirstCheck || hasAutoChecked.current) return;
    hasAutoChecked.current = true;
    void check(false);
  }, [needsFirstCheck, check]);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden="true"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-fill-strong text-headline font-semibold text-muted"
          >
            {account.username.charAt(0).toUpperCase()}
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-foreground">@{account.username}</p>
            <p className="mt-0.5 text-footnote text-muted" role="status">
              {busy === "check" ? "Checking the connection…" : account.headline}
            </p>
          </div>
        </div>
        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-footnote font-medium ${style.chip}`}>
          <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
          {style.label}
        </span>
      </div>

      {account.checks.length > 0 && (
        <CheckList
          checks={account.checks}
          canManage={canManage}
          isRepairing={busy === "repair"}
          isBusy={busy !== null}
          onCheck={() => void check(false)}
          onRepair={() => void check(true)}
        />
      )}
      {error && (
        <p role="alert" className="px-4 pb-3 text-sm text-error sm:px-5">
          {error}
        </p>
      )}

      {canManage && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3.5 sm:px-5">
          {!isDisconnected && (
            <button type="button" onClick={() => void check(false)} disabled={busy !== null} className="btn btn-secondary">
              {busy === "check" ? "Checking…" : "Check again"}
            </button>
          )}
          <a href="/api/instagram/connect" className={`btn ${isDisconnected ? "btn-primary" : "btn-secondary"}`}>
            Reconnect Instagram
          </a>
          <button
            type="button"
            onClick={() => setIsLeaving((open) => !open)}
            aria-expanded={isLeaving}
            className="btn btn-quiet text-error"
          >
            {isDisconnected ? "Delete data" : "Disconnect"}
          </button>
        </div>
      )}
      {canManage && isLeaving && (
        <DisconnectPanel account={account} isDisconnected={isDisconnected} onCancel={() => setIsLeaving(false)} />
      )}
    </div>
  );
}
