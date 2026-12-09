import Link from "next/link";
import { requireWorkspace } from "@/lib/session";
import { Importer } from "@/components/importer";
import { PageHeader } from "@/components/ui";
import { ImportHelp } from "@/components/help-menu";
import { helpLinks } from "@/lib/help";

export const metadata = { title: "Import people" };

export default async function ImportPeoplePage() {
  await requireWorkspace();
  return (
    <div>
      <PageHeader title="Import people" lede="Bring in contacts from a spreadsheet, another CRM, or your phone. Nothing is saved until you press Import.">
        <Link href="/people" className="text-sm text-muted hover:text-ink">
          ← People
        </Link>
      </PageHeader>
      <ImportHelp consultUrl={helpLinks().consultUrl} />
      <Importer kind="people" />
    </div>
  );
}
