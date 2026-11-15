/**
 * The invitation email, sent through Resend with the same key and sender
 * as the sign-in links (RESEND_API_KEY, EMAIL_FROM). Sending is best
 * effort: without a key, or when Resend fails, the invite still exists
 * and its link can be copied from Settings > Team.
 */

const RESEND_URL = "https://api.resend.com/emails";
const SEND_TIMEOUT_MS = 10_000;

type EnvMap = Record<string, string | undefined>;

export type InviteEmail = {
  to: string;
  accountName: string;
  role: "ADMIN" | "MEMBER";
  inviteUrl: string;
  invitedBy?: string | null;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildInviteEmail(invite: InviteEmail) {
  const role = invite.role === "ADMIN" ? "admin" : "member";
  const by = invite.invitedBy ? `${invite.invitedBy} invited you` : "You were invited";
  const subject = `Join ${invite.accountName} on OpenSetter`;
  const text = [
    `${by} to ${invite.accountName} on OpenSetter as ${role}.`,
    "",
    `Accept the invitation: ${invite.inviteUrl}`,
    "",
    `Sign in with this email address (${invite.to}). The link expires in 14 days.`,
  ].join("\n");
  const html = `<p>${escapeHtml(by)} to <strong>${escapeHtml(invite.accountName)}</strong> on OpenSetter as ${role}.</p>
<p><a href="${escapeHtml(invite.inviteUrl)}">Accept the invitation</a></p>
<p>Sign in with this email address (${escapeHtml(invite.to)}). The link expires in 14 days.</p>`;
  return { subject, text, html };
}

/** True when Resend accepted the email. Never throws, never logs the key. */
export async function sendInviteEmail(
  invite: InviteEmail,
  env: EnvMap = process.env,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) return false;
  const from = env.EMAIL_FROM?.trim() || "OpenSetter <login@example.com>";
  const { subject, text, html } = buildInviteEmail(invite);
  try {
    const response = await fetchImpl(RESEND_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ from, to: [invite.to], subject, text, html }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!response.ok) {
      console.warn(`[Invite email] Resend answered ${response.status}`);
      return false;
    }
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn("[Invite email] Send failed:", message.split(apiKey).join("[redacted]"));
    return false;
  }
}
