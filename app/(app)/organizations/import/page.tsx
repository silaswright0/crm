import Link from "next/link";
import { requireWorkspace } from "@/lib/session";
import { Importer } from "@/components/importer";
import { PageHeader } from "@/components/ui";
import { ImportHelp } from "@/components/help-menu";
import { helpLinks } from "@/lib/help";

export const metadata = { title: "Import organizations" };

export default async function ImportOrganizationsPage() {
  await requireWorkspace();
  return (
    <div>
      <PageHeader title="Import organizations" lede="Bring in companies from a spreadsheet or another CRM. Nothing is saved until you press Import.">
        <Link href="/organizations" className="text-sm text-muted hover:text-ink">
          ← Organizations
        </Link>
      </PageHeader>
      <ImportHelp consultUrl={helpLinks().consultUrl} />
      <Importer kind="organizations" />
    </div>
  );
}
