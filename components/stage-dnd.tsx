"use client";

import {
  PointerSensor,
  closestCenter,
  rectIntersection,
  type CollisionDetection,
} from "@dnd-kit/core";

export const STAGE_DRAG = "reorder:";
/** Hold this long on a stage before it can be dragged. */
export const STAGE_HOLD_MS = 450;

export function stageDragId(stageId: string) {
  return `${STAGE_DRAG}${stageId}`;
}

export function stageIdFromDrag(id: string) {
  return id.startsWith(STAGE_DRAG) ? id.slice(STAGE_DRAG.length) : null;
}

function isStageHandle(event: Event) {
  const target = event.target;
  if (!(target instanceof Element)) return false;
  if (target.closest("button, a, input, textarea, select, [role='menu']")) return false;
  return Boolean(target.closest("[data-stage-drag]"));
}

/** Cards still drag after a short move. A press on a stage header is left to the hold sensor. */
export class CardPointerSensor extends PointerSensor {
  static activators = [
    {
      eventName: "onPointerDown" as const,
      handler: ({ nativeEvent }: { nativeEvent: PointerEvent }) => {
        if (!nativeEvent.isPrimary || nativeEvent.button !== 0) return false;
        return !isStageHandle(nativeEvent);
      },
    },
  ];
}

/** A stage starts moving only after a hold, so a tap still opens the menu and a swipe still scrolls. */
export class StagePointerSensor extends PointerSensor {
  static activators = [
    {
      eventName: "onPointerDown" as const,
      handler: ({ nativeEvent }: { nativeEvent: PointerEvent }) => {
        if (!nativeEvent.isPrimary || nativeEvent.button !== 0) return false;
        return isStageHandle(nativeEvent);
      },
    },
  ];
}

export const stageCollision: CollisionDetection = (args) => {
  const stageId = stageIdFromDrag(String(args.active.id));
  if (!stageId) return rectIntersection(args);
  return closestCenter({
    ...args,
    droppableContainers: args.droppableContainers.filter((container) => String(container.id) !== stageId),
  });
};
