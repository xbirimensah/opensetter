/** Attempt limits against a real Redis; runs when REDIS_URL and the scratch database are set. */
import { randomUUID } from "crypto";
import { describe, expect, it } from "vitest";
import { registerAttempt } from "@/lib/login-throttle";

describe.skipIf(!process.env.REDIS_URL || !process.env.ISOLATION_DATABASE_URL)("invitation limits (redis)", () => {
  it("caps invitations to one address and leaves other workspaces alone", async () => {
    const [a, b] = [randomUUID(), randomUUID()];
    const invite = (workspace: string) => registerAttempt("invitation", { workspace, email: `${workspace}:x@example.com` });
    for (let i = 0; i < 5; i++) expect(await invite(a)).toBe(true);
    expect(await invite(a)).toBe(false);
    expect(await invite(b)).toBe(true);
  });

  it("caps invitations per workspace across addresses", async () => {
    const workspace = randomUUID();
    const results: boolean[] = [];
    for (let i = 0; i < 51; i++) {
      results.push(await registerAttempt("invitation", { workspace, email: `${workspace}:${i}@example.com` }));
    }
    expect(results.slice(0, 50).every(Boolean)).toBe(true);
    expect(results[50]).toBe(false);
  });
});
