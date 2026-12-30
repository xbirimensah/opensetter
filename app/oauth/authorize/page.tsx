import type { Metadata } from "next";
import { redirect } from "next/navigation";
import ConnectConsentForm from "@/components/connect-consent-form";
import { auth } from "@/lib/auth";
import { readActiveWorkspaceCookie } from "@/lib/active-workspace";
import { parseAuthorizeRequest } from "@/lib/oauth/authorize";
import { isLoopbackUrl } from "@/lib/oauth/config";
import { listWorkspaceMemberships } from "@/lib/workspace";
import { canManageWorkspace } from "@/lib/workspace-access";

export const metadata: Metadata = {
  title: "Connect an app - OpenSetter",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

type AuthorizePageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** The original query, repeated parameters included, so the check can refuse them. */
function toQuery(params: Record<string, string | string[] | undefined>): URLSearchParams {
  return new URLSearchParams(
    Object.entries(params).flatMap(([key, value]) =>
      (Array.isArray(value) ? value : [value]).flatMap((item) => (item === undefined ? [] : [[key, item]]))
    )
  );
}

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="min-h-dvh bg-background text-foreground">
      <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-5 py-12">
        <p className="mb-8 self-center text-[1.0625rem] font-bold tracking-[-0.02em] text-foreground">OpenSetter</p>
        <section className="panel p-6 sm:p-8">
          <h1 className="text-title-1 font-bold text-foreground">{title}</h1>
          {children}
        </section>
      </div>
    </main>
  );
}

/** Consent page of the MCP sign-in: which app, which account, what it may do. */
export default async function AuthorizePage({ searchParams }: AuthorizePageProps) {
  const query = toQuery(await searchParams);
  const checked = await parseAuthorizeRequest(query);
  if (!checked.ok) {
    if ("redirectTo" in checked) redirect(checked.redirectTo);
    return (
      <Shell title="This did not work">
        <p role="alert" className="mt-3 text-sm leading-relaxed text-muted">
          {checked.message}
        </p>
      </Shell>
    );
  }

  const session = await auth();
  if (!session?.user?.id) {
    redirect(`/login?${new URLSearchParams({ callbackUrl: `/oauth/authorize?${query.toString()}` })}`);
  }

  const [memberships, activeId] = await Promise.all([
    listWorkspaceMemberships(session.user.id),
    readActiveWorkspaceCookie(),
  ]);
  const accounts = memberships
    .filter((membership) => canManageWorkspace(membership.role))
    .map(({ id, name, instagramUsername }) => ({ id, name, instagramUsername }));

  const { client, redirectUri } = checked.request;
  const target = new URL(redirectUri);
  if (accounts.length === 0) {
    return (
      <Shell title={`Connect ${client.name}`}>
        <p role="alert" className="mt-3 text-sm leading-relaxed text-muted">
          Only owners and admins can connect an app. Ask the owner of your OpenSetter account to do it.
        </p>
      </Shell>
    );
  }
  return (
    <Shell title={`Connect ${client.name}`}>
      <p className="mt-3 text-sm leading-relaxed text-muted">
        {client.name} wants to work with your OpenSetter account. You are signed in as{" "}
        <span className="font-medium text-foreground">{session.user.email}</span>.
      </p>
      <ConnectConsentForm
        query={query.toString()}
        accounts={accounts}
        defaultAccountId={accounts.find((account) => account.id === activeId)?.id ?? accounts[0].id}
        returnHost={target.hostname}
        isLocalApp={isLoopbackUrl(target)}
      />
    </Shell>
  );
}
