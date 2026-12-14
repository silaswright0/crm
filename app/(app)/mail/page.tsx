import Link from "next/link";
import { sendMail } from "@/lib/actions";
import { getMailAccount, getMessage, listMessages, listPeople } from "@/lib/db/queries";
import { isMailProblem, mailDeliveryFor, mailProblems } from "@/lib/mail";
import { MailSync } from "@/components/mail-sync";
import { formatWhen } from "@/lib/format";
import { requireWorkspace } from "@/lib/session";
import { DeskGate } from "@/components/desk";
import { MailSetup } from "@/components/mail-setup";
import { providerByKey, providerForHost } from "@/lib/mail-providers";
import { PageHeader, buttonClass, fieldClass, labelClass } from "@/components/ui";

export default async function MailPage({
  searchParams,
}: {
  searchParams: Promise<{ box?: string; letter?: string; error?: string; provider?: string }>;
}) {
  const { workspace } = await requireWorkspace();
  const params = await searchParams;
  const paid = workspace.plan === "pro";
  const [account, delivery] = await Promise.all([
    getMailAccount(workspace.id),
    mailDeliveryFor(workspace.id),
  ]);
  const from = delivery?.fromAddress ?? null;
  // Errors from saving the mailbox settings (the login is tested before they are kept).
  const hostProblem = params.error && isMailProblem(params.error) ? { key: params.error, ...mailProblems[params.error] } : null;
  const savedProvider = providerForHost(account?.host);
  const triedProvider = providerByKey(params.provider) ?? savedProvider;

  if (!from) {
    return (
      <div>
        <PageHeader title="Mail" lede="Connect a mailbox to send and read mail from this book." />
        <DeskGate locked={!paid}>
          <MailSetup account={account} paid={paid} connectedFrom={null} hostProblem={hostProblem} provider={triedProvider} />
        </DeskGate>
      </div>
    );
  }

  const box = params.box === "sent" || params.box === "write" || params.box === "config" ? params.box : "inbox";
  const direction = box === "sent" ? "out" : "in";
  // The page draws what is saved straight away; new letters are fetched from the mailbox after it is on
  // screen (MailSync), so a slow mail server never holds the page up.
  const syncs = paid && (box === "inbox" || box === "sent") && !params.letter;
  const sendProblem = params.error && isMailProblem(params.error) ? mailProblems[params.error] : null;
  const letters = box === "write" || box === "config" ? [] : await listMessages(workspace.id, direction);
  const openId = params.letter ?? letters[0]?.id ?? null;
  const open = openId && box !== "write" && box !== "config" ? await getMessage(workspace.id, openId) : null;
  const people = box === "write" ? await listPeople(workspace.id) : [];

  return (
    <div>
      <PageHeader title="Mail" lede={`Letters for this book. Outbound leaves from ${from}.`} />
      <DeskGate locked={!paid}>
        <div className="mb-4 flex gap-2">
          <Folder href="/mail" label="Inbox" active={box === "inbox"} />
          <Folder href="/mail?box=sent" label="Sent" active={box === "sent"} />
          <Folder href="/mail?box=write" label="Write" active={box === "write"} />
          <Folder href="/mail?box=config" label="Config" active={box === "config"} />
        </div>
        {box === "config" ? (
          <MailSetup account={account} paid={paid} connectedFrom={from} hostProblem={hostProblem} provider={triedProvider} />
        ) : box === "write" ? (
          <form action={sendMail} className="max-w-xl space-y-3">
            {sendProblem ? <MailProblemNote problem={sendProblem} /> : null}
            <fieldset disabled={!paid} className="space-y-3">
              <label className="block">
                <span className={labelClass}>To</span>
                <input name="to" type="email" required list="book-emails" placeholder="ada@northglass.studio" className={fieldClass} />
                <datalist id="book-emails">
                  {people.map((person) =>
                    person.email ? (
                      <option key={person.id} value={person.email}>
                        {person.name}
                      </option>
                    ) : null,
                  )}
                </datalist>
              </label>
              <label className="block">
                <span className={labelClass}>Subject</span>
                <input name="subject" required className={fieldClass} />
              </label>
              <label className="block">
                <span className={labelClass}>Letter</span>
                <textarea name="body" required rows={8} className={fieldClass} />
              </label>
              <button type="submit" className={buttonClass}>
                Send
              </button>
            </fieldset>
          </form>
        ) : (
          <div className="grid items-start gap-6 lg:grid-cols-[18rem_1fr]">
            <ul className="divide-y divide-line border-y border-line">
              {syncs ? (
                <li>
                  <MailSync settingsLink providerKey={savedProvider?.key ?? null} />
                </li>
              ) : null}
              {letters.length === 0 ? (
                <li className="py-4 text-sm text-muted">{box === "sent" ? "Nothing sent yet." : "The inbox is empty."}</li>
              ) : null}
              {letters.map((letter) => {
                const active = open?.id === letter.id;
                const who = box === "sent" ? letter.toAddress : letter.fromAddress;
                return (
                  <li key={letter.id}>
                    <Link
                      href={`/mail?box=${box}&letter=${letter.id}`}
                      className={`block py-3 ${active ? "text-ink" : "text-muted hover:text-ink"}`}
                    >
                      <span className="block text-sm text-ink">{letter.subject}</span>
                      <span className="mt-1 block text-xs">
                        {who} · {formatWhen(letter.createdAt)}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
            {open ? (
              <article>
                <h2 className="font-sign text-3xl leading-none tracking-[-0.03em]">{open.subject}</h2>
                <p className="mt-3 text-sm text-muted">
                  {open.fromAddress} to {open.toAddress}
                </p>
                <p className="mt-6 max-w-xl whitespace-pre-wrap text-sm leading-6">{open.body}</p>
              </article>
            ) : null}
          </div>
        )}
      </DeskGate>
    </div>
  );
}

function MailProblemNote({ problem }: { problem: { label: string; text: string } }) {
  return (
    <p className="text-sm leading-6 text-lacquer">
      <span className="font-medium">{problem.label}.</span> {problem.text}
    </p>
  );
}

function Folder({ href, label, active }: { href: string; label: string; active: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`px-3 py-1.5 text-sm ${active ? "bg-ink text-paper" : "border border-ink text-ink hover:bg-ink hover:text-paper"}`}
    >
      {label}
    </Link>
  );
}
