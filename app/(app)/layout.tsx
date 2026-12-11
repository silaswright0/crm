import { PRIVATE_ROBOTS } from "@/lib/site";
import { Shell } from "@/components/shell";
import { helpLinks } from "@/lib/help";
import { planSwitchAllowed } from "@/lib/runtime";
import { requireWorkspace } from "@/lib/session";

export const dynamic = "force-dynamic";
export const metadata = { robots: PRIVATE_ROBOTS };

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
      {children}
    </Shell>
  );
}
