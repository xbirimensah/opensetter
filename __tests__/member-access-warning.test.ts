import { describe, expect, it } from "vitest";
import { demoteWarning, removeWarning } from "@/lib/member-access-warning";

describe("warning before someone loses access", () => {
  const admin = { display: "Lea", accountName: "@acct", role: "ADMIN" as const, integrations: { apiKeys: 2, webhooks: 1 } };

  it("names what stops working on removal and on demotion", () => {
    for (const text of [removeWarning(admin), demoteWarning(admin)]) {
      expect(text).toContain("2 API keys they created stop working");
      expect(text).toContain("1 webhook they set up is paused");
    }
  });

  it("still says so for an admin when nothing is known yet", () => {
    expect(removeWarning({ ...admin, integrations: undefined })).toContain("Any API keys they created here stop working");
    expect(demoteWarning({ ...admin, integrations: { apiKeys: 0, webhooks: 0 } })).toContain("Any API keys they created here stop working");
  });

  it("stays short for a plain member without integrations", () => {
    const text = removeWarning({ ...admin, role: "MEMBER", integrations: { apiKeys: 0, webhooks: 0 } });
    expect(text).toBe("Remove Lea from @acct? They lose access to this account right away.");
  });
});
