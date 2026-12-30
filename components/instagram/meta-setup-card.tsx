"use client";

import { useState } from "react";
import type { MetaSetup } from "@/components/instagram/types";

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2_000);
    } catch {
      // No clipboard access: the value is on screen and can be selected.
    }
  }
  return (
    <div className="flex items-start justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <dt className="text-footnote text-muted">{label}</dt>
        <dd className="mt-0.5 break-words font-mono text-footnote text-foreground">{value}</dd>
      </div>
      <button type="button" onClick={() => void copy()} className="btn btn-secondary btn-sm shrink-0" aria-label={`Copy ${label}`}>
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/** For the person who runs the server: what the Meta app dashboard needs. */
export function MetaSetupCard({ setup }: { setup: MetaSetup }) {
  return (
    <details className="panel mt-3 px-4 py-3.5 sm:px-5" open={setup.missingEnv.length > 0}>
      <summary className="cursor-pointer text-sm font-medium text-foreground">
        Meta app setup (only you see this)
      </summary>
      {setup.missingEnv.length > 0 && (
        <p className="mt-3 text-sm text-warning">
          Connecting does not work yet. Set these in the server environment and restart: {setup.missingEnv.join(", ")}
        </p>
      )}
      <p className="mt-2 text-footnote text-muted">
        Enter these values in the Meta app dashboard, exactly as shown. The steps are in docs/setup.md. This server uses {setup.login}.
      </p>
      <dl className="mt-1 divide-y divide-border">
        <CopyRow label="Redirect URL" value={setup.redirectUri} />
        <CopyRow label="Webhook callback URL" value={setup.webhookUrl} />
        <CopyRow label="Webhook fields" value={setup.webhookFields.join(", ")} />
        <CopyRow label="Permissions" value={setup.permissions.join(", ")} />
      </dl>
    </details>
  );
}
