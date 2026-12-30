"use client";

/**
 * The choices on the consent page: account, live permission, yes or no.
 * The answer goes to our own API, which checks everything again and says
 * where the browser goes next.
 */

import { useState } from "react";

interface ConsentAccount {
  id: string;
  name: string;
  instagramUsername: string | null;
}

interface ConnectConsentFormProps {
  query: string;
  accounts: ConsentAccount[];
  defaultAccountId: string;
  returnHost: string;
  isLocalApp: boolean;
}

const ALWAYS_ALLOWED = [
  "Read flows, contacts, conversations and stats",
  "Create and edit flows as drafts, and add files",
  "Tag contacts and fill in their custom fields",
];

export default function ConnectConsentForm({
  query,
  accounts,
  defaultAccountId,
  returnHost,
  isLocalApp,
}: ConnectConsentFormProps) {
  const [workspaceId, setWorkspaceId] = useState(defaultAccountId);
  const [allowLive, setAllowLive] = useState(false);
  const [status, setStatus] = useState<"idle" | "approve" | "deny" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  async function answer(decision: "approve" | "deny") {
    setStatus(decision);
    setError(null);
    try {
      const response = await fetch("/api/mcp-connections/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(decision === "approve" ? { decision, query, workspaceId, allowLive } : { decision, query }),
      });
      const payload = await response.json();
      if (payload.success) {
        setStatus("done");
        window.location.assign(payload.data.redirectTo);
        return;
      }
      setError(payload.error ?? "Something went wrong");
    } catch {
      setError("Network error, try again");
    }
    setStatus("idle");
  }

  const busy = status !== "idle";
  return (
    <div className="mt-6 space-y-6">
      {accounts.length > 1 ? (
        <label className="block space-y-1.5">
          <span className="text-footnote font-semibold text-muted">Account</span>
          <select
            className="field"
            value={workspaceId}
            onChange={(event) => setWorkspaceId(event.target.value)}
            disabled={busy}
          >
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.instagramUsername ? `${account.name} (@${account.instagramUsername})` : account.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <div>
          <p className="text-footnote font-semibold text-muted">Account</p>
          <p className="mt-1 text-sm font-medium text-foreground">{accounts[0].name}</p>
        </div>
      )}

      <div>
        <p className="text-footnote font-semibold text-muted">It can</p>
        <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-foreground">
          {ALWAYS_ALLOWED.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>

      <label className="flex items-start gap-3 rounded-xl border border-border p-3.5">
        <input
          type="checkbox"
          checked={allowLive}
          onChange={(event) => setAllowLive(event.target.checked)}
          disabled={busy}
          className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-accent)]"
        />
        <span>
          <span className="block text-sm font-medium text-foreground">Also allow live actions</span>
          <span className="mt-0.5 block text-footnote text-muted">
            Activate, pause and start flows, and change live ones. This sends messages to real people. Leave it off to
            activate flows yourself.
          </span>
        </span>
      </label>

      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
      {status === "done" && (
        <p role="status" className="text-sm text-success">
          Done. You can go back to the app.
        </p>
      )}

      <div className="flex gap-2">
        <button type="button" className="btn btn-primary min-h-11 flex-1" disabled={busy} onClick={() => void answer("approve")}>
          {status === "approve" ? "Connecting…" : "Allow"}
        </button>
        <button type="button" className="btn btn-secondary min-h-11 flex-1" disabled={busy} onClick={() => void answer("deny")}>
          Cancel
        </button>
      </div>

      <p className="text-footnote text-muted">
        {isLocalApp ? "You return to an app on this computer." : `You return to ${returnHost}.`} Only allow this if you
        just started it yourself. You can end the connection in Settings at any time.
      </p>
    </div>
  );
}
