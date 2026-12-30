import type { Metadata, Viewport } from "next";
import LegalShell from "@/components/legal-shell";
import { siteViewport } from "@/components/public-site-links";

export const metadata: Metadata = {
  title: "Data Deletion - OpenSetter",
  description:
    "How OpenSetter customers can disconnect Instagram and request account or campaign data deletion.",
};

export const viewport: Viewport = siteViewport;

export default function DataDeletionPage() {
  return (
    <LegalShell
      title="Data Deletion"
      description="Use this page for Meta App Review and customer requests about removing OpenSetter account, workspace, Instagram, and campaign data."
      updatedAt="December 30, 2026"
    >
      <section>
        <h2 className="text-xl font-bold text-white">Disconnect Instagram</h2>
        <p className="mt-3">
          Sign in, open Settings, and select Disconnect. This erases the stored
          Instagram access token and stops all automatic replies. Flows, chats
          and contacts stay, so the account can be reconnected later.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-bold text-white">Delete Instagram Data</h2>
        <p className="mt-3">
          In the same place, open &quot;Delete all data of this account&quot; and type the
          Instagram username. This permanently deletes the flows, chats,
          contacts, settings, statistics and received events stored for that Instagram account.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-bold text-white">Delete Workspace Data</h2>
        <p className="mt-3">
          To delete workspace, campaign, log, webhook, billing reference, and
          operational diagnostic data, contact support from the email address
          used to sign in. Include the workspace name and the Instagram username
          connected to the workspace.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-bold text-white">Verification</h2>
        <p className="mt-3">
          We may ask you to verify control of the email address or connected
          business account before deleting data. Deletion requests are processed
          as quickly as practical unless retention is required for legal,
          billing, fraud prevention, or security reasons.
        </p>
      </section>
    </LegalShell>
  );
}
