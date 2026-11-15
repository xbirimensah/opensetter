"use client";

/**
 * Settings > Account: the account's name. It is set to the Instagram
 * handle on the first connect; owners and admins can rename it.
 */

import { useState } from "react";

export default function AccountNameSettings({ name, canEdit }: { name: string; canEdit: boolean }) {
  const [value, setValue] = useState(name);
  const [saved, setSaved] = useState(name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch("/api/workspaces", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: value }),
    }).catch(() => null);
    const payload = res ? await res.json().catch(() => null) : null;
    if (payload?.success) {
      setSaved(payload.data.workspace.name);
      setValue(payload.data.workspace.name);
      // The switcher and sidebar read the name on the server.
      window.location.reload();
    } else {
      setError(payload?.error ?? "Could not rename the account.");
    }
    setBusy(false);
  }

  return (
    <section aria-labelledby="settings-account">
      <h2 id="settings-account" className="section-title mb-2.5 px-1">
        Account
      </h2>
      <form onSubmit={save} className="panel grid gap-2 px-4 py-3.5 sm:grid-cols-[1fr_auto] sm:px-5">
        <label className="field-label sm:col-span-2" htmlFor="account-name">
          Account name
        </label>
        <input
          id="account-name"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          maxLength={60}
          disabled={!canEdit}
          className="field"
          required
        />
        {canEdit && (
          <button type="submit" disabled={busy || value.trim() === saved} className="btn btn-secondary min-h-11 sm:min-h-10">
            {busy ? "Saving…" : "Rename"}
          </button>
        )}
        {error && (
          <p role="alert" className="text-sm text-error sm:col-span-2">
            {error}
          </p>
        )}
      </form>
    </section>
  );
}
