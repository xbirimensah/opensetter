"use client";

/**
 * Settings > Instagram connection: connect, see in plain words whether it
 * really works, test it live, reconnect, disconnect.
 */

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccountCard } from "@/components/instagram/account-card";
import { MetaSetupCard } from "@/components/instagram/meta-setup-card";
import { callApi, type ConnectionAccount, type ConnectionData } from "@/components/instagram/types";

const POLL_MS = 4_000;
/** Stop asking after a while; the page can simply be reloaded. */
const POLL_LIMIT_MS = 15 * 60_000;

function isWaitingForEvents(account: ConnectionAccount): boolean {
  return account.checks.some((check) => check.status === "waiting" && check.id !== "subscription");
}

function BeforeYouConnect({ canManage }: { canManage: boolean }) {
  return (
    <div className="px-4 py-4 sm:px-5">
      <p className="text-sm font-medium text-foreground">Connect your Instagram account in about two minutes</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-muted">
        <li>Click Connect Instagram and sign in with Instagram or Facebook.</li>
        <li>Pick your account and leave all permissions switched on.</li>
        <li>You come back here and test it with one comment and one message.</li>
      </ol>
      <p className="mt-2 text-footnote text-muted">
        It has to be a business or creator account. OpenSetter never sees your password.
      </p>
      {canManage ? (
        <a href="/api/instagram/connect" className="btn btn-primary mt-4">
          Connect Instagram
        </a>
      ) : (
        <p className="mt-4 text-sm text-muted">Ask an owner or admin of this account to connect Instagram.</p>
      )}
    </div>
  );
}

export function ConnectionSettings() {
  const [data, setData] = useState<ConnectionData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await callApi<ConnectionData>("/api/instagram/connection");
    if (result.data) setData(result.data);
    setError(result.error);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the state is set after the request
    void load();
  }, [load]);

  const shouldPoll = data?.accounts.some(isWaitingForEvents) ?? false;
  useEffect(() => {
    if (!shouldPoll) return;
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - startedAt > POLL_LIMIT_MS) clearInterval(timer);
      else if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [shouldPoll, load]);

  // The banner above every page comes from the server: update it with the state.
  const router = useRouter();
  const states = data?.accounts.map((account) => `${account.id}:${account.headline}`).join("|");
  const shownStates = useRef(states);
  useEffect(() => {
    if (shownStates.current !== undefined && shownStates.current !== states) router.refresh();
    shownStates.current = states;
  }, [states, router]);

  const replaceAccount = useCallback((account: ConnectionAccount) => {
    setData((current) =>
      current && { ...current, accounts: current.accounts.map((item) => (item.id === account.id ? account : item)) }
    );
  }, []);

  return (
    <section aria-labelledby="settings-instagram" id="instagram" className="scroll-mt-20">
      <h2 id="settings-instagram" className="section-title mb-2.5 px-1">
        Instagram connection
      </h2>
      <div className="panel divide-y divide-border overflow-hidden">
        {!data && !error && <div className="skeleton m-4 h-24" aria-busy="true" aria-label="Loading the connection" />}
        {error && (
          <p role="alert" className="px-4 py-3.5 text-sm text-error sm:px-5">
            {error}
          </p>
        )}
        {data?.accounts.length === 0 && <BeforeYouConnect canManage={data.canManage} />}
        {data?.accounts.map((account) => (
          <AccountCard key={account.id} account={account} canManage={data.canManage} onUpdate={replaceAccount} />
        ))}
        {data?.canManage && data.accounts.length > 0 && (
          <p className="px-4 py-3 text-footnote text-muted sm:px-5">
            One Instagram account per OpenSetter account. Another Instagram account gets its own OpenSetter account.
          </p>
        )}
      </div>
      {data?.setup && <MetaSetupCard setup={data.setup} />}
    </section>
  );
}
