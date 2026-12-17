import { eq, sql } from "drizzle-orm";
import { Importer } from "@/components/importer";
import { ImportHelp } from "@/components/help-menu";
import { RecentImports } from "@/components/import-history";
import { PageHeader } from "@/components/ui";
import { db } from "@/lib/db";
import { cards, pipelines, stages } from "@/lib/db/schema";
import { helpLinks } from "@/lib/help";
import { recentImports } from "@/lib/import-undo";
import { requireWorkspace } from "@/lib/session";

export const metadata = { title: "Import" };

type ImportProps = { searchParams: Promise<{ board?: string }> };

export default async function ImportPage({ searchParams }: ImportProps) {
  const { workspace } = await requireWorkspace();
  const { board } = await searchParams;
  const history = await recentImports(workspace.id);
  const stageOptions = await db
    .select({ id: stages.id, name: stages.name, kind: stages.kind, position: stages.position, board: pipelines.kind })
    .from(stages)
    .innerJoin(pipelines, eq(stages.pipelineId, pipelines.id))
    .where(eq(stages.workspaceId, workspace.id));
  const dealCounts = await db
    .select({ board: pipelines.kind, n: sql<number>`count(${cards.id})::int` })
    .from(pipelines)
    .leftJoin(cards, eq(cards.pipelineId, pipelines.id))
    .where(eq(pipelines.workspaceId, workspace.id))
    .groupBy(pipelines.kind);
  const boardDeals = { sales: 0, onboarding: 0, ...Object.fromEntries(dealCounts.map((row) => [row.board, row.n])) };
  return (
    <div>
      <PageHeader
        title="Import"
        lede="Bring in people, organizations, and deals from a spreadsheet, another CRM, or your phone, in one file or several. Nothing is saved until you press Import."
      />
      <ImportHelp consultUrl={helpLinks().consultUrl} />
      <RecentImports imports={history} />
      <Importer stages={stageOptions} boardDeals={boardDeals} board={board === "onboarding" ? "onboarding" : "sales"} />
    </div>
  );
}
