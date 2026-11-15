"use client";

/**
 * Top Bar
 *
 * Wayfinding for every app screen: the page title (the page's h1), the
 * account switcher (one OpenSetter account per Instagram account), and
 * the theme switch. It is translucent
 * chrome over the scroll container: clear at rest, material plus a soft
 * scroll-edge fade once content passes under it (see .app-topbar).
 */

import { usePathname } from "next/navigation";
import AccountSwitcher from "@/components/account-switcher";
import ThemeToggle from "@/components/theme-toggle";
import type { WorkspaceSummary } from "@/lib/workspace-summary";
import { SidebarIcon } from "@/components/nav-icons";

const pageTitles: Record<string, string> = {
  "/dashboard": "Dashboard",
  "/overview": "Overview",
  "/inbox": "Inbox",
  "/contacts": "Contacts",
  "/ai-setter": "AI Setter",
  "/campaigns/import": "Import Classic Campaigns",
  "/campaigns": "Flows",
  "/campaigns/new": "Flows",
  "/automations": "Flows",
  "/automations/new": "Flows",
  "/flows/new": "New Flow",
  "/logs": "DM Logs",
  "/settings": "Settings",
  "/diagnostics": "Diagnostics",
  "/flows": "Flows",
};

interface TopBarProps {
  onMenuClick: () => void;
  menuOpen: boolean;
  scrolled: boolean;
  instagramAccountCount: number;
  workspaces: WorkspaceSummary[];
  activeWorkspaceId: string;
  canAddAccounts: boolean;
}

export default function TopBar({
  onMenuClick,
  menuOpen,
  scrolled,
  instagramAccountCount,
  workspaces,
  activeWorkspaceId,
  canAddAccounts,
}: TopBarProps) {
  const pathname = usePathname();
  const title =
    pageTitles[pathname] ??
    (pathname.startsWith("/campaigns/")
      ? "Comment Stats"
      : pathname.startsWith("/flows/")
        ? "Flow"
        : "Dashboard");

  return (
    <header
      className="app-topbar pt-[env(safe-area-inset-top)]"
      data-scrolled={scrolled ? "true" : "false"}
    >
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 lg:h-16 lg:px-8">
        <div className="flex min-w-0 items-center gap-1">
          <button
            type="button"
            onClick={onMenuClick}
            aria-label="Open menu"
            aria-controls="app-sidebar"
            aria-expanded={menuOpen}
            className="press -ml-2.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground hover:bg-fill lg:hidden"
          >
            <SidebarIcon size={22} />
          </button>
          <h1 className="truncate text-[1.0625rem] font-semibold tracking-[-0.012em] text-foreground lg:text-xl lg:font-bold">
            {title}
          </h1>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {instagramAccountCount > 1 && (
            // Accounts from before the one-Instagram-per-account rule keep working.
            <p className="hidden text-footnote text-muted md:block" title="Connected Instagram accounts">
              {instagramAccountCount} Instagram accounts
            </p>
          )}
          {instagramAccountCount === 0 && (
            <a href="/api/instagram/connect" className="btn btn-primary btn-sm">
              <span>
                Connect<span className="hidden sm:inline"> Instagram</span>
              </span>
            </a>
          )}
          <AccountSwitcher
            workspaces={workspaces}
            activeWorkspaceId={activeWorkspaceId}
            canAddAccounts={canAddAccounts}
          />
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
