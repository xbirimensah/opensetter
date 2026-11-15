import { redirect } from "next/navigation";
import DashboardShell from "@/components/dashboard-shell";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db/client";
import { isOperatorEmail } from "@/lib/ai-setter/operator";
import { listWorkspaceMemberships } from "@/lib/workspace";
import { getCurrentWorkspaceContext } from "@/lib/workspace-access";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();

  if (!session?.user?.id) {
    redirect("/login");
  }

  // The active account: the switcher's choice when the user is a member
  // of it, else their first. Everything below is scoped to it.
  const context = await getCurrentWorkspaceContext();
  if (!context) {
    redirect("/login");
  }

  const [instagramAccountCount, workspaces] = await Promise.all([
    prisma.instagramAccount.count({ where: { workspaceId: context.workspaceId } }),
    listWorkspaceMemberships(context.userId),
  ]);

  return (
    <DashboardShell
      workspaceName={context.workspace.name}
      instagramAccountCount={instagramAccountCount}
      workspaces={workspaces}
      activeWorkspaceId={context.workspaceId}
      canAddAccounts={isOperatorEmail(session.user.email)}
    >
      {children}
    </DashboardShell>
  );
}
