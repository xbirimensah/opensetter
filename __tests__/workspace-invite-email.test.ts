import { describe, expect, it, vi } from "vitest";
import { buildInviteEmail, sendInviteEmail } from "@/lib/workspace-invite-email";

const invite = {
  to: "zara@example.com",
  accountName: "@zara<script>",
  role: "ADMIN" as const,
  inviteUrl: "https://app.test/invite/tok",
  invitedBy: "Obiri",
};

describe("invite email", () => {
  it("escapes the account name in HTML and carries the link", () => {
    const { subject, html, text } = buildInviteEmail(invite);
    expect(subject).toContain("@zara<script>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(text).toContain("https://app.test/invite/tok");
    expect(text).toContain("as admin");
  });

  it("skips sending without a Resend key", async () => {
    const fetchImpl = vi.fn();
    expect(await sendInviteEmail(invite, {}, fetchImpl as never)).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("sends through Resend with the sign-in sender", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const sent = await sendInviteEmail(invite, { RESEND_API_KEY: "re_x", EMAIL_FROM: "OpenSetter <login@m.test>" }, fetchImpl as never);
    expect(sent).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(JSON.parse(String(init.body))).toMatchObject({ from: "OpenSetter <login@m.test>", to: ["zara@example.com"] });
  });

  it("reports failure instead of throwing, and never logs the key", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => {
      throw new Error("boom re_secret");
    });
    expect(await sendInviteEmail(invite, { RESEND_API_KEY: "re_secret" }, fetchImpl as never)).toBe(false);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("re_secret");
    warn.mockRestore();
  });
});
