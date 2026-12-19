import { disconnectGoogleMail, disconnectMicrosoftMail, saveMailAccount } from "@/lib/actions";
import { MAIL_PROVIDERS, type MailProvider } from "@/lib/mail-providers";
import type { outlookNotice } from "@/lib/microsoft-mail";
import { PendingButton } from "@/components/pending-button";
import { buttonClass, fieldClass, ghostClass, labelClass } from "@/components/ui";

type Account = {
  host: string;
  port: number;
  username: string | null;
  fromAddress: string;
  hasPassword: boolean;
  googleEmail: string | null;
  microsoftEmail: string | null;
} | null;

type Outlook = {
  email: string | null;
  /** The server has a Microsoft app, so the sign-in button can run. */
  ready: boolean;
  /** This book's mail is leaving through Outlook now. */
  through: boolean;
  notice: ReturnType<typeof outlookNotice>;
};

type Problem = { key: string; label: string; text: string } | null;

/** Providers in the settings table: those that give app passwords to two-step accounts. */
const PROVIDERS = MAIL_PROVIDERS.filter((provider) => provider.appPassword);

/** How a book connects a mailbox: its provider's SMTP host, with an app password when the account
 * uses two-step verification. (Google sign-in is not offered; see lib/google-mail.ts.) */
export function MailSetup({
  account,
  paid,
  connectedFrom,
  hostProblem,
  provider,
  outlook,
}: {
  account: Account;
  paid: boolean;
  /** The address mail leaves from now, or null when nothing is set up. */
  connectedFrom: string | null;
  hostProblem: Problem;
  /** The provider of the host just tried (or saved), for "make an app password here" hints. */
  provider: MailProvider | null;
  outlook: Outlook;
}) {
  const googleEmail = account?.googleEmail ?? null;
  // A Microsoft-only row stores a placeholder host. Leave the SMTP fields blank until a password is saved.
  const smtpHost = account?.hasPassword ? account.host : "";
  const hostDefault = smtpHost || (hostProblem && provider ? provider.host : "");
  const portDefault = smtpHost ? account?.port : hostProblem && provider ? provider.port : 587;

  return (
    <div className="max-w-3xl space-y-6">
      {connectedFrom ? (
        <Callout tone="ok">
          Connected. Mail leaves from <span className="font-medium">{connectedFrom}</span>
          {outlook.through ? " through Outlook." : googleEmail ? " through Google." : account?.host ? ` through ${account.host}.` : "."}
        </Callout>
      ) : paid ? (
        <Callout tone="todo">
          No mailbox yet. Connect one below to open Inbox, Sent, and Write, and to let automations send.
        </Callout>
      ) : null}

      {googleEmail ? (
        <Callout tone="todo">
          This book is still connected to Google as <span className="font-medium">{googleEmail}</span>. Google sign-in is no longer
          offered: disconnect it, then connect the mailbox with an app password below.
          {paid ? (
            <form action={disconnectGoogleMail} className="mt-2">
              <button type="submit" className={ghostClass}>
                Disconnect Google
              </button>
            </form>
          ) : null}
        </Callout>
      ) : null}

      <div>
        <section className="border border-line p-5">
          <h2 className="font-sign text-2xl leading-tight tracking-[-0.03em]">Your mail provider</h2>
          <p className="mt-3 text-sm leading-6 text-muted">
            {outlook.ready || outlook.email ? (
              <>
                Outlook and Microsoft 365 use the sign-in below. Every other provider uses SMTP. With two-step verification, use an{" "}
                <span className="text-ink">app password</span>, not your normal password.
              </>
            ) : (
              <>
                Enter your provider&apos;s SMTP settings. If your account uses two-step verification, use an{" "}
                <span className="text-ink">app password</span> from your provider, not your normal password.
              </>
            )}
          </p>

          {outlook.ready || outlook.email ? (
            <div className="mt-5 border-t border-line pt-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="text-sm text-ink">Outlook, Microsoft 365</p>
                  <p className="mt-1 text-sm leading-6 text-muted">
                    {outlook.email ? (
                      <>
                        Signed in as <span className="break-all text-ink">{outlook.email}</span>.
                      </>
                    ) : (
                      "Sign in with Microsoft. No password to paste."
                    )}
                  </p>
                  {outlook.notice ? (
                    outlook.notice.tone === "todo" ? (
                      <p className="mt-2 border-l-4 border-caution-line bg-caution px-3 py-2 text-sm leading-6 text-caution-ink">{outlook.notice.text}</p>
                    ) : (
                      <p className="mt-2 text-sm leading-6 text-muted">{outlook.notice.text}</p>
                    )
                  ) : null}
                </div>
                {paid ? (
                  <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2">
                    {outlook.notice?.key === "admin" && outlook.ready ? (
                      <a href="/api/microsoft/mail/admin" className="text-sm text-ink underline underline-offset-2 hover:text-lacquer">
                        Admin approval
                      </a>
                    ) : null}
                    {outlook.email ? (
                      <form action={disconnectMicrosoftMail}>
                        <button type="submit" className={ghostClass}>
                          Disconnect
                        </button>
                      </form>
                    ) : outlook.ready ? (
                      <a href="/api/microsoft/mail" className={`${ghostClass} inline-block`}>
                        Sign in with Microsoft
                      </a>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          <details className="mt-4 border border-line bg-paper-2 text-sm">
            <summary className="cursor-pointer px-3 py-2 text-ink">Settings for Gmail, iCloud, Fastmail, Yahoo, and Zoho</summary>
            <div className="overflow-x-auto px-3 pb-3">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="font-mono text-[11px] text-muted">
                    <th className="py-2 pr-3 font-normal">Provider</th>
                    <th className="py-2 pr-3 font-normal">Host</th>
                    <th className="py-2 pr-3 font-normal">Port</th>
                    <th className="py-2 font-normal">App password</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {PROVIDERS.map((provider) => (
                    <tr key={provider.host}>
                      <td className="py-2 pr-3">{provider.name}</td>
                      <td className="py-2 pr-3 font-mono text-[12px]">{provider.host}</td>
                      <td className="py-2 pr-3 font-mono text-[12px]">{provider.port}</td>
                      <td className="py-2 text-muted">{provider.appPassword}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-3 leading-6 text-muted">
                The username is your full email address.{" "}
                {outlook.ready
                  ? "Outlook and Microsoft 365 use the Microsoft sign-in above, not a password."
                  : "Outlook and Microsoft 365 need a Microsoft sign-in, which is not set up on this server yet."}
              </p>
            </div>
          </details>

          <form action={saveMailAccount} className="mt-5 space-y-4">
            {hostProblem ? (
              <Callout tone="error">
                <span className="font-medium">{hostProblem.label}.</span> {hostProblem.text}
                <AppPasswordHint problem={hostProblem.key} provider={provider} />
              </Callout>
            ) : null}
            <fieldset disabled={!paid} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_7rem]">
                <Field label="SMTP host" name="host" required defaultValue={hostDefault} placeholder="smtp.gmail.com" />
                <Field label="Port" name="port" required inputMode="numeric" defaultValue={String(portDefault)} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="Username"
                  name="username"
                  defaultValue={account?.hasPassword ? (account.username ?? "") : ""}
                  placeholder="you@example.com"
                  autoComplete="off"
                />
                <Field
                  label="App password"
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  placeholder={account?.hasPassword ? "Saved. Leave blank to keep it." : ""}
                />
              </div>
              <Field
                label="Send as"
                name="fromAddress"
                required
                defaultValue={account?.fromAddress ?? ""}
                placeholder="Your Name <you@example.com>"
              />
              <PendingButton className={buttonClass} pending="Checking the login…">
                {account?.hasPassword ? "Save changes" : "Connect mailbox"}
              </PendingButton>
              <p className="text-xs text-muted">Saving signs in to your provider once to check the details. A wrong password can take a few seconds to come back.</p>
            </fieldset>
          </form>
        </section>
      </div>
    </div>
  );
}

function Callout({ tone, children }: { tone: "ok" | "error" | "todo"; children: React.ReactNode }) {
  const look =
    tone === "ok"
      ? "border-steady bg-steady-wash text-ink"
      : tone === "error"
        ? "border-lacquer bg-paper-2 text-ink"
        : "border-caution-line bg-caution text-caution-ink";
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`border-l-4 px-4 py-3 text-sm leading-6 ${look}`}>
      {children}
    </div>
  );
}

function Field({
  label,
  name,
  type = "text",
  required,
  defaultValue,
  placeholder,
  inputMode,
  autoComplete,
}: {
  label: string;
  name: string;
  type?: string;
  required?: boolean;
  defaultValue?: string;
  placeholder?: string;
  inputMode?: "numeric";
  autoComplete?: string;
}) {
  return (
    <label className="block">
      <span className={labelClass}>{label}</span>
      <input
        name={name}
        type={type}
        required={required}
        defaultValue={defaultValue}
        placeholder={placeholder}
        inputMode={inputMode}
        autoComplete={autoComplete}
        className={fieldClass}
      />
    </label>
  );
}

/** After a sign-in failure: where this provider makes app passwords, or that it accepts none. */
export function AppPasswordHint({ problem, provider }: { problem: string; provider: MailProvider | null }) {
  if (problem !== "second-factor" && problem !== "password" && problem !== "basic-auth-off") return null;
  if (problem === "basic-auth-off" || (provider && !provider.appPassword)) return null;
  return (
    <p className="mt-2 text-sm leading-6">
      {provider ? (
        <>
          <span className="font-medium">{provider.name}:</span> turn on two-step verification, then make an app password at{" "}
          <span className="font-medium">{provider.appPassword}</span>. Paste it in the App password field.
        </>
      ) : (
        <>Look for &quot;app passwords&quot; in your mail provider&apos;s security settings. Two-step verification has to be on first.</>
      )}
    </p>
  );
}
