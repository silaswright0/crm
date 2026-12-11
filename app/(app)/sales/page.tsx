import { getBoard } from "@/lib/db/queries";
import { requireWorkspace } from "@/lib/session";
import { Board } from "@/components/board";
import { CardTable } from "@/components/card-table";
import { ColumnNotice, ColumnShelf } from "@/components/columns";
import Link from "next/link";
import { PageHeader, ViewToggle, ghostClass } from "@/components/ui";

export default async function SalesPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; column?: string }>;
}) {
  const { workspace } = await requireWorkspace();
  const params = await searchParams;
  const view = params.view === "list" ? "list" : "board";
  const board = await getBoard(workspace.id, "sales");

  return (
    <div>
      <PageHeader title="Sales" lede="Move a card when the conversation moves.">
        <div className="flex flex-wrap items-center gap-3">
          <ViewToggle base="/sales" view={view} />
          <Link href="/import?board=sales" className={ghostClass}>
            Import
          </Link>
        </div>
      </PageHeader>
      <ColumnNotice column={params.column} />
      {view === "list" ? (
        <>
          <ColumnShelf kind="sales" stages={board.stages} />
          <CardTable kind="sales" stages={board.stages} cards={board.cards} />
        </>
      ) : (
        <Board kind="sales" stages={board.stages} cards={board.cards} />
      )}
    </div>
  );
}
