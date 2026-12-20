import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { placeStages, shiftStages } from "@/lib/stage-order";
import type { BoardStage } from "@/lib/types";

const stages: BoardStage[] = [
  { id: "a", name: "New", kind: "open", position: 0 },
  { id: "b", name: "Talking", kind: "open", position: 1 },
  { id: "c", name: "Proposal", kind: "open", position: 2 },
  { id: "d", name: "Won", kind: "won", position: 3 },
];

describe("stage order", () => {
  test("shift swaps a stage with its neighbor", () => {
    assert.deepEqual(
      shiftStages(stages, "b", "left").map((stage) => stage.id),
      ["b", "a", "c", "d"],
    );
    assert.deepEqual(
      shiftStages(stages, "d", "right").map((stage) => stage.id),
      ["a", "b", "c", "d"],
    );
  });

  test("place drops a stage where another one is", () => {
    assert.deepEqual(
      placeStages(stages, "a", "c").map((stage) => [stage.id, stage.position]),
      [
        ["b", 0],
        ["c", 1],
        ["a", 2],
        ["d", 3],
      ],
    );
    assert.deepEqual(
      placeStages(stages, "d", "b").map((stage) => stage.id),
      ["a", "d", "b", "c"],
    );
    assert.equal(placeStages(stages, "b", "b"), stages);
  });
});
