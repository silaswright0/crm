import { notFound } from "next/navigation";
import { mergePeople } from "@/lib/actions";
import { likelyDuplicates, personFootprint } from "@/lib/book";
import { organizationChoices, peopleChoices } from "@/lib/db/queries";
import { db } from "@/lib/db";
import { people } from "@/lib/db/schema";
import { isRecordId } from "@/lib/ids";
import { requireWorkspace } from "@/lib/session";
import { and, eq } from "drizzle-orm";
import { MergeForm, MergePicker } from "@/components/merge-form";
import { counted } from "@/components/record";
import { PageHeader } from "@/components/ui";

const ERRORS: Record<string, string> = {
  invalid: "Check the email address and that a name is kept.",
  missing: "One of the two is no longer on this book. Choose again.",
};

async function personRow(workspaceId: string, id: string) {
  if (!isRecordId(id)) return null;
  const [row] = await db.select().from(people).where(and(eq(people.id, id), eq(people.workspaceId, workspaceId)));
  return row ?? null;
}

async function summary(workspaceId: string, person: { id: string; email: string | null }) {
  const footprint = await personFootprint(workspaceId, person.id);
  const parts = [
    person.email ?? "",
    counted(footprint?.cards ?? 0, "card", "cards"),
    counted(footprint?.messages ?? 0, "letter", "letters"),
  ].filter(Boolean);
  return parts.join(" · ") || "No email, cards or letters";
}

export default async function MergePersonPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ with?: string; error?: string; keep?: string }>;
}) {
  const { workspace } = await requireWorkspace();
  const { id } = await params;
  const query = await searchParams;
  const self = await personRow(workspace.id, id);
  if (!self) notFound();
  const other = query.with && query.with !== self.id ? await personRow(workspace.id, query.with) : null;

  if (!other) {
    const [candidates, likely] = await Promise.all([peopleChoices(workspace.id), likelyDuplicates(workspace.id, "person", self.id)]);
    return (
      <div className="max-w-xl">
        <PageHeader title="Merge people" lede="Two records for the same person? Merge them into one. Cards, notes, next steps and letters all come along." />
        {query.error && ERRORS[query.error] ? <p className="mb-6 text-sm text-lacquer">{ERRORS[query.error]}</p> : null}
        <MergePicker base={`/people/${self.id}/merge`} thisName={self.name} candidates={candidates.filter((row) => row.id !== self.id)} likely={likely} />
      </div>
    );
  }

  const organizations = await organizationChoices(workspace.id);
  const orgName = (orgId: string | null) => (orgId ? (organizations.find((row) => row.id === orgId)?.name ?? "") : "");
  const [selfSummary, otherSummary] = await Promise.all([summary(workspace.id, self), summary(workspace.id, other)]);

  return (
    <div className="max-w-2xl">
      <PageHeader title="Merge people" lede={`${self.name} and ${other.name} become one record. Everything on either one ends up on the record that stays.`} />
      {query.error && ERRORS[query.error] ? <p className="mb-6 text-sm text-lacquer">{ERRORS[query.error]}</p> : null}
      <MergeForm
        action={mergePeople}
        backHref={`/people/${self.id}`}
        self={{ id: self.id, name: self.name, summary: selfSummary }}
        other={{ id: other.id, name: other.name, summary: otherSummary }}
        defaultKeep={query.keep === "other" ? "other" : "this"}
        fields={[
          { name: "name", label: "Name", thisValue: self.name, otherValue: other.name },
          { name: "email", label: "Email", thisValue: (self.email ?? "").toLowerCase(), otherValue: (other.email ?? "").toLowerCase() },
          { name: "phone", label: "Phone", thisValue: self.phone ?? "", otherValue: other.phone ?? "" },
          { name: "title", label: "Title", thisValue: self.title ?? "", otherValue: other.title ?? "" },
          {
            name: "organizationId",
            label: "Organization",
            thisValue: self.organizationId ?? "",
            otherValue: other.organizationId ?? "",
            thisShown: orgName(self.organizationId),
            otherShown: orgName(other.organizationId),
          },
        ]}
      />
    </div>
  );
}
