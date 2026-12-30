"use client";

import { useSearchParams } from "next/navigation";
import { AccountPicker } from "@/components/instagram/account-picker";
import { AlertIcon, CheckCircleIcon } from "@/components/nav-icons";
import { describePermissions } from "@/lib/instagram/connection-report";
import { REQUIRED_PERMISSIONS } from "@/lib/instagram/login-config";

type Tone = "error" | "warning" | "success";

const TONE_CLASSES: Record<Tone, { box: string; title: string }> = {
  error: { box: "border-error/30 bg-error/10", title: "text-error" },
  warning: { box: "border-warning/30 bg-warning/10", title: "text-warning" },
  success: { box: "border-success/30 bg-success/10", title: "text-success" },
};

interface NoticeText {
  tone: Tone;
  title: string;
  detail: string;
  canRetry?: boolean;
}

const MESSAGES: Record<string, NoticeText> = {
  connected: {
    tone: "success",
    title: "You are signed in. One short test is left.",
    detail: "Do the live test under Instagram connection. It shows that comments and messages really arrive.",
  },
  denied: {
    tone: "warning",
    title: "The login was cancelled",
    detail: "Nothing was changed. Start again when you are ready and confirm every step in the Meta window.",
    canRetry: true,
  },
  invalid: {
    tone: "error",
    title: "The login took too long",
    detail: "It is valid for ten minutes and only in the browser where it was started. Please start again.",
    canRetry: true,
  },
  forbidden: {
    tone: "error",
    title: "Not permitted",
    detail: "Only owners and admins of this account can connect Instagram.",
  },
  no_account: {
    tone: "warning",
    title: "No Instagram account was shared",
    detail:
      "Meta sent you back without an account. Start again and pick your Instagram account in the Meta window. If it is not in the list, it is probably a personal account: in the Instagram app open Settings and activity, Account type and tools, Switch to professional account.",
    canRetry: true,
  },
  not_professional: {
    tone: "warning",
    title: "This is a personal account",
    detail:
      "Meta only allows business and creator accounts. The switch is free: in the Instagram app open Settings and activity, Account type and tools, Switch to professional account. Then start again.",
    canRetry: true,
  },
  meta_rejected: {
    tone: "error",
    title: "Meta did not allow this account",
    detail:
      "The Meta app behind this OpenSetter may not be approved for your account yet. Tell the person who runs this OpenSetter. Until App Review is done, they have to add your username as an Instagram tester and you accept the invite in Instagram.",
    canRetry: true,
  },
  failed: {
    tone: "error",
    title: "The connection could not be completed",
    detail:
      "Meta accepted the login, but the last step failed. Please try once more. If it happens again, the reason is listed under Diagnostics.",
    canRetry: true,
  },
  misconfigured: {
    tone: "error",
    title: "Connecting is not set up yet",
    detail:
      "The person who runs this OpenSetter has to finish the Meta app setup first. They find the missing values in Settings under Meta app setup.",
  },
  already_connected: {
    tone: "warning",
    title: "This Instagram account belongs to another OpenSetter account",
    detail:
      "Switch to that account in the top bar and reconnect it there. To move it here, delete its data there first.",
  },
  one_per_account: {
    tone: "warning",
    title: "You picked a different Instagram account",
    detail:
      "This OpenSetter account already belongs to another Instagram account. Start again and pick that one, or use Add account in the account switcher for the new one.",
    canRetry: true,
  },
};

export function InstagramConnectNotice() {
  const searchParams = useSearchParams();
  const status = searchParams.get("instagram");

  if (status === "choose") return <AccountPicker login={searchParams.get("login") ?? ""} />;
  if (status === "missing_permissions") {
    // Only known names are shown: the address bar can contain anything.
    const missing = REQUIRED_PERMISSIONS.filter((name) => (searchParams.get("missing") ?? "").split(",").includes(name));
    return (
      <Notice tone="warning" title="A permission is missing" canRetry>
        <p>
          OpenSetter was not allowed to {describePermissions(missing) || "do everything it needs"}. Nothing was changed. Start again and leave every permission switched on.
        </p>
      </Notice>
    );
  }

  const known = status && Object.hasOwn(MESSAGES, status) ? MESSAGES[status] : null;
  if (!known) return null;
  return (
    <Notice tone={known.tone} title={known.title} canRetry={known.canRetry}>
      <p>{known.detail}</p>
    </Notice>
  );
}

function Notice({
  tone,
  title,
  canRetry = false,
  children,
}: {
  tone: Tone;
  title: string;
  canRetry?: boolean;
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
        {canRetry && (
          <a href="/api/instagram/connect" className="btn btn-primary btn-sm mt-3">
            Try again
          </a>
        )}
      </div>
    </div>
  );
}
