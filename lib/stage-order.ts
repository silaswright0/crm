import type { BoardStage } from "@/lib/types";

export function shiftStages(stages: BoardStage[], stageId: string, direction: "left" | "right") {
  const ordered = [...stages].sort((a, b) => a.position - b.position);
  const index = ordered.findIndex((stage) => stage.id === stageId);
  const neighbor = ordered[direction === "left" ? index - 1 : index + 1];
  const current = ordered[index];
  if (!current || !neighbor) return stages;
  return ordered
    .map((stage) => {
      if (stage.id === current.id) return { ...stage, position: neighbor.position };
      if (stage.id === neighbor.id) return { ...stage, position: current.position };
      return stage;
    })
    .sort((a, b) => a.position - b.position);
}

/** Puts `stageId` where `overId` is, sliding the stages between them over by one. */
export function placeStages(stages: BoardStage[], stageId: string, overId: string) {
  const ordered = [...stages].sort((a, b) => a.position - b.position);
  const from = ordered.findIndex((stage) => stage.id === stageId);
  const to = ordered.findIndex((stage) => stage.id === overId);
  if (from < 0 || to < 0 || from === to) return stages;
  const next = [...ordered];
  const [moved] = next.splice(from, 1);
  if (!moved) return stages;
  next.splice(to, 0, moved);
  return next.map((stage, position) => ({ ...stage, position }));
}
