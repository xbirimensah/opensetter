"use client";

/**
 * Unread inbox threads in the active account, for the Inbox badge in the
 * sidebar and the mobile tab bar. Polls, refreshes when the tab comes
 * back into view, and right away when the inbox marks a thread read or
 * unread (INBOX_READ_EVENT).
 */

import { useCallback, useEffect, useState } from "react";
import type { InboxUnreadCountResponse } from "@/lib/inbox/types";

/** Fired by the inbox after it changed a thread's read state. */
export const INBOX_READ_EVENT = "opensetter:inbox-read";

const POLL_MS = 20_000;

export function notifyInboxReadChanged() {
  window.dispatchEvent(new Event(INBOX_READ_EVENT));
}

export function useInboxUnreadCount(): number {
  const [count, setCount] = useState(0);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/inbox/unread-count", { cache: "no-store" });
      const payload = await res.json();
      if (payload.success) setCount((payload.data as InboxUnreadCountResponse).count);
    } catch {
      // Keep the last count; the next poll corrects it.
    }
  }, []);

  useEffect(() => {
    // Initial fetch, then the same poll the inbox list uses.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const onChange = () => void refresh();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(INBOX_READ_EVENT, onChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(INBOX_READ_EVENT, onChange);
    };
  }, [refresh]);

  return count;
}
