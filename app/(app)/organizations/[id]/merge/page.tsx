import { notFound } from "next/navigation";
import { mergeOrganizations } from "@/lib/actions";
import { likelyDuplicates, organizationFootprint } from "@/lib/book";
import { organizationChoices } from "@/lib/db/queries";
import { db } from "@/lib/db";
import { organizations } from "@/lib/db/schema";
import { isRecordId } from "@/lib/ids";
import { requireWorkspace } from "@/lib/session";
import { and, eq } from "drizzle-orm";
import { MergeForm, MergePicker } from "@/components/merge-form";
import { counted } from "@/components/record";
import { PageHeader } from "@/components/ui";

const ERRORS: Record<string, string> = {
  invalid: "Check the domain (like example.com) and that a name is kept.",
  missing: "One of the two is no longer on this book. Choose again.",
};

async function organizationRow(workspaceId: string, id: string) {
  if (!isRecordId(id)) return null;
  const [row] = await db
    .select()
    .from(organizations)
    .where(and(eq(organizations.id, id), eq(organizations.workspaceId, workspaceId)));
  return row ?? null;
}

async function summary(workspaceId: string, organization: { id: string; domain: string | null }) {
  const footprint = await organizationFootprint(workspaceId, organization.id);
  const parts = [
    organization.domain ?? "",
    counted(footprint?.cards ?? 0, "card", "cards"),
    counted(footprint?.people ?? 0, "person", "people"),
  ].filter(Boolean);
  return parts.join(" · ") || "No domain, cards or people";
}

export default async function MergeOrganizationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ with?: string; error?: string; keep?: string }>;
}) {
  const { workspace } = await requireWorkspace();
  const { id } = await params;
  const query = await searchParams;
  const self = await organizationRow(workspace.id, id);
  if (!self) notFound();
  const other = query.with && query.with !== self.id ? await organizationRow(workspace.id, query.with) : null;
  const keepOther = query.keep === "other";

  if (!other) {
    const [candidates, likely] = await Promise.all([organizationChoices(workspace.id), likelyDuplicates(workspace.id, "organization", self.id)]);
    return (
      <div className="max-w-xl">
        <PageHeader
          title="Merge organizations"
          lede="Two records for the same organization? Merge them into one. Cards, people, notes and next steps all come along."
        />
        {query.error && ERRORS[query.error] ? <p className="mb-6 text-sm text-lacquer">{ERRORS[query.error]}</p> : null}
        <MergePicker
          base={`/organizations/${self.id}/merge`}
          keepOther={keepOther}
          thisName={self.name}
          candidates={candidates.filter((row) => row.id !== self.id)}
          likely={likely}
        />
      </div>
    );
  }

  const [selfSummary, otherSummary] = await Promise.all([summary(workspace.id, self), summary(workspace.id, other)]);

  return (
    <div className="max-w-2xl">
      <PageHeader title="Merge organizations" lede={`${self.name} and ${other.name} become one record. Everything on either one ends up on the record that stays.`} />
      {query.error && ERRORS[query.error] ? <p className="mb-6 text-sm text-lacquer">{ERRORS[query.error]}</p> : null}
      <MergeForm
        action={mergeOrganizations}
        backHref={`/organizations/${self.id}`}
        self={{ id: self.id, name: self.name, summary: selfSummary }}
        other={{ id: other.id, name: other.name, summary: otherSummary }}
        defaultKeep={keepOther ? "other" : "this"}
        fields={[
          { name: "name", label: "Name", thisValue: self.name, otherValue: other.name },
          { name: "domain", label: "Domain", thisValue: (self.domain ?? "").toLowerCase(), otherValue: (other.domain ?? "").toLowerCase() },
          { name: "industry", label: "Industry", thisValue: self.industry ?? "", otherValue: other.industry ?? "" },
        ]}
      />
    </div>
  );
}
