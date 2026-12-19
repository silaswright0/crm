import Link from "next/link";
import { getMailAccount, getMessage, listMessages, listPeople } from "@/lib/db/queries";
import { isMailProblem, mailDeliveryFor, mailProblems } from "@/lib/mail";
import { MailSync } from "@/components/mail-sync";
import { formatWhen } from "@/lib/format";
import { requireWorkspace } from "@/lib/session";
import { DeskGate } from "@/components/desk";
import { MailSetup } from "@/components/mail-setup";
import { providerByKey, providerForHost } from "@/lib/mail-providers";
import { microsoftMailConfigured, outlookNotice } from "@/lib/microsoft-mail";
import { MailCompose } from "@/components/mail-compose";
import { PageHeader, fieldClass } from "@/components/ui";

export default async function MailPage({
  searchParams,
}: {
  searchParams: Promise<{ box?: string; letter?: string; error?: string; provider?: string; q?: string; microsoft?: string }>;
}) {
  const { workspace } = await requireWorkspace();
  const params = await searchParams;
  const paid = workspace.plan === "pro";
  const [account, delivery] = await Promise.all([
    getMailAccount(workspace.id),
    mailDeliveryFor(workspace.id),
  ]);
  const from = delivery?.fromAddress ?? null;
  const outlook = {
    email: account?.microsoftEmail ?? null,
    ready: microsoftMailConfigured(),
    through: delivery?.source === "microsoft",
    notice: outlookNotice(params.microsoft),
  };
  // Errors from saving the mailbox settings (the login is tested before they are kept).
  const hostProblem = params.error && isMailProblem(params.error) ? { key: params.error, ...mailProblems[params.error] } : null;
  const savedProvider = providerForHost(account?.host);
  const triedProvider = providerByKey(params.provider) ?? savedProvider;

  if (!from) {
    return (
      <div>
        <PageHeader title="Mail" lede="Connect a mailbox to send and read mail from this book." />
        <DeskGate locked={!paid}>
          <MailSetup account={account} paid={paid} connectedFrom={null} hostProblem={hostProblem} provider={triedProvider} outlook={outlook} />
        </DeskGate>
      </div>
    );
  }

  const box = params.box === "sent" || params.box === "write" || params.box === "config" ? params.box : "inbox";
  const direction = box === "sent" ? "out" : "in";
  // The page draws what is saved straight away; new letters are fetched from the mailbox after it is on
  // screen (MailSync), so a slow mail server never holds the page up.
  const syncs = paid && (box === "inbox" || box === "sent") && !params.letter;
  const sendProblem = params.error && isMailProblem(params.error) ? mailProblems[params.error] : params.error ? IMAGE_PROBLEMS[params.error] ?? null : null;
  const query = (params.q ?? "").slice(0, 200);
  const letters = box === "write" || box === "config" ? [] : await listMessages(workspace.id, direction, undefined, query);
  const inFolder = (id?: string) => `/mail?box=${box}${query ? `&q=${encodeURIComponent(query)}` : ""}${id ? `&letter=${id}` : ""}`;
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
          <MailSetup account={account} paid={paid} connectedFrom={from} hostProblem={hostProblem} provider={triedProvider} outlook={outlook} />
        ) : box === "write" ? (
          <div className="space-y-3">
            {sendProblem ? <MailProblemNote problem={sendProblem} /> : null}
            <MailCompose people={people} disabled={!paid} />
          </div>
        ) : (
          <div className="grid items-start gap-6 lg:grid-cols-[18rem_1fr]">
            <div>
            <form action="/mail" role="search" className="mb-3 flex gap-2">
              {box === "sent" ? <input type="hidden" name="box" value="sent" /> : null}
              <input
                name="q"
                type="search"
                defaultValue={query}
                placeholder={box === "sent" ? "Search sent mail" : "Search the inbox"}
                aria-label={box === "sent" ? "Search sent mail" : "Search the inbox"}
                className={`${fieldClass} py-1.5 text-sm`}
              />
              {query ? (
                <Link href={`/mail?box=${box}`} className="self-center text-xs text-muted underline underline-offset-2 hover:text-ink">
                  Clear
                </Link>
              ) : null}
            </form>
            <ul className="divide-y divide-line border-y border-line">
              {syncs ? (
                <li>
                  <MailSync settingsLink providerKey={savedProvider?.key ?? null} />
                </li>
              ) : null}
              {letters.length === 0 ? (
                <li className="py-4 text-sm text-muted">
                  {query ? `No letters match "${query}".` : box === "sent" ? "Nothing sent yet." : "The inbox is empty."}
                </li>
              ) : null}
              {letters.map((letter) => {
                const active = open?.id === letter.id;
                const who = box === "sent" ? letter.toAddress : letter.fromAddress;
                return (
                  <li key={letter.id}>
                    <Link
                      href={inFolder(letter.id)}
                      className={`block py-3 ${active ? "text-ink" : "text-muted hover:text-ink"}`}
                    >
                      <span className="block text-sm text-ink">{letter.subject}</span>
                      <span className="mt-1 block text-xs">
                        {who} · {formatWhen(letter.createdAt)}
                        {letter.attachmentCount ? ` · ${letter.attachmentCount} ${letter.attachmentCount === 1 ? "attachment" : "attachments"}` : ""}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
            </div>
            {open ? (
              <article>
                <h2 className="font-sign text-3xl leading-none tracking-[-0.03em]">{open.subject}</h2>
                <p className="mt-3 text-sm text-muted">
                  {open.fromAddress} to {open.toAddress}
                </p>
                <p className="mt-6 max-w-xl whitespace-pre-wrap text-sm leading-6">{open.body}</p>
                {open.attachments.length ? (
                  <div className="mt-6 max-w-xl border-t border-line pt-3">
                    <p className="font-mono text-[11px] uppercase tracking-[0.08em] text-muted">Attachments</p>
                    <ul className="mt-2 space-y-1 text-sm">
                      {open.attachments.map((file, index) => (
                        <li key={`${file.name}-${index}`} className="flex gap-3">
                          <span className="truncate">{file.name}</span>
                          <span className="font-mono text-[11px] text-muted">{fileSize(file.size)}</span>
                        </li>
                      ))}
                    </ul>
                    <p className="mt-2 text-[11px] leading-5 text-muted">Only the list is kept here; open the letter in your mail app for the files.</p>
                  </div>
                ) : null}
              </article>
            ) : null}
          </div>
        )}
      </DeskGate>
    </div>
  );
}

const IMAGE_PROBLEMS: Record<string, { label: string; text: string }> = {
  "images-count": { label: "Too many images", text: "A letter can carry at most 5 images. Nothing was sent." },
  "images-size": { label: "Images too large", text: "Images can be 3 MB each and 5 MB in all. Nothing was sent." },
  "images-type": { label: "Not an image", text: "Only PNG, JPEG, GIF, and WebP images can be attached. Nothing was sent." },
};

function fileSize(bytes: number) {
  if (!bytes) return "";
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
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
