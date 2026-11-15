"use client";

import { useSearchParams } from "next/navigation";
import { AlertIcon, CheckCircleIcon } from "@/components/nav-icons";

type Tone = "error" | "warning" | "success";

const TONE_CLASSES: Record<Tone, { box: string; title: string }> = {
  error: { box: "border-error/30 bg-error/10", title: "text-error" },
  warning: { box: "border-warning/30 bg-warning/10", title: "text-warning" },
  success: { box: "border-success/30 bg-success/10", title: "text-success" },
};

const MESSAGES: Record<string, { tone: Tone; title: string; detail: string }> = {
  denied: {
    tone: "warning",
    title: "Instagram connection cancelled",
    detail:
      "You declined the permission prompt on Instagram. Start again and accept all requested permissions.",
  },
  invalid: {
    tone: "error",
    title: "Instagram connection expired",
    detail:
      "The login link was missing or older than 10 minutes. Click Connect Instagram to start a fresh attempt.",
  },
  forbidden: {
    tone: "error",
    title: "Not permitted",
    detail:
      "Only owners and admins of this account can connect Instagram.",
  },
  meta_rejected: {
    tone: "error",
    title: "Meta did not allow this account",
    detail:
      "Until your Meta app passes App Review, only accounts with a role on the app can connect. In the Meta App Dashboard open App roles, then Roles, add the account's exact username under Instagram testers, then accept the invite in Instagram (Settings and activity, Apps and websites, Tester invites). The account must be a Business or Creator account. Then connect again.",
  },
  already_connected: {
    tone: "warning",
    title: "Account already connected",
    detail:
      "That Instagram account is already connected in another OpenSetter account. Switch to that account in the top bar, or disconnect it there first.",
  },
  one_per_account: {
    tone: "warning",
    title: "One Instagram account per account",
    detail:
      "This OpenSetter account already has its Instagram account. To manage another Instagram account, use Add account in the account switcher at the top.",
  },
};

export function InstagramConnectNotice() {
  const searchParams = useSearchParams();
  const status = searchParams.get("instagram");

  if (!status) return null;

  if (status === "misconfigured") {
    const missing = (searchParams.get("missing") ?? "")
      .split(",")
      .filter(Boolean);

    return (
      <Notice tone="error" title="Instagram app not configured">
        <p>
          Set{" "}
          {missing.length > 0
            ? "these environment variables"
            : "the required environment variables"}{" "}
          and restart the server:
        </p>
        {missing.length > 0 && (
          <ul className="mt-2 space-y-1">
            {missing.map((name) => (
              <li key={name} className="font-mono text-footnote text-foreground">
                {name}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2">
          See <span className="font-mono text-footnote text-foreground">docs/setup.md</span> for how to
          obtain each value. Note that{" "}
          <span className="font-mono text-footnote text-foreground">ENCRYPTION_KEY</span> must be a
          64-character hex string.
        </p>
      </Notice>
    );
  }

  if (status === "failed") {
    const reason = searchParams.get("reason");

    return (
      <Notice tone="error" title="Instagram connection failed">
        <p>
          Instagram accepted the login but the connection could not be
          completed. This is usually a mismatched redirect URI or an app that is
          missing the required permissions.
        </p>
        {reason && (
          <p className="mt-2 break-words font-mono text-footnote text-foreground">
            {reason}
          </p>
        )}
      </Notice>
    );
  }

  const known = MESSAGES[status];
  if (!known) return null;

  return (
    <Notice tone={known.tone} title={known.title}>
      <p>{known.detail}</p>
    </Notice>
  );
}

function Notice({
  tone,
  title,
  children,
}: {
  tone: Tone;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role={tone === "success" ? "status" : "alert"}
      className={`flex gap-3 rounded-2xl border p-4 text-sm ${TONE_CLASSES[tone].box}`}
    >
      {tone === "success" ? (
        <CheckCircleIcon size={20} className={`mt-px shrink-0 ${TONE_CLASSES[tone].title}`} />
      ) : (
        <AlertIcon size={20} className={`mt-px shrink-0 ${TONE_CLASSES[tone].title}`} />
      )}
      <div className="min-w-0">
        <p className={`font-semibold ${TONE_CLASSES[tone].title}`}>{title}</p>
        <div className="mt-1 leading-relaxed text-muted">{children}</div>
      </div>
    </div>
  );
}
