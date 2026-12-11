import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { updateAutomation } from "@/lib/actions";
import { listAutomationStages, listAutomations } from "@/lib/db/queries";
import { isRecordId } from "@/lib/ids";
import { requireWorkspace } from "@/lib/session";
import { ActionSection, ActionsForm, CardStagePicker } from "@/components/automation-actions";
import { LetterFields, MoveFields, RuleField, StageSelect, waitingPhrase } from "@/components/automation-fields";
import { PageHeader, buttonClass, ghostClass, labelClass } from "@/components/ui";

const ERRORS: Record<string, string> = {
  delay: "Wait is whole days and hours, up to 90 days.",
  actions: "Tick at least one thing for the rule to do.",
  invalid: "Give the rule a name, and a letter needs both a subject and the letter itself.",
  move: "Move the card to a different stage on the same board as the rule's stage.",
  missing: "That stage is no longer on this book. Choose another.",
};

export default async function EditAutomationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { workspace } = await requireWorkspace();
  if (workspace.plan !== "pro") redirect("/automations");
  const { id } = await params;
  const { error } = await searchParams;
  if (!isRecordId(id)) notFound();
  const [rules, stageChoices] = await Promise.all([listAutomations(workspace.id), listAutomationStages(workspace.id)]);
  const rule = rules.find((candidate) => candidate.id === id);
  if (!rule) notFound();

  const waiting = waitingPhrase(rule.waitingLetters, rule.waitingMoves);
  const stage = rule.triggerKind === "stage";
  const letterOn = Boolean(rule.subject && rule.body);

  return (
    <div className="max-w-xl">
      <PageHeader
        title="Edit rule"
        lede={
          stage
            ? "Runs when a card enters a stage. Changes apply to cards that arrive from now on."
            : "Runs when another system calls this rule's webhook. The URL and token stay the same."
        }
      />
      {error && ERRORS[error] ? <p className="mb-6 text-sm text-lacquer">{ERRORS[error]}</p> : null}
      <ActionsForm
        action={updateAutomation}
        need={stage ? "Tick at least one: send a letter or move the card." : "Tick at least one: add a card or send a letter."}
        className="space-y-3"
      >
        <input type="hidden" name="id" value={rule.id} />
        <RuleField name="name" label="Name" placeholder="After the first conversation" defaultValue={rule.name} />
        {stage ? <StageSelect name="stageId" label="Stage" choices={stageChoices} defaultValue={rule.stageId} /> : null}
        {!stage ? (
          <ActionSection
            name="addCard"
            label="Add a card"
            defaultOn={Boolean(rule.cardStageId)}
            note="For the person with that email, added to the book if they are new. If they already have an open card on the board, it gets a note instead of a second card."
          >
            <CardStagePicker
              stages={stageChoices}
              initialStageId={rule.cardStageId}
              stageRules={rules
                .filter((other) => other.triggerKind === "stage" && other.stageId && other.pausedAt === null)
                .map((other) => ({ stageId: other.stageId as string, letter: Boolean(other.subject), move: Boolean(other.moveToStageId) }))}
            />
          </ActionSection>
        ) : null}
        <ActionSection
          name="sendLetter"
          label="Send a letter"
          defaultOn={letterOn}
          note={stage ? "To the person on the card. The wait counts from when the card arrived." : "To the email in the call."}
        >
          <LetterFields
            subject={stage ? "Good to meet you" : "We got your note"}
            defaults={letterOn ? { subject: rule.subject, body: rule.body, delayHours: rule.delayHours } : undefined}
          />
        </ActionSection>
        {stage ? (
          <ActionSection
            name="moveCard"
            label="Move the card"
            defaultOn={Boolean(rule.moveToStageId)}
            note="To another stage on the same board. The wait counts from when the card entered the stage above; if it has moved on by then, it stays where it is."
          >
            <MoveFields
              choices={stageChoices}
              defaults={rule.moveToStageId ? { moveToStageId: rule.moveToStageId, moveDelayHours: rule.moveDelayHours } : undefined}
            />
          </ActionSection>
        ) : null}
        {waiting ? (
          <fieldset className="space-y-2 border-t border-line pt-4">
            <legend className={labelClass}>Already waiting: {waiting}</legend>
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" name="queued" value="update" defaultChecked className="mt-1 accent-current" />
              <span>
                Bring them in line with this rule: letters take the new subject and wording, moves go to the new stage. Any the rule no
                longer does are cancelled. Their send times stay as they were.
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" name="queued" value="keep" className="mt-1 accent-current" />
              <span>Leave them as they were queued. Only cards and calls from now on use the new rule.</span>
            </label>
          </fieldset>
        ) : null}
        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <button type="submit" className={buttonClass}>
            Save changes
          </button>
          <Link href="/automations" className={ghostClass}>
            Cancel
          </Link>
        </div>
      </ActionsForm>
    </div>
  );
}
