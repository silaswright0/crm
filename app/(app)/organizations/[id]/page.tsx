import Link from "next/link";
import { notFound } from "next/navigation";
import { createPerson, deleteOrganization, saveOrganizationField } from "@/lib/actions";
import { likelyDuplicates, organizationFootprint } from "@/lib/book";
import { getOrganization } from "@/lib/db/queries";
import { organizationDomain } from "@/lib/format";
import { requireWorkspace } from "@/lib/session";
import { DuplicateNotice, NextPanel, NoteComposer, RecordFrame, RelatedLinks, Timeline, counted } from "@/components/record";
import { InlineField } from "@/components/inline-field";
import { DeleteRecord } from "@/components/delete-record";
import { fieldClass, ghostClass, labelClass } from "@/components/ui";

export default async function OrganizationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string; error?: string }>;
}) {
  const { workspace } = await requireWorkspace();
  const { id } = await params;
  const { notice, error } = await searchParams;
  const record = await getOrganization(workspace.id, id);
  if (!record) notFound();

  const { organization } = record;
  // Re-checked here too: a domain saved before validation existed stays in the field but is never linked.
  const domain = organizationDomain(organization.domain);
  const [duplicates, footprint] = await Promise.all([
    likelyDuplicates(workspace.id, "organization", organization.id),
    organizationFootprint(workspace.id, organization.id),
  ]);
  const field = { save: saveOrganizationField, recordId: organization.id, mergeBase: `/organizations/${organization.id}/merge` };
  const mergeHref = `/organizations/${organization.id}/merge`;

  return (
    <RecordFrame
      kicker="Organization"
      title={organization.name}
      quiet={record.quiet}
      banner={
        notice === "merged" || error === "busy" || duplicates.length ? (
          <>
            {notice === "merged" ? (
              <p role="status" className="mb-4 text-sm">
                Merged. Everything from the duplicate now shows here.
              </p>
            ) : null}
            {error === "busy" ? (
              <p role="alert" className="mb-4 text-sm text-lacquer">
                Cards still belong to this organization, so it was not deleted.
              </p>
            ) : null}
            <DuplicateNotice kind="organizations" recordId={organization.id} duplicates={duplicates} />
          </>
        ) : null
      }
      identity={
        <div className="space-y-3">
          <InlineField {...field} field="name" label="Name" value={organization.name} required />
          <InlineField {...field} field="domain" label="Domain" value={organization.domain ?? ""} placeholder="example.com" />
          <InlineField {...field} field="industry" label="Industry" value={organization.industry ?? ""} placeholder="Bakery" />
          {domain ? (
            <a href={`https://${domain}`} className="block text-sm text-lacquer" rel="noreferrer">
              {domain}
            </a>
          ) : null}
          <div className="mt-5">
            <p className={labelClass}>People</p>
            {record.members.length === 0 ? <p className="text-sm text-muted">No one yet.</p> : null}
            <ul className="space-y-2">
              {record.members.map((member) => (
                <li key={member.id}>
                  <Link href={`/people/${member.id}`} className="text-sm hover:text-lacquer">
                    {member.name}
                    {member.title ? <span className="text-muted"> · {member.title}</span> : null}
                  </Link>
                </li>
              ))}
            </ul>
            <details className="mt-3">
              <summary className="cursor-pointer text-sm text-muted hover:text-lacquer">Add a person here</summary>
              <form action={createPerson} className="mt-2 space-y-2">
                <input type="hidden" name="organizationId" value={organization.id} />
                <input name="name" required placeholder="Name" aria-label="Name" className={fieldClass} />
                <input name="email" type="email" placeholder="Email" aria-label="Email" className={fieldClass} />
                <button type="submit" className={ghostClass}>
                  Add
                </button>
              </form>
            </details>
          </div>
          <RelatedLinks
            label="Cards"
            items={record.cards.map((card) => ({ href: card.href, title: card.title, meta: card.stageName }))}
          />
          <div className="space-y-2 border-t border-line pt-4">
            <Link href={mergeHref} className="block text-sm text-muted underline-offset-2 hover:text-lacquer hover:underline">
              Merge a duplicate into this organization
            </Link>
            {footprint?.cards ? (
              <p className="text-sm leading-6 text-muted">
                To delete this organization, first{" "}
                <Link href={`${mergeHref}?keep=other`} className="underline underline-offset-2 hover:text-lacquer">
                  merge it into another
                </Link>
                . Every card needs an organization, and {counted(footprint.cards, "card belongs", "cards belong")} to this one.
              </p>
            ) : (
              <DeleteRecord
                action={deleteOrganization}
                id={organization.id}
                label="Delete this organization"
                goes={[
                  counted(footprint?.notes ?? 0, "note on it", "notes on it"),
                  counted(footprint?.nextSteps ?? 0, "open next step", "open next steps"),
                ].filter(Boolean)}
                stays={[footprint?.people ? `${counted(footprint.people, "person", "people")}, with no organization` : "", "notes written on people"].filter(Boolean)}
              />
            )}
          </div>
        </div>
      }
      timeline={
        <>
          <Timeline items={record.timeline} />
          <NoteComposer hidden={{ organizationId: organization.id }} />
        </>
      }
      next={<NextPanel action={record.next} hidden={{ organizationId: organization.id }} />}
    />
  );
}
