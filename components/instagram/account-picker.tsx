"use client";

import { useEffect, useState } from "react";
import { callApi } from "@/components/instagram/types";

interface PickableAccount {
  id: string;
  username: string;
  isTaken: boolean;
}

/** Shown when the person shared several Instagram accounts at Meta. */
export function AccountPicker({ login }: { login: string }) {
  const [accounts, setAccounts] = useState<PickableAccount[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isCurrent = true;
    void callApi<{ accounts: PickableAccount[] }>(`/api/instagram/select?login=${encodeURIComponent(login)}`).then((result) => {
      if (!isCurrent) return;
      setAccounts(result.data?.accounts ?? []);
      setError(result.error);
    });
    return () => {
      isCurrent = false;
    };
  }, [login]);

  async function connect(event: React.FormEvent) {
    event.preventDefault();
    if (!picked) return;
    setBusy(true);
    const result = await callApi<{ status: string }>("/api/instagram/select", { login, instagramId: picked });
    if (result.data) {
      window.location.assign(`/settings?instagram=${encodeURIComponent(result.data.status)}`);
      return;
    }
    setError(result.error);
    setBusy(false);
  }

  return (
    <form onSubmit={connect} className="panel px-4 py-4 sm:px-5" aria-busy={accounts === null}>
      <fieldset disabled={busy}>
        <legend className="text-sm font-semibold text-foreground">Which Instagram account do you want to use here?</legend>
        {accounts === null && <div className="skeleton mt-3 h-20" />}
        <div className="mt-3 space-y-1">
          {accounts?.map((account) => (
            <label
              key={account.id}
              className={`flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 ${account.isTaken ? "opacity-60" : "cursor-pointer hover:bg-fill"}`}
            >
              <input
                type="radio"
                name="instagram-account"
                value={account.id}
                checked={picked === account.id}
                disabled={account.isTaken}
                onChange={() => setPicked(account.id)}
                className="h-4 w-4 accent-accent"
              />
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-foreground">@{account.username || account.id}</span>
                {account.isTaken && (
                  <span className="block text-footnote text-muted">Already belongs to another OpenSetter account</span>
                )}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {error && (
        <p role="alert" className="mt-3 text-sm text-error">
          {error}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {accounts && accounts.length > 0 && (
          <button type="submit" disabled={!picked || busy} className="btn btn-primary">
            {busy ? "Connecting…" : "Connect this account"}
          </button>
        )}
        <a href="/api/instagram/connect" className="btn btn-secondary">
          Start again
        </a>
      </div>
    </form>
  );
}
