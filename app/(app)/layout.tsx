import { Shell } from "@/components/shell";
import { VerifyBanner } from "@/components/verify-banner";
import { isVerified } from "@/lib/email-verification";
import { helpLinks } from "@/lib/help";
import { planSwitchAllowed } from "@/lib/runtime";
import { requireWorkspace } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { workspace, user } = await requireWorkspace();

  return (
    <Shell
      workspaceName={workspace.name}
      plan={workspace.plan}
      userName={user.name}
      showPreview={planSwitchAllowed()}
      help={helpLinks()}
    >
      {isVerified(user) ? null : <VerifyBanner email={user.email} />}
      {children}
    </Shell>
  );
}
