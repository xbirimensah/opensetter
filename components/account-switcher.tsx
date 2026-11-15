"use client";

/**
 * Account switcher, ManyChat style: every OpenSetter account is one
 * Instagram account, shown by its handle and profile picture. Lists only
 * the accounts the signed-in person is a member of (the server decides).
 * Switching reloads the app so no data of the previous account stays on
 * screen or in the tab's caches.
 */

import { useEffect, useId, useRef, useState } from "react";
import type { WorkspaceSummary } from "@/lib/workspace-summary";

interface AccountSwitcherProps {
  workspaces: WorkspaceSummary[];
  activeWorkspaceId: string;
  canAddAccounts: boolean;
}

function accountLabel(workspace: WorkspaceSummary) {
  return workspace.instagramUsername ? `@${workspace.instagramUsername}` : workspace.name;
}

function roleLabel(role: WorkspaceSummary["role"]) {
  return role.charAt(0) + role.slice(1).toLowerCase();
}

function Avatar({ workspace, size }: { workspace: WorkspaceSummary; size: number }) {
  const [failed, setFailed] = useState(false);
  const initial = (workspace.instagramUsername ?? workspace.name).replace(/^@/, "").charAt(0).toUpperCase() || "A";
  const style = { width: size, height: size };
  if (!workspace.instagramUsername || failed) {
    return (
      <span
        aria-hidden="true"
        style={style}
        className="inline-flex shrink-0 items-center justify-center rounded-full bg-fill-strong text-caption font-semibold text-foreground"
      >
        {initial}
      </span>
    );
  }
  return (
    // Instagram CDN images behind a members-only redirect; next/image would proxy them.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/api/workspaces/${workspace.id}/avatar`}
      alt=""
      style={style}
      className="shrink-0 rounded-full bg-fill-strong object-cover"
      onError={() => setFailed(true)}
    />
  );
}

function clearTabCaches() {
  try {
    // Cached profile, posts and the inbox's selected account belong to the old account.
    window.sessionStorage.clear();
  } catch {
    // Storage unavailable: the reload still resets everything that matters.
  }
}

export default function AccountSwitcher({ workspaces, activeWorkspaceId, canAddAccounts }: AccountSwitcherProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const active = workspaces.find((workspace) => workspace.id === activeWorkspaceId) ?? workspaces[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  async function switchTo(workspaceId: string) {
    if (workspaceId === activeWorkspaceId) {
      setOpen(false);
      return;
    }
    setBusy(workspaceId);
    setError(null);
    const res = await fetch("/api/workspaces/active", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId }),
    }).catch(() => null);
    if (!res?.ok) {
      setError("Could not switch accounts. Try again.");
      setBusy(null);
      return;
    }
    clearTabCaches();
    // A full reload on purpose: nothing of the previous account may stay in client state.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/dashboard");
  }

  async function addAccount() {
    setBusy("add");
    setError(null);
    const res = await fetch("/api/workspaces", { method: "POST" }).catch(() => null);
    const payload = res ? await res.json().catch(() => null) : null;
    if (!res?.ok || !payload?.success) {
      setError(payload?.error ?? "Could not add an account.");
      setBusy(null);
      return;
    }
    clearTabCaches();
    // The new account is active now: connect its Instagram right away
    // (an API route that redirects to Instagram, so a real navigation).
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/api/instagram/connect");
  }

  if (!active) return null;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        title="Switch account"
        className="press inline-flex h-10 max-w-52 items-center gap-2 rounded-full px-1.5 pr-2.5 text-footnote font-medium text-foreground hover:bg-fill"
      >
        <Avatar workspace={active} size={26} />
        <span className="hidden truncate sm:inline">{accountLabel(active)}</span>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-muted">
          <path d="m7 10 5 5 5-5" />
        </svg>
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label="Accounts"
          className="panel absolute right-0 top-full z-50 mt-2 w-72 max-w-[calc(100vw-2rem)] overflow-hidden p-1.5 shadow-lg"
        >
          <p className="px-2.5 pb-1.5 pt-1 text-caption font-semibold text-faint">Accounts</p>
          <ul className="max-h-80 overflow-y-auto">
            {workspaces.map((workspace) => {
              const isActive = workspace.id === active.id;
              return (
                <li key={workspace.id}>
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={isActive}
                    disabled={busy !== null}
                    onClick={() => switchTo(workspace.id)}
                    className="press flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-fill disabled:opacity-60"
                  >
                    <Avatar workspace={workspace} size={32} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-foreground">{accountLabel(workspace)}</span>
                      <span className="block truncate text-caption text-muted">
                        {workspace.instagramUsername ? roleLabel(workspace.role) : `${roleLabel(workspace.role)} · Instagram not connected`}
                      </span>
                    </span>
                    {isActive && (
                      <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-accent">
                        <path d="M5 12.5l4.5 4.5L19 7.5" />
                      </svg>
                    )}
                    {busy === workspace.id && <span className="text-caption text-muted">…</span>}
                  </button>
                </li>
              );
            })}
          </ul>
          {canAddAccounts && (
            <div className="mt-1 border-t border-border pt-1">
              <button
                type="button"
                role="menuitem"
                disabled={busy !== null}
                onClick={addAccount}
                className="press flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left text-sm font-medium text-accent hover:bg-fill disabled:opacity-60"
              >
                <span aria-hidden="true" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-fill-strong text-headline">
                  +
                </span>
                {busy === "add" ? "Adding…" : "Add account"}
              </button>
            </div>
          )}
          {error && (
            <p role="alert" className="px-2.5 pb-1.5 pt-1 text-footnote text-error">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
