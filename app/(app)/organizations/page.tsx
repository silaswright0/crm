import Link from "next/link";
import { createOrganization } from "@/lib/actions";
import { listOrganizations } from "@/lib/db/queries";
import { OrganizationsTable } from "@/components/record-tables";
import { requireWorkspace } from "@/lib/session";
import { EmptyLine, FilterChips, PageHeader, buttonClass, ghostClass, fieldClass } from "@/components/ui";

export default async function OrganizationsPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; notice?: string }>;
}) {
  const { workspace } = await requireWorkspace();
  const params = await searchParams;
  const filter = params.filter === "quiet" ? "quiet" : "all";
  const organizations = (await listOrganizations(workspace.id)).filter((organization) => {
    if (filter === "quiet") return organization.quiet;
    return true;
  });

  return (
    <div>
      <PageHeader title="Organizations" lede="The shops, studios, and companies those people belong to.">
        <div className="flex flex-wrap items-center gap-3">
          <FilterChips base="/organizations" filter={filter} />
          <Link href="/import" className={ghostClass}>
            Import
          </Link>
        </div>
      </PageHeader>
      {params.notice === "deleted" ? (
        <p role="status" className="mb-6 text-sm">
          The organization was deleted.
        </p>
      ) : null}
      <form action={createOrganization} className="mb-6 flex flex-wrap items-end gap-2">
        <input name="name" required placeholder="Name" aria-label="Name" className={`${fieldClass} max-w-64`} />
        <input name="domain" placeholder="Domain" aria-label="Domain" className={`${fieldClass} max-w-56`} />
        <button type="submit" className={buttonClass}>
          Add
        </button>
      </form>
      {organizations.length === 0 ? (
        <EmptyLine>No organization matches. Add one, or clear the filter.</EmptyLine>
      ) : (
        <OrganizationsTable rows={organizations} />
      )}
    </div>
  );
}
