"use client";

/**
 * Settings > Team for the active account: who is in it, pending invites,
 * invite by email with a role, change roles, remove people, revoke
 * invites. The server enforces every rule (owners and admins manage; only
 * the owner grants or removes admin rights; the owner can't be changed);
 * the buttons here only mirror them.
 */

import { useEffect, useState } from "react";
import { SelectChevron } from "@/components/account-select";
import type { IntegrationCounts } from "@/lib/integrations/member-access";
import type { OutsideAddresses } from "@/lib/integrations/outside-addresses";
import { demoteWarning, removeWarning } from "@/lib/member-access-warning";

type Role = "OWNER" | "ADMIN" | "MEMBER";

interface MembersData {
  currentUserRole: Role;
  currentUserId?: string;
  members: Array<{
    id: string;
    role: Role;
    createdAt: string;
    user: { id: string; email: string | null; name: string | null };
    /** Only sent to people who manage the account. */
    integrations?: IntegrationCounts;
  }>;
  /** Only sent to people who manage the account. */
  outsideAddresses?: OutsideAddresses;
  invitations: Array<{
    id: string;
    email: string;
    role: Role;
    inviteUrl?: string;
    expiresAt: string;
  }>;
}

function roleLabel(role: Role) {
  return role.charAt(0) + role.slice(1).toLowerCase();
}

async function send(method: "POST" | "PATCH" | "DELETE", body: unknown) {
  const res = await fetch("/api/workspace/members", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  const payload = res ? await res.json().catch(() => null) : null;
  return payload as { success: boolean; error?: string; data?: MembersData & { emailSent?: boolean } } | null;
}

export default function TeamSettings({ accountName }: { accountName: string }) {
  const [data, setData] = useState<MembersData | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"ADMIN" | "MEMBER">("MEMBER");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/workspace/members")
      .then((res) => res.json())
      .then((payload) => {
        if (payload.success) setData(payload.data);
      })
      .catch(() => setError("Could not load the team."));
  }, []);

  const me = data?.currentUserRole;
  const canManage = me === "OWNER" || me === "ADMIN";
  const isOwner = me === "OWNER";

  function canChange(member: MembersData["members"][number]) {
    if (!canManage || member.role === "OWNER") return false;
    if (member.user.id === data?.currentUserId) return false;
    return isOwner || member.role === "MEMBER";
  }

  async function run(key: string, method: "POST" | "PATCH" | "DELETE", body: unknown, done?: (emailSent?: boolean) => void) {
    setBusy(key);
    setError(null);
    setNotice(null);
    const payload = await send(method, body);
    if (payload?.success && payload.data) {
      setData(payload.data);
      done?.(payload.data.emailSent);
    } else {
      setError(payload?.error ?? "That did not work. Try again.");
    }
    setBusy(null);
  }

  function invite(event: React.FormEvent) {
    event.preventDefault();
    const email = inviteEmail.trim();
    void run("invite", "POST", { email, role: inviteRole }, (emailSent) => {
      setInviteEmail("");
      setNotice(
        emailSent
          ? `Invitation sent to ${email}.`
          : `Invitation created for ${email}. The email could not be sent, so copy the link below and send it yourself.`
      );
    });
  }

  function accessOf({ user, role, integrations }: MembersData["members"][number]) {
    return { display: user.name ?? user.email ?? "this person", accountName, role, integrations, outsideAddresses: data?.outsideAddresses };
  }

  function remove(member: MembersData["members"][number]) {
    if (!confirm(removeWarning(accessOf(member)))) return;
    void run(`remove:${member.id}`, "DELETE", { memberId: member.id });
  }

  function changeRole(member: MembersData["members"][number], role: string) {
    if (role === "MEMBER" && !confirm(demoteWarning(accessOf(member)))) return;
    void run(`role:${member.id}`, "PATCH", { memberId: member.id, role });
  }

  return (
    <section aria-labelledby="settings-team">
      <h2 id="settings-team" className="section-title mb-2.5 px-1">
        Team
      </h2>
      <p className="mb-2.5 px-1 text-footnote text-muted">
        People here see only {accountName}. Each person can be in several accounts and switches between them at the top.
      </p>
      <div className="panel overflow-hidden">
        {data?.members.map((member, index) => {
          const display = member.user.name ?? member.user.email ?? "Unknown member";
          const editable = canChange(member);
          return (
            <div
              key={member.id}
              className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5 ${index > 0 ? "border-t border-border" : ""}`}
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span
                  aria-hidden="true"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-fill-strong text-footnote font-semibold text-muted"
                >
                  {display.charAt(0).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">
                    {display}
                    {member.user.id === data.currentUserId ? <span className="text-muted"> (you)</span> : null}
                  </p>
                  <p className="truncate text-footnote text-muted">{member.user.email}</p>
                </div>
              </div>
              {editable ? (
                <div className="flex shrink-0 items-center gap-1">
                  <label className="sr-only" htmlFor={`role-${member.id}`}>
                    Role for {display}
                  </label>
                  <span className="relative block">
                    <select
                      id={`role-${member.id}`}
                      value={member.role}
                      disabled={busy !== null}
                      onChange={(event) => changeRole(member, event.target.value)}
                      className="field appearance-none py-1.5 pr-9 text-footnote"
                    >
                      <option value="MEMBER">Member</option>
                      {isOwner && <option value="ADMIN">Admin</option>}
                    </select>
                    <SelectChevron />
                  </span>
                  <button
                    type="button"
                    onClick={() => remove(member)}
                    disabled={busy !== null}
                    className="btn btn-quiet btn-sm text-error"
                  >
                    {busy === `remove:${member.id}` ? "Removing…" : "Remove"}
                  </button>
                </div>
              ) : (
                <span className="shrink-0 rounded-full bg-fill px-2.5 py-1 text-caption font-semibold text-muted">
                  {roleLabel(member.role)}
                </span>
              )}
            </div>
          );
        })}

        {data?.invitations.length ? (
          <div className="border-t border-border px-4 py-3.5 sm:px-5">
            <p className="mb-2.5 text-footnote font-semibold text-muted">Pending invites</p>
            <div className="space-y-2">
              {data.invitations.map((invitation) => (
                <div
                  key={invitation.id}
                  className="flex flex-col gap-3 rounded-xl bg-fill p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">{invitation.email}</p>
                    <p className="truncate text-footnote text-muted">
                      {roleLabel(invitation.role)} · expires {new Date(invitation.expiresAt).toLocaleDateString()}
                    </p>
                  </div>
                  {canManage && (
                    <div className="flex shrink-0 gap-1">
                      {invitation.inviteUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(invitation.inviteUrl ?? "");
                            setNotice("Invite link copied.");
                          }}
                          className="btn btn-secondary btn-sm"
                        >
                          Copy link
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void run(`invite:${invitation.id}`, "DELETE", { invitationId: invitation.id })}
                        disabled={busy !== null}
                        className="btn btn-quiet btn-sm text-error"
                      >
                        Revoke
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {canManage && (
          <form
            onSubmit={invite}
            className="grid gap-2 border-t border-border px-4 py-3.5 sm:grid-cols-[1fr_8.5rem_auto] sm:px-5"
          >
            <label className="sr-only" htmlFor="invite-email">
              Email to invite
            </label>
            <input
              id="invite-email"
              type="email"
              value={inviteEmail}
              onChange={(event) => setInviteEmail(event.target.value)}
              placeholder="name@example.com"
              className="field"
              required
            />
            <label className="sr-only" htmlFor="invite-role">
              Role
            </label>
            <span className="relative block">
              <select
                id="invite-role"
                value={inviteRole}
                onChange={(event) => setInviteRole(event.target.value as "ADMIN" | "MEMBER")}
                className="field appearance-none pr-9"
              >
                <option value="MEMBER">Member</option>
                {isOwner && <option value="ADMIN">Admin</option>}
              </select>
              <SelectChevron />
            </span>
            <button type="submit" disabled={busy === "invite"} className="btn btn-primary min-h-11 sm:min-h-10">
              {busy === "invite" ? "Inviting…" : "Invite"}
            </button>
          </form>
        )}
        {(error || notice) && (
          <p
            role={error ? "alert" : "status"}
            className={`border-t border-border px-4 py-3 text-sm sm:px-5 ${error ? "text-error" : "text-success"}`}
          >
            {error ?? notice}
          </p>
        )}
      </div>
    </section>
  );
}
