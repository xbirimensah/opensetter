/** What a manager reads before taking someone's access away (Settings > Team). */

import type { IntegrationCounts } from "@/lib/integrations/member-access";
import type { OutsideAddresses, OutsideFlow } from "@/lib/integrations/outside-addresses";

// Browsers cut long confirm dialogs, so lists and names stay short.
const MAX_LISTED = 3;
const MAX_NAME_LENGTH = 60;

interface MemberAccess {
  display: string;
  accountName: string;
  role: "OWNER" | "ADMIN" | "MEMBER";
  integrations?: IntegrationCounts;
  outsideAddresses?: OutsideAddresses;
}

function shortList(items: string[]): string {
  const more = items.length - MAX_LISTED;
  return items.slice(0, MAX_LISTED).join(", ") + (more > 0 ? ` and ${more} more` : "");
}

function shortName(name: string): string {
  const characters = [...name.replace(/\s+/g, " ").trim()];
  return characters.length > MAX_NAME_LENGTH ? `${characters.slice(0, MAX_NAME_LENGTH - 1).join("")}…` : characters.join("");
}

function endsWarning({ role, integrations }: MemberAccess): string {
  const { apiKeys = 0, webhooks = 0, invitations = 0 } = integrations ?? {};
  const lines = [
    apiKeys > 0 && `${apiKeys} API ${apiKeys === 1 ? "key they created stops" : "keys they created stop"} working.`,
    webhooks > 0 && `${webhooks} ${webhooks === 1 ? "webhook they set up is" : "webhooks they set up are"} paused.`,
    apiKeys + webhooks > 0 && "Tools that use them stop until you set up new ones.",
    invitations > 0 &&
      `${invitations} open ${invitations === 1 ? "invitation they sent is" : "invitations they sent are"} cancelled.`,
  ].filter(Boolean);
  if (lines.length > 0) return lines.join(" ");
  // The list may be older than a key they just created.
  return role === "MEMBER"
    ? ""
    : "Any API keys they created here stop working, webhooks they set up are paused and open invitations they sent are cancelled.";
}

function describeFlow({ name, active, hosts }: OutsideFlow): string {
  return `"${shortName(name)}" (${active ? "" : "not active, "}${shortList(hosts)})`;
}

/** It isn't recorded who added these, so the text is about the account, not the person. */
function outsideWarning({ outsideAddresses }: MemberAccess): string {
  const { flows = [], aiHosts = [] } = outsideAddresses ?? {};
  const lines = [
    flows.length > 0 && `Flows in this account that send data to outside addresses: ${shortList(flows.map(describeFlow))}.`,
    aiHosts.length > 0 && `This account uses its own AI provider address: ${shortList(aiHosts)}.`,
  ].filter(Boolean);
  if (lines.length === 0) return "";
  return [...lines, "OpenSetter does not change these. Check that every address is still yours."].join("\n");
}

function warning(question: string, member: MemberAccess): string {
  return [question, endsWarning(member), outsideWarning(member)].filter(Boolean).join("\n\n");
}

export function removeWarning(member: MemberAccess): string {
  return warning(`Remove ${member.display} from ${member.accountName}? They lose access to this account right away.`, member);
}

export function demoteWarning(member: MemberAccess): string {
  return warning(`Make ${member.display} a member of ${member.accountName}? They can no longer manage this account.`, member);
}
