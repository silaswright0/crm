import Link from "next/link";
import { createPerson } from "@/lib/actions";
import { listPeople, organizationChoices } from "@/lib/db/queries";
import { PeopleTable } from "@/components/record-tables";
import { requireWorkspace } from "@/lib/session";
import { formatWhen } from "@/lib/format";
import { EmptyLine, FilterChips, PageHeader, buttonClass, ghostClass, fieldClass } from "@/components/ui";

export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string; notice?: string }>;
}) {
  const { workspace } = await requireWorkspace();
  const params = await searchParams;
  const filter = params.filter === "quiet" ? "quiet" : "all";
  const organizationList = await organizationChoices(workspace.id);
  const people = (await listPeople(workspace.id)).filter((person) => {
    if (filter === "quiet") return person.quiet;
    return true;
  });

  return (
    <div>
      <PageHeader title="People" lede="Everyone on the book, whether or not they have a card.">
        <div className="flex flex-wrap items-center gap-3">
          <FilterChips base="/people" filter={filter} />
          <Link href="/import" className={ghostClass}>
            Import
          </Link>
        </div>
      </PageHeader>
      {params.notice === "deleted" ? (
        <p role="status" className="mb-6 text-sm">
          The person was deleted.
        </p>
      ) : null}
      <form action={createPerson} className="mb-6 flex flex-wrap items-end gap-2">
        <input name="name" required placeholder="Name" aria-label="Name" className={`${fieldClass} max-w-56`} />
        <input name="email" type="email" placeholder="Email" aria-label="Email" className={`${fieldClass} max-w-64`} />
        <button type="submit" className={buttonClass}>
          Add
        </button>
      </form>
      {people.length === 0 ? (
        <EmptyLine>Nobody matches. Add the first name, or clear the filter.</EmptyLine>
      ) : (
        <PeopleTable
          organizations={organizationList}
          rows={people.map((person) => ({ ...person, lastTouch: person.lastTouch ? formatWhen(person.lastTouch) : null }))}
        />
      )}
    </div>
  );
}
