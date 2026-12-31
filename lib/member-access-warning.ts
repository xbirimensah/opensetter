/** What a manager reads before taking someone's access away (Settings > Team). */

import type { IntegrationCounts } from "@/lib/integrations/member-access";
import type { OutsideAddresses, OutsideFlow } from "@/lib/integrations/outside-addresses";

// Browsers cut long confirm dialogs, so lists and names stay short.
const MAX_FLOWS_PER_HOST = 2;
const MAX_HOSTS = 10;
const MAX_NAME_LENGTH = 60;

interface MemberAccess {
  display: string;
  accountName: string;
  role: "OWNER" | "ADMIN" | "MEMBER";
  integrations?: IntegrationCounts;
  outsideAddresses?: OutsideAddresses;
}

function shortList(items: string[], max: number): string {
  const more = items.length - max;
  return items.slice(0, max).join(", ") + (more > 0 ? ` and ${more} more` : "");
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

/** Grouped by host, so many flows with a familiar address can't push another one out of the list. */
function describeHosts(flows: OutsideFlow[]): string[] {
  const hosts = [...new Set(flows.flatMap((flow) => flow.hosts))];
  return hosts.map((host) => {
    const names = flows
      .filter((flow) => flow.hosts.includes(host))
      .map(({ name, active }) => `"${shortName(name)}"${active ? "" : " not active"}`);
    return `${host} (${shortList(names, MAX_FLOWS_PER_HOST)})`;
  });
}

/** It isn't recorded who added these, so the text is about the account, not the person. */
function outsideWarning({ outsideAddresses }: MemberAccess): string {
  const { flows = [], aiHosts = [] } = outsideAddresses ?? {};
  const flowHosts = describeHosts(flows);
  const lines = [
    flowHosts.length > 0 && `Flows in this account send data to these outside addresses: ${shortList(flowHosts, MAX_HOSTS)}.`,
    flowHosts.length > MAX_HOSTS && "Open Flows to see the rest.",
    aiHosts.length > 0 && `AI provider address saved in this account: ${shortList(aiHosts, MAX_HOSTS)}.`,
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
