/** What a manager reads before taking someone's access away (Settings > Team). */

interface MemberAccess {
  display: string;
  accountName: string;
  role: "OWNER" | "ADMIN" | "MEMBER";
  integrations?: { apiKeys: number; webhooks: number };
}

function integrationsWarning({ role, integrations }: MemberAccess): string {
  const { apiKeys = 0, webhooks = 0 } = integrations ?? {};
  const lines = [
    apiKeys > 0 && `${apiKeys} API ${apiKeys === 1 ? "key they created stops" : "keys they created stop"} working.`,
    webhooks > 0 && `${webhooks} ${webhooks === 1 ? "webhook they set up is" : "webhooks they set up are"} paused.`,
  ].filter(Boolean);
  if (lines.length > 0) return ` ${lines.join(" ")} Tools that use them stop until you set up new ones.`;
  // The list may be older than a key they just created.
  return role === "MEMBER" ? "" : " Any API keys they created here stop working and webhooks they set up are paused.";
}

export function removeWarning(member: MemberAccess): string {
  return `Remove ${member.display} from ${member.accountName}? They lose access to this account right away.${integrationsWarning(member)}`;
}

export function demoteWarning(member: MemberAccess): string {
  return `Make ${member.display} a member of ${member.accountName}? They can no longer manage this account.${integrationsWarning(member)}`;
}
