import Link from "next/link";
import { notFound } from "next/navigation";
import { deletePerson, savePersonField } from "@/lib/actions";
import { likelyDuplicates, personFootprint } from "@/lib/book";
import { getPerson } from "@/lib/db/queries";
import { requireWorkspace } from "@/lib/session";
import { DuplicateNotice, NextPanel, NoteComposer, RecordFrame, RelatedLinks, Timeline, counted } from "@/components/record";
import { InlineField } from "@/components/inline-field";
import { DeleteRecord } from "@/components/delete-record";
import { formatWhen } from "@/lib/format";
import { kickerClass } from "@/components/ui";

export default async function PersonPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const { workspace } = await requireWorkspace();
  const { id } = await params;
  const { notice } = await searchParams;
  const record = await getPerson(workspace.id, id);
  if (!record) notFound();

  const { person, organization } = record;
  const [duplicates, footprint] = await Promise.all([likelyDuplicates(workspace.id, "person", person.id), personFootprint(workspace.id, person.id)]);
  const field = { save: savePersonField, recordId: person.id, mergeBase: `/people/${person.id}/merge` };

  return (
    <RecordFrame
      kicker="Person"
      title={person.name}
      quiet={record.quiet}
      banner={
        notice === "merged" || duplicates.length ? (
          <>
            {notice === "merged" ? (
              <p role="status" className="mb-4 text-sm">
                Merged. Everything from the duplicate now shows here.
              </p>
            ) : null}
            <DuplicateNotice kind="people" recordId={person.id} duplicates={duplicates} />
          </>
        ) : null
      }
      identity={
        <div className="space-y-3">
          <p className={kickerClass}>Last touch · {record.lastTouch ? formatWhen(record.lastTouch) : "none yet"}</p>
          <InlineField {...field} field="name" label="Name" value={person.name} required />
          <InlineField {...field} field="title" label="Title" value={person.title ?? ""} placeholder="Owner" />
          <InlineField {...field} field="email" label="Email" type="email" value={person.email ?? ""} placeholder="ada@example.com" />
          <InlineField {...field} field="phone" label="Phone" type="tel" value={person.phone ?? ""} placeholder="604 555 0100" />
          <InlineField
            {...field}
            field="organizationId"
            label="Organization"
            type="select"
            value={person.organizationId ?? ""}
            options={[{ value: "", label: "None" }, ...record.organizations.map((choice) => ({ value: choice.id, label: choice.name }))]}
          />
          <RelatedLinks
            label="Organization"
            items={
              organization
                ? [{ href: `/organizations/${organization.id}`, title: organization.name, meta: organization.domain ?? undefined }]
                : []
            }
          />
          <RelatedLinks
            label="Cards"
            items={record.cards.map((card) => ({ href: card.href, title: card.title, meta: card.stageName }))}
          />
          <div className="space-y-2 border-t border-line pt-4">
            <Link href={`/people/${person.id}/merge`} className="block text-sm text-muted underline-offset-2 hover:text-lacquer hover:underline">
              Merge a duplicate into this person
            </Link>
            <DeleteRecord
              action={deletePerson}
              id={person.id}
              label="Delete this person"
              goes={[
                counted(footprint?.notes ?? 0, "note on them", "notes on them"),
                counted(footprint?.nextSteps ?? 0, "open next step", "open next steps"),
              ].filter(Boolean)}
              stays={[
                footprint?.cards ? `${counted(footprint.cards, "card", "cards")}, with no contact` : "",
                footprint?.messages ? `${counted(footprint.messages, "letter", "letters")} in Mail` : "",
                "notes written on cards and organizations",
              ].filter(Boolean)}
            />
          </div>
        </div>
      }
      timeline={
        <>
          <Timeline items={record.timeline} />
          <NoteComposer hidden={{ personId: person.id }} />
        </>
      }
      next={<NextPanel action={record.next} hidden={{ personId: person.id }} />}
    />
  );
}
