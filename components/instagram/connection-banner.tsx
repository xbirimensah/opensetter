"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { AlertIcon } from "@/components/nav-icons";

/** On every page while an Instagram account does not work. Settings shows the details itself. */
export function ConnectionBanner({ messages }: { messages: string[] }) {
  const pathname = usePathname();
  if (messages.length === 0 || pathname === "/settings") return null;
  return (
    <div role="alert" className="mb-6 flex gap-3 rounded-2xl border border-warning/30 bg-warning/10 p-4 text-sm">
      <AlertIcon size={20} className="mt-px shrink-0 text-warning" />
      <div className="min-w-0 flex-1 space-y-1 text-foreground">
        {messages.map((message) => (
          <p key={message}>{message}</p>
        ))}
        <Link href="/settings#instagram" className="inline-block font-medium text-accent hover:underline">
          Open the Instagram connection
        </Link>
      </div>
    </div>
  );
}
