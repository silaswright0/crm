import Link from "next/link";
import { cookies } from "next/headers";
import { createStageAutomation, createWebhookAutomation, rotateWebhookToken, setAutomationPaused } from "@/lib/actions";
import { listAutomationStages, listAutomations } from "@/lib/db/queries";
import { hookEndpoint } from "@/lib/desk";
import { mailDeliveryFor } from "@/lib/mail";
import { requireWorkspace } from "@/lib/session";
import { DeskGate } from "@/components/desk";
import { ActionSection, ActionsForm, CardStagePicker } from "@/components/automation-actions";
import { ForgetIssuedToken } from "@/components/forget-issued-token";
import { LetterFields, MoveFields, RuleField, StageSelect, waitingPhrase } from "@/components/automation-fields";
import { RemoveRule } from "@/components/remove-rule";
import { CopyButton } from "@/components/copy-button";
import { PageHeader, buttonClass, ghostClass } from "@/components/ui";

export default async function AutomationsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const { workspace } = await requireWorkspace();
  const params = await searchParams;
  const paid = workspace.plan === "pro";
  const issuedCookie = (await cookies()).get("ml_hook_issued")?.value ?? "";
  const issuedMatch = issuedCookie.match(/^([0-9a-f-]{36})\.([0-9a-f]{32})$/i);
  const issued = issuedMatch ? { id: issuedMatch[1], token: issuedMatch[2] } : null;
  const [rules, stageChoices, delivery] = await Promise.all([
    listAutomations(workspace.id),
    listAutomationStages(workspace.id),
    paid ? mailDeliveryFor(workspace.id) : Promise.resolve(null),
  ]);
  // Pro, but nothing to send from: rules still save and card moves still run, but letters fail.
  const needsMail = paid && !delivery;

  return (
    <div>
      <PageHeader
        title="Automations"
        lede="A stage rule runs when a card arrives: it emails the person, moves the card on, or both. A webhook rule runs when another system calls this book: it adds a card, emails the person, or both."
      />
      <DeskGate locked={!paid}>
        {needsMail ? (
          <div role="status" className="mb-6 border-l-4 border-caution-line bg-caution px-4 py-3 text-caution-ink">
            <p className="text-sm font-medium">Set up email before letters can go out.</p>
            <p className="mt-1 text-sm leading-6">
              Automation emails send from this book&apos;s mailbox, and none is set up yet. Rules still save and card moves still run,
              but every letter waits and then fails.{" "}
              <Link href="/mail?box=config" className="font-medium underline underline-offset-2">
                Set up email on the Mail page
              </Link>
              .
            </p>
          </div>
        ) : null}
        {params.notice === "saved" ? (
          <p role="status" className="mb-6 text-sm">
            Rule saved.
          </p>
        ) : null}
        {params.error === "hooks" ? (
          <p className="mb-6 text-sm text-lacquer">Only 128 webhook automations per org.</p>
        ) : null}
        {params.error === "delay" ? (
          <p className="mb-6 text-sm text-lacquer">Wait is whole days and hours, up to 90 days.</p>
        ) : null}
        {params.error === "actions" ? (
          <p className="mb-6 text-sm text-lacquer">Tick at least one thing for the rule to do.</p>
        ) : null}
        {params.error === "invalid" ? (
          <p className="mb-6 text-sm text-lacquer">Give the rule a name, and a letter needs both a subject and the letter itself.</p>
        ) : null}
        {params.error === "move" ? (
          <p className="mb-6 text-sm text-lacquer">Move the card to a different stage on the same board as the rule&apos;s stage.</p>
        ) : null}
        <ul className="divide-y divide-line border-y border-line">
          {rules.length === 0 ? <li className="py-4 text-sm text-muted">No rules yet.</li> : null}
          {rules.map((rule) => {
            const waiting = waitingPhrase(rule.waitingLetters, rule.waitingMoves);
            const paused = rule.pausedAt !== null;
            return (
            <li key={rule.id} className={`grid gap-3 py-4 sm:grid-cols-[1fr_auto] sm:items-start ${paused ? "opacity-70" : ""}`}>
              <div>
                <div className="flex flex-wrap items-center gap-3">
                  <p className="font-sign text-2xl leading-none tracking-[-0.03em]">{rule.name}</p>
                  {paused ? <span className="border border-line px-1.5 py-0.5 font-mono text-[11px] text-muted">Paused</span> : null}
                </div>
                <p className="mt-2 text-sm text-muted">{whenRule(rule)}</p>
                <ul className="mt-2 space-y-0.5 text-sm">
                  {ruleActions(rule).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
                {paused ? (
                  <p className="mt-2 text-sm text-muted">
                    Paused: nothing new is queued{rule.triggerKind === "webhook" ? " and calls to the webhook are refused" : ""}.
                    {waiting ? ` ${waiting} will wait until you resume it.` : ""}
                  </p>
                ) : waiting ? (
                  <p className="mt-2 text-sm text-muted">Waiting to go: {waiting}.</p>
                ) : null}
                {rule.triggerKind === "webhook" ? (
                  <div className="mt-2 space-y-1">
                    <p className="break-all font-mono text-[11px] text-muted">{hookEndpoint()}</p>
                    {issued && issued.id === rule.id ? (
                      <>
                        <div className="flex items-start justify-between gap-3">
                          <p className="break-all font-mono text-[11px]">{`Authorization: Bearer ${issued.token}`}</p>
                          <CopyButton value={issued.token} label="Copy token" />
                        </div>
                        <p className="text-[11px] text-lacquer">Copy this token now. It is not shown again.</p>
                        <ForgetIssuedToken kind="hook" />
                      </>
                    ) : (
                      <p className="break-all font-mono text-[11px] text-muted">
                        {rule.webhookTokenHint ? `Authorization: Bearer …${rule.webhookTokenHint}` : "No token yet."}
                      </p>
                    )}
                    <p className="break-all font-mono text-[11px] text-muted">{rule.cardStageId ? CARD_PAYLOAD : `{ "email": "ada@example.com" }`}</p>
                  </div>
                ) : null}
              </div>
              <div className="flex flex-wrap items-start gap-2 sm:justify-end">
                {paid ? (
                  <Link href={`/automations/${rule.id}`} className={ghostClass}>
                    Edit
                  </Link>
                ) : null}
                <form action={setAutomationPaused}>
                  <input type="hidden" name="id" value={rule.id} />
                  <input type="hidden" name="paused" value={paused ? "0" : "1"} />
                  <button type="submit" disabled={!paid} className={ghostClass}>
                    {paused ? "Resume" : "Pause"}
                  </button>
                </form>
                {rule.triggerKind === "webhook" ? (
                  <form action={rotateWebhookToken}>
                    <input type="hidden" name="id" value={rule.id} />
                    <button type="submit" disabled={!paid} className={ghostClass}>
                      New token
                    </button>
                  </form>
                ) : null}
                <RemoveRule id={rule.id} name={rule.name} waiting={waiting} disabled={!paid} />
              </div>
            </li>
            );
          })}
        </ul>
        <div className="mt-10 grid gap-10 lg:grid-cols-2">
          <ActionsForm action={createStageAutomation} need="Tick at least one: send a letter or move the card." className="space-y-3">
            <h2 className="font-sign text-2xl tracking-[-0.03em]">When a card enters a stage</h2>
            <fieldset disabled={!paid} className="space-y-3">
              <RuleField name="name" label="Name" placeholder="After the first conversation" />
              <StageSelect name="stageId" label="Stage" choices={stageChoices} />
              <ActionSection name="sendLetter" label="Send a letter" defaultOn note="To the person on the card. The wait counts from when the card arrived.">
                <LetterFields subject="Good to meet you" />
              </ActionSection>
              <ActionSection
                name="moveCard"
                label="Move the card"
                note="To another stage on the same board. The wait counts from when the card entered the stage above; if it has moved on by then, it stays where it is."
              >
                <MoveFields choices={stageChoices} />
              </ActionSection>
              <button type="submit" className={buttonClass}>
                Save the rule
              </button>
            </fieldset>
          </ActionsForm>
          <ActionsForm action={createWebhookAutomation} need="Tick at least one: add a card or send a letter." className="space-y-3">
            <h2 className="font-sign text-2xl tracking-[-0.03em]">When a webhook arrives</h2>
            <fieldset disabled={!paid} className="space-y-3">
              <RuleField name="name" label="Name" placeholder="A form on your site" />
              <ActionSection
                name="addCard"
                label="Add a card"
                defaultOn
                note="For the person with that email, added to the book if they are new. If they already have an open card on the board, it gets a note instead of a second card."
              >
                <CardStagePicker
                  stages={stageChoices}
                  stageRules={rules
                    .filter((rule) => rule.triggerKind === "stage" && rule.stageId && rule.pausedAt === null)
                    .map((rule) => ({ stageId: rule.stageId as string, letter: Boolean(rule.subject), move: Boolean(rule.moveToStageId) }))}
                />
              </ActionSection>
              <ActionSection name="sendLetter" label="Send a letter" note="To the email in the call.">
                <LetterFields subject="We got your note" />
              </ActionSection>
              <button type="submit" className={buttonClass}>
                Save the rule
              </button>
            </fieldset>
            <p className="text-sm leading-6 text-muted">
              Only 128 webhook automations per org. Only email is required; name, company, title (the card&apos;s name), and note are used
              when a card is added.
            </p>
            <pre className="overflow-x-auto border border-line p-3 font-mono text-[11px] leading-5 text-muted">{`POST /api/hooks
Authorization: Bearer <token on the rule>
${CARD_PAYLOAD_PRETTY}`}</pre>
          </ActionsForm>
        </div>
      </DeskGate>
    </div>
  );
}

function waitPhrase(totalHours: number) {
  if (totalHours === 0) return "on the next hour";
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  const parts = [
    days === 1 ? "1 day" : days > 1 ? `${days} days` : "",
    hours === 1 ? "1 hour" : hours > 1 ? `${hours} hours` : "",
  ].filter(Boolean);
  return `after ${parts.join(" and ")}`;
}

const CARD_PAYLOAD = `{ "email": "ada@example.com", "name": "Ada Lovelace", "company": "Acme", "title": "Website redesign", "note": "From the contact form" }`;
const CARD_PAYLOAD_PRETTY = `{
  "email": "ada@example.com",
  "name": "Ada Lovelace",
  "company": "Acme",
  "title": "Website redesign",
  "note": "From the contact form"
}`;

type RuleRow = {
  triggerKind: "stage" | "webhook";
  pipelineName: string | null;
  stageName: string | null;
  delayHours: number;
  subject: string | null;
  moveToStageId: string | null;
  moveStageName: string | null;
  moveDelayHours: number;
  cardStageId: string | null;
  cardStageName: string | null;
  cardPipelineName: string | null;
};

function whenRule(rule: RuleRow) {
  if (rule.triggerKind === "webhook") return "When a webhook arrives:";
  if (!rule.stageName) return "The stage is gone. Nothing will run.";
  return `When a card enters ${rule.pipelineName} · ${rule.stageName}:`;
}

/** What the rule does, one line per action. */
function ruleActions(rule: RuleRow) {
  const lines: string[] = [];
  if (rule.triggerKind === "webhook" && rule.cardStageName) lines.push(`Adds a card to ${rule.cardPipelineName} · ${rule.cardStageName}.`);
  if (rule.subject) lines.push(`Sends “${rule.subject}” ${waitPhrase(rule.delayHours)}.`);
  if (rule.triggerKind === "stage" && rule.moveStageName) lines.push(`Moves the card to ${rule.moveStageName} ${waitPhrase(rule.moveDelayHours)}.`);
  if (lines.length === 0) lines.push("Does nothing now: the stage it used was removed.");
  return lines;
}
