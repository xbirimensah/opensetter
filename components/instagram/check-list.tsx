"use client";

import { AlertIcon, CheckCircleIcon } from "@/components/nav-icons";
import type { CheckStatus, ConnectionCheck } from "@/lib/instagram/connection-report";

const LIVE_IDS = new Set<ConnectionCheck["id"]>(["liveComment", "liveMessage"]);

const STATUS: Record<CheckStatus, { label: string; tone: string }> = {
  ok: { label: "OK", tone: "text-success" },
  problem: { label: "Problem", tone: "text-error" },
  waiting: { label: "Waiting", tone: "text-warning" },
  unknown: { label: "Not checked", tone: "text-faint" },
};

function StatusMark({ status }: { status: CheckStatus }) {
  const { label, tone } = STATUS[status];
  return (
    <span className={`mt-px inline-flex h-5 w-5 shrink-0 items-center justify-center ${tone}`}>
      <span className="sr-only">{label}: </span>
      {status === "ok" && <CheckCircleIcon size={20} />}
      {status === "problem" && <AlertIcon size={20} />}
      {(status === "waiting" || status === "unknown") && (
        <span aria-hidden="true" className="h-3 w-3 rounded-full border-2 border-current" />
      )}
    </span>
  );
}

interface CheckListProps {
  checks: ConnectionCheck[];
  canManage: boolean;
  isBusy: boolean;
  isRepairing: boolean;
  onCheck: () => void;
  onRepair: () => void;
}

function FixButton({ check, isBusy, isRepairing, onCheck, onRepair }: Omit<CheckListProps, "checks" | "canManage"> & { check: ConnectionCheck }) {
  if (check.fix === "reconnect") {
    return (
      <a href="/api/instagram/connect" className="btn btn-primary btn-sm">
        Reconnect Instagram
      </a>
    );
  }
  if (check.fix === "repair") {
    return (
      <button type="button" onClick={onRepair} disabled={isBusy} className="btn btn-primary btn-sm">
        {isRepairing ? "Switching on…" : "Switch on notifications"}
      </button>
    );
  }
  // "Not checked" rows share the Check again button below the list.
  if (check.fix === "recheck" && check.status === "problem") {
    return (
      <button type="button" onClick={onCheck} disabled={isBusy} className="btn btn-primary btn-sm">
        Check again
      </button>
    );
  }
  return null;
}

function CheckRow(props: Omit<CheckListProps, "checks"> & { check: ConnectionCheck }) {
  const { check, canManage } = props;
  return (
    <li className="flex gap-3 py-2">
      <StatusMark status={check.status} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground">{check.title}</p>
        <p className="mt-0.5 text-footnote leading-relaxed text-muted">
          {check.detail}
          {check.at && ` ${new Date(check.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`}
        </p>
        {canManage && (
          <div className="mt-2 empty:hidden">
            <FixButton {...props} />
          </div>
        )}
      </div>
    </li>
  );
}

export function CheckList({ checks, ...props }: CheckListProps) {
  const live = checks.filter((check) => LIVE_IDS.has(check.id));
  const setup = checks.filter((check) => !LIVE_IDS.has(check.id));
  const isTestOpen = live.some((check) => check.status === "waiting");
  return (
    <div className="border-t border-border px-4 py-2 sm:px-5">
      <ul>
        {setup.map((check) => (
          <CheckRow key={check.id} check={check} {...props} />
        ))}
      </ul>
      <div className={isTestOpen ? "my-2 rounded-xl bg-fill px-3 py-2" : ""}>
        {isTestOpen && (
          <p className="pt-1 text-sm font-semibold text-foreground">
            Live test: this turns green by itself
          </p>
        )}
        <ul aria-live="polite">
          {live.map((check) => (
            <CheckRow key={check.id} check={check} {...props} />
          ))}
        </ul>
        {isTestOpen && (
          <details className="pb-1.5 text-footnote text-muted">
            <summary className="cursor-pointer font-medium text-foreground">Nothing arrives after two minutes?</summary>
            <ul className="mt-1.5 list-disc space-y-1 pl-5 leading-relaxed">
              <li>Your Instagram account must be public. Meta sends no comments from private accounts.</li>
              <li>Use a second Instagram account for the test, not the connected one.</li>
              <li>Reconnect once and leave every permission switched on.</li>
              <li>Still nothing? Tell the person who runs this OpenSetter. The Meta app may not be live or approved yet.</li>
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}
