import { describe, expect, it } from "vitest";
import { demoteWarning, removeWarning } from "@/lib/member-access-warning";

const none = { apiKeys: 0, webhooks: 0, invitations: 0 };
const nowhere = { flows: [], aiHosts: [] };
const admin = {
  display: "Lea",
  accountName: "@acct",
  role: "ADMIN" as const,
  integrations: { apiKeys: 2, webhooks: 1, invitations: 1 },
  outsideAddresses: nowhere,
};
const flow = (name: string, active = true, hosts = ["hooks.example.com"]) => ({ name, active, hosts });

describe("warning before someone loses access", () => {
  it("names what stops working on removal and on demotion", () => {
    for (const text of [removeWarning(admin), demoteWarning(admin)]) {
      expect(text).toContain("2 API keys they created stop working");
      expect(text).toContain("1 webhook they set up is paused");
      expect(text).toContain("1 open invitation they sent is cancelled");
    }
  });

  it("still says so for an admin when nothing is known yet", () => {
    for (const integrations of [undefined, none]) {
      expect(removeWarning({ ...admin, integrations })).toContain(
        "Any API keys they created here stop working, webhooks they set up are paused and open invitations they sent are cancelled."
      );
    }
  });

  it("stays short for a plain member without anything", () => {
    expect(removeWarning({ ...admin, role: "MEMBER", integrations: none })).toBe(
      "Remove Lea from @acct? They lose access to this account right away."
    );
  });

  it("names flows and AI addresses that keep sending, without blaming the person", () => {
    const text = removeWarning({
      ...admin,
      outsideAddresses: { flows: [flow("Webinar"), flow("Old", false, ["a.example.com", "b.example.com"])], aiHosts: ["ai.example.com"] },
    });
    expect(text).toContain('hooks.example.com ("Webinar")');
    expect(text).toContain('a.example.com ("Old" not active), b.example.com ("Old" not active)');
    expect(text).toContain("AI provider address saved in this account: ai.example.com");
    expect(text).toContain("OpenSetter does not change these. Check that every address is still yours.");
    const outside = text.slice(text.indexOf("Flows in this account"));
    expect(outside).not.toMatch(/Lea|they/i);
  });

  it("never hides a host behind flows that share another one", () => {
    const flows = [...["CRM 1", "CRM 2", "CRM 3", "CRM 4"].map((name) => flow(name)), flow("Welcome", true, ["other.example.net"])];
    const text = removeWarning({ ...admin, outsideAddresses: { flows, aiHosts: [] } });
    expect(text).toContain('hooks.example.com ("CRM 1", "CRM 2" and 2 more), other.example.net ("Welcome").');
  });

  it("says where to look when there are too many hosts", () => {
    const flows = Array.from({ length: 12 }, (_, i) => flow(`f${i}`, true, [`h${i}.example.com`]));
    const text = removeWarning({ ...admin, outsideAddresses: { flows, aiHosts: [] } });
    expect(text).toContain('h9.example.com ("f9") and 2 more.\nOpen Flows to see the rest.');
  });

  it("keeps long flow names short and on one line", () => {
    const text = demoteWarning({ ...admin, outsideAddresses: { flows: [flow(`x\n\n${"y".repeat(200)}`)], aiHosts: [] } });
    expect(text).not.toContain("x\n");
    expect(text).not.toContain("y".repeat(61));
  });
});
