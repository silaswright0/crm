import Link from "next/link";
import { requireWorkspace } from "@/lib/session";
import { Importer } from "@/components/importer";
import { PageHeader } from "@/components/ui";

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
      <Importer kind="people" />
    </div>
  );
}
