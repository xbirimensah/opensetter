"use client";

import { useState } from "react";
import { callApi, type ConnectionAccount } from "@/components/instagram/types";

interface DisconnectPanelProps {
  account: ConnectionAccount;
  isDisconnected: boolean;
  onCancel: () => void;
}

/** Two separate decisions: end the access (nothing is lost), or delete everything. */
export function DisconnectPanel({ account, isDisconnected, onCancel }: DisconnectPanelProps) {
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isConfirmed = confirmation.trim().replace(/^@/, "").toLowerCase() === account.username.toLowerCase();

  async function send(deleteData: boolean) {
    setBusy(true);
    setError(null);
    const result = await callApi("/api/instagram/disconnect", {
      instagramAccountId: account.id,
      ...(deleteData ? { deleteData: true, confirmUsername: confirmation } : {}),
    });
    if (result.error) {
      setError(result.error);
      setBusy(false);
      return;
    }
    window.location.assign("/settings");
  }

  return (
    <div className="space-y-4 border-t border-border bg-fill px-4 py-4 sm:px-5">
      {!isDisconnected && (
        <div>
          <p className="text-sm font-semibold text-foreground">Disconnect @{account.username}</p>
          <p className="mt-1 text-sm text-muted">
            OpenSetter stops answering comments and messages. Your flows, chats and contacts stay, and reconnecting picks up where you left off.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => void send(false)} disabled={busy} className="btn btn-primary">
              {busy ? "Working…" : "Disconnect and keep my data"}
            </button>
            <button type="button" onClick={onCancel} disabled={busy} className="btn btn-secondary">
              Cancel
            </button>
          </div>
        </div>
      )}
      <details open={isDisconnected}>
        <summary className="cursor-pointer text-sm font-medium text-error">Delete all data of this account</summary>
        <p className="mt-2 text-sm text-muted">
          Deletes the flows, chats, contacts, AI setter settings and statistics of @{account.username} for good. This cannot be undone.
        </p>
        <label className="field-label mt-3" htmlFor={`delete-${account.id}`}>
          Type {account.username} to confirm
        </label>
        <div className="mt-1.5 grid gap-2 sm:grid-cols-[1fr_auto]">
          <input
            id={`delete-${account.id}`}
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className="field"
          />
          <button type="button" onClick={() => void send(true)} disabled={busy || !isConfirmed} className="btn btn-danger">
            Delete for good
          </button>
        </div>
      </details>
      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
    </div>
  );
}
