"use client";

import { startTransition, useOptimistic, useState } from "react";
import { useRouter } from "next/navigation";
import { DndContext, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { addStage, moveStage, placeStage } from "@/lib/actions";
import { placeStages, shiftStages } from "@/lib/stage-order";
import type { BoardStage, PipelineKind } from "@/lib/types";
import { ColumnMenu } from "@/components/menus";
import { STAGE_HOLD_MS, StagePointerSensor, stageCollision, stageDragId, stageIdFromDrag } from "@/components/stage-dnd";
import { fieldClass } from "@/components/ui";

type StageMove =
  | { kind: "shift"; stageId: string; direction: "left" | "right" }
  | { kind: "place"; stageId: string; overId: string };

/** Stage order with optimistic moves. The server's `stages` stays the source of truth: a move shows at
 * once, then gives way to whatever the server returns (renames included), and a move the server
 * refused snaps back on its own, with no effect copying props into state. */
export function useStageOrder(stages: BoardStage[]) {
  const router = useRouter();
  const [order, applyMove] = useOptimistic(stages, (current: BoardStage[], move: StageMove) =>
    move.kind === "shift" ? shiftStages(current, move.stageId, move.direction) : placeStages(current, move.stageId, move.overId),
  );

  function onMove(stageId: string, direction: "left" | "right") {
    startTransition(async () => {
      applyMove({ kind: "shift", stageId, direction });
      await moveStage(stageId, direction);
      router.refresh();
    });
  }

  function onPlace(stageId: string, overId: string) {
    startTransition(async () => {
      applyMove({ kind: "place", stageId, overId });
      await placeStage(stageId, overId);
      router.refresh();
    });
  }

  return [order, onMove, onPlace] as const;
}

export function ColumnNotice({ column }: { column?: string }) {
  if (column === "full") {
    return <p className="mb-4 text-sm text-lacquer">Move the cards off this column first.</p>;
  }
  if (column === "last") {
    return <p className="mb-4 text-sm text-lacquer">Keep one column.</p>;
  }
  return null;
}

export function AddColumn({ kind, view }: { kind: PipelineKind; view: "board" | "list" }) {
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Create a new column"
        className="group relative flex h-8 w-8 shrink-0 items-center justify-center self-start text-muted hover:text-ink"
      >
        <span className="pointer-events-none absolute right-full mr-2 hidden whitespace-nowrap text-sm group-hover:block group-focus-visible:block">
          Create a new column
        </span>
        <span className="text-xl leading-none">+</span>
      </button>
    );
  }

  return (
    <form action={addStage} className="flex w-56 shrink-0 items-center gap-2 self-start">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="view" value={view} />
      <input name="name" required maxLength={40} placeholder="Name" aria-label="Column name" autoFocus className={fieldClass} />
      <button type="submit" className="text-sm text-ink hover:text-lacquer">
        Add
      </button>
      <button type="button" onClick={() => setOpen(false)} className="text-sm text-muted">
        Cancel
      </button>
    </form>
  );
}

export function ColumnShelf({
  kind,
  stages,
}: {
  kind: PipelineKind;
  stages: BoardStage[];
}) {
  const [order, onMove, onPlace] = useStageOrder(stages);
  const sensors = useSensors(useSensor(StagePointerSensor, { activationConstraint: { delay: STAGE_HOLD_MS, tolerance: 8 } }));

  function onDragEnd(event: DragEndEvent) {
    const stageId = stageIdFromDrag(String(event.active.id));
    const overId = event.over?.id ? String(event.over.id) : "";
    if (!stageId || !overId || stageId === overId) return;
    onPlace(stageId, overId);
  }

  return (
    <DndContext id={`shelf-${kind}`} sensors={sensors} collisionDetection={stageCollision} onDragEnd={onDragEnd}>
      <div className="mb-8 flex flex-wrap items-end gap-6">
        {order.map((stage) => (
          <ShelfStage key={stage.id} stage={stage} stages={order} onMove={onMove} />
        ))}
        <AddColumn kind={kind} view="list" />
      </div>
    </DndContext>
  );
}

function ShelfStage({
  stage,
  stages,
  onMove,
}: {
  stage: BoardStage;
  stages: BoardStage[];
  onMove: (stageId: string, direction: "left" | "right") => void;
}) {
  const { attributes, listeners, setNodeRef: setDragRef, setActivatorNodeRef, transform, isDragging } = useDraggable({
    id: stageDragId(stage.id),
    attributes: { tabIndex: -1, roleDescription: "stage" },
  });
  const { setNodeRef: setDropRef, isOver } = useDroppable({ id: stage.id });
  const style = transform ? { transform: CSS.Translate.toString(transform) } : undefined;

  return (
    <div
      ref={(node) => {
        setDragRef(node);
        setDropRef(node);
      }}
      style={style}
      className={`flex items-start gap-2 border-b-2 border-ink pb-2 ${isOver ? "bg-quiet" : ""} ${isDragging ? "relative z-10 opacity-70" : ""}`}
    >
      <p
        ref={setActivatorNodeRef}
        data-stage-drag=""
        title="Hold to rearrange"
        onContextMenu={(event) => event.preventDefault()}
        className={`select-none font-sign text-lg tracking-[-0.03em] touch-none ${isDragging ? "cursor-grabbing" : "cursor-grab"}`}
        {...listeners}
        {...attributes}
      >
        {stage.name}
      </p>
      <ColumnMenu stage={stage} stages={stages} view="list" onMove={onMove} />
    </div>
  );
}
