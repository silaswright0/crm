"use client";

import { useState } from "react";
import { fieldClass, labelClass } from "@/components/ui";

/** A rule form that will not submit until at least one of its actions is ticked. */
export function ActionsForm({
  action,
  need,
  children,
  className,
}: {
  action: (formData: FormData) => void | Promise<void>;
  need: string;
  children: React.ReactNode;
  className?: string;
}) {
  const [problem, setProblem] = useState(false);
  return (
    <form
      action={action}
      className={className}
      onSubmit={(event) => {
        const picked = event.currentTarget.querySelectorAll("input[data-rule-action]:checked").length > 0;
        setProblem(!picked);
        if (!picked) event.preventDefault();
      }}
      onChange={() => setProblem(false)}
    >
      {children}
      {problem ? (
        <p role="alert" className="text-sm text-lacquer">
          {need}
        </p>
      ) : null}
    </form>
  );
}

/** One action of a rule: a box to tick, and its fields, which only show and submit while ticked. */
export function ActionSection({
  name,
  label,
  note,
  defaultOn = false,
  children,
}: {
  name: string;
  label: string;
  note?: string;
  defaultOn?: boolean;
  children: React.ReactNode;
}) {
  const [on, setOn] = useState(defaultOn);
  return (
    <div className="space-y-3 border-t border-line pt-4">
      <label className="flex cursor-pointer items-center gap-2">
        <input type="checkbox" name={name} data-rule-action checked={on} onChange={(event) => setOn(event.target.checked)} className="size-4 accent-current" />
        <span className="font-sign text-xl tracking-[-0.03em]">{label}</span>
      </label>
      {note && on ? <p className="text-sm leading-6 text-muted">{note}</p> : null}
      <fieldset disabled={!on} hidden={!on} className="space-y-3">
        {children}
      </fieldset>
    </div>
  );
}

export type StageChoice = { id: string; name: string; pipelineName: string; pipelineKind: string };
export type StageRuleSummary = { stageId: string; letter: boolean; move: boolean };

/** Board, then stage, for the card a webhook opens; with a word on the stage rules that will also run. */
export function CardStagePicker({
  stages,
  stageRules,
  initialStageId,
}: {
  stages: StageChoice[];
  stageRules: StageRuleSummary[];
  initialStageId?: string | null;
}) {
  const boards = [...new Map(stages.map((stage) => [stage.pipelineKind, stage.pipelineName])).entries()];
  const initial = stages.find((stage) => stage.id === initialStageId);
  const [board, setBoard] = useState(initial?.pipelineKind ?? boards[0]?.[0] ?? "");
  const onBoard = stages.filter((stage) => stage.pipelineKind === board);
  const [stageId, setStageId] = useState(initial?.id ?? onBoard[0]?.id ?? "");
  const stage = stages.find((choice) => choice.id === stageId);
  const rules = stageRules.filter((rule) => rule.stageId === stageId);
  const letters = rules.filter((rule) => rule.letter).length;
  const moves = rules.filter((rule) => rule.move).length;
  const also = [letters ? (letters === 1 ? "1 letter" : `${letters} letters`) : "", moves ? (moves === 1 ? "1 move" : `${moves} moves`) : ""].filter(Boolean);

  return (
    <>
      <label className="block">
        <span className={labelClass}>Board</span>
        <select
          className={fieldClass}
          value={board}
          onChange={(event) => {
            setBoard(event.target.value);
            setStageId(stages.find((choice) => choice.pipelineKind === event.target.value)?.id ?? "");
          }}
        >
          {boards.map(([kind, name]) => (
            <option key={kind} value={kind}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className={labelClass}>Stage</span>
        <select name="cardStageId" required className={fieldClass} value={stageId} onChange={(event) => setStageId(event.target.value)}>
          {onBoard.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.name}
            </option>
          ))}
        </select>
      </label>
      {stage && also.length > 0 ? (
        <p className="text-sm leading-6 text-muted">
          Stage rules on {stage.name} will also run for new cards: {also.join(" and ")}.
          {letters ? " The person gets that letter already, so a letter below would be a second one." : ""}
        </p>
      ) : null}
    </>
  );
}
