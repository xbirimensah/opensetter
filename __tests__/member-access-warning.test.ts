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
    expect(text).toContain('"Webinar" (hooks.example.com)');
    expect(text).toContain('"Old" (not active, a.example.com, b.example.com)');
    expect(text).toContain("AI provider address: ai.example.com");
    expect(text).toContain("OpenSetter does not change these. Check that every address is still yours.");
    const outside = text.slice(text.indexOf("Flows in this account"));
    expect(outside).not.toMatch(/Lea|they/i);
  });

  it("keeps the list short and on one line per flow", () => {
    const flows = ["a", "b", "c", "d", "e"].map((name) => flow(name));
    const text = demoteWarning({ ...admin, outsideAddresses: { flows: [flow(`x\n\n${"y".repeat(200)}`), ...flows], aiHosts: [] } });
    expect(text).toContain("and 3 more");
    expect(text).not.toContain('"c"');
    expect(text).not.toContain("x\n");
    expect(text).not.toContain("y".repeat(61));
  });
});
