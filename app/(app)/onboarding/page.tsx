import { getBoard } from "@/lib/db/queries";
import { requireWorkspace } from "@/lib/session";
import { Board } from "@/components/board";
import { CardTable } from "@/components/card-table";
import { ColumnNotice, ColumnShelf } from "@/components/columns";
import Link from "next/link";
import { PageHeader, ViewToggle, ghostClass } from "@/components/ui";

export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; column?: string }>;
}) {
  const { workspace } = await requireWorkspace();
  const params = await searchParams;
  const view = params.view === "list" ? "list" : "board";
  const board = await getBoard(workspace.id, "onboarding");

  return (
    <div>
      <PageHeader title="Onboarding" lede="After the yes, the work of getting them steady.">
        <div className="flex flex-wrap items-center gap-3">
          <ViewToggle base="/onboarding" view={view} />
          <Link href="/import?board=onboarding" className={ghostClass}>
            Import
          </Link>
        </div>
      </PageHeader>
      <ColumnNotice column={params.column} />
      {view === "list" ? (
        <>
          <ColumnShelf kind="onboarding" stages={board.stages} />
          <CardTable kind="onboarding" stages={board.stages} cards={board.cards} />
        </>
      ) : (
        <Board kind="onboarding" stages={board.stages} cards={board.cards} />
      )}
    </div>
  );
}
