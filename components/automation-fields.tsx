import { fieldClass, labelClass } from "@/components/ui";
import type { StageChoice } from "@/components/automation-actions";

/** The fields a new rule and an edited rule share. Defaults fill them in when editing. */

export function RuleField({
  name,
  label,
  placeholder,
  type = "text",
  min,
  max,
  step,
  defaultValue,
}: {
  name: string;
  label: string;
  placeholder: string;
  type?: string;
  min?: number;
  max?: number;
  step?: number;
  defaultValue?: string | number;
}) {
  return (
    <label className="block">
      <span className={labelClass}>{label}</span>
      <input
        name={name}
        type={type}
        min={min}
        max={max}
        step={step}
        required={!/delay/i.test(name)}
        placeholder={placeholder}
        defaultValue={defaultValue}
        className={fieldClass}
      />
    </label>
  );
}

/** Whole days and hours, from a total in hours. Blank when there is no wait to show. */
export function splitWait(totalHours: number | null | undefined) {
  if (!totalHours) return { days: undefined, hours: undefined };
  return { days: Math.floor(totalHours / 24), hours: totalHours % 24 };
}

export function LetterFields({
  subject,
  defaults,
}: {
  subject: string;
  defaults?: { subject?: string | null; body?: string | null; delayHours?: number };
}) {
  const wait = splitWait(defaults?.delayHours);
  return (
    <>
      <RuleField name="delayDays" label="Wait, in days" placeholder="0" type="number" min={0} max={90} step={1} defaultValue={wait.days} />
      <RuleField name="delayHours" label="Wait, in hours" placeholder="0" type="number" min={0} max={23} step={1} defaultValue={wait.hours} />
      <RuleField name="subject" label="Subject" placeholder={subject} defaultValue={defaults?.subject ?? undefined} />
      <label className="block">
        <span className={labelClass}>Letter</span>
        <textarea
          name="body"
          required
          rows={4}
          className={fieldClass}
          placeholder="The note, in this book’s voice."
          defaultValue={defaults?.body ?? undefined}
        />
      </label>
    </>
  );
}

export function StageSelect({
  name,
  label,
  choices,
  defaultValue,
}: {
  name: string;
  label: string;
  choices: StageChoice[];
  defaultValue?: string | null;
}) {
  // A stage that was removed is not among the choices; the rule then asks for a new one.
  const known = choices.some((stage) => stage.id === defaultValue);
  return (
    <label className="block">
      <span className={labelClass}>{label}</span>
      <select name={name} required className={fieldClass} defaultValue={known ? (defaultValue as string) : ""}>
        <option value="" disabled>
          Choose a stage
        </option>
        {choices.map((stage) => (
          <option key={stage.id} value={stage.id}>
            {stage.pipelineName} · {stage.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function MoveFields({ choices, defaults }: { choices: StageChoice[]; defaults?: { moveToStageId?: string | null; moveDelayHours?: number } }) {
  const wait = splitWait(defaults?.moveDelayHours);
  return (
    <>
      <StageSelect name="moveToStageId" label="New stage" choices={choices} defaultValue={defaults?.moveToStageId} />
      <RuleField name="moveDelayDays" label="Wait, in days" placeholder="0" type="number" min={0} max={90} step={1} defaultValue={wait.days} />
      <RuleField name="moveDelayHours" label="Wait, in hours" placeholder="0" type="number" min={0} max={23} step={1} defaultValue={wait.hours} />
    </>
  );
}

/** Sentences for what waits: "3 letters and 1 card move". Empty when nothing does. */
export function waitingPhrase(letters: number, moves: number) {
  const parts = [
    letters ? (letters === 1 ? "1 letter" : `${letters} letters`) : "",
    moves ? (moves === 1 ? "1 card move" : `${moves} card moves`) : "",
  ].filter(Boolean);
  return parts.join(" and ");
}
