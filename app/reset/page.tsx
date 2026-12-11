import { PRIVATE_ROBOTS } from "@/lib/site";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requestPasswordReset } from "@/lib/actions";
import { passwordResetAvailable } from "@/lib/system-mail";
import { AuthFrame } from "@/components/auth-frame";
import { buttonClass, fieldClass, labelClass } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reset your password", robots: PRIVATE_ROBOTS };

const errors: Record<string, string> = {
  email: "Use an email address.",
  slow: "Too many reset requests. Wait a few minutes, then try again.",
  link: "That reset link has expired or was already used. Ask for a new one.",
  send: "The reset email could not be sent. Try again in a few minutes.",
};

export default async function ResetRequestPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; error?: string }>;
}) {
  if (!passwordResetAvailable()) notFound();
  const params = await searchParams;
  const noAccount = params.error === "no-account";
  const error = params.error ? errors[params.error] : undefined;

  return (
    <AuthFrame>
      <h2 className="font-sign text-2xl tracking-[-0.03em]">Reset your password</h2>
      {params.sent ? (
        <>
          <p className="mt-4 text-sm leading-6">
            A reset link is on its way. It works for one hour. Check spam if it does not arrive in a few minutes.
          </p>
          {params.sent === "log" ? (
            <p className="mt-3 text-sm leading-6 text-muted">
              Local run: no SMTP is set up, so the email was printed to the dev server&apos;s terminal instead of being sent.
            </p>
          ) : null}
        </>
      ) : (
        <>
          <p className="mt-2 text-sm leading-6 text-muted">Enter the email you log in with. We will send a link to set a new password.</p>
          {noAccount ? (
            <p className="mt-4 text-sm leading-6 text-lacquer">
              No account uses that email. Check the spelling, or{" "}
              <Link href="/login?mode=signup" className="underline underline-offset-2">
                open a workspace
              </Link>
              .
            </p>
          ) : null}
          {error ? <p className="mt-4 text-sm text-lacquer">{error}</p> : null}
          <form action={requestPasswordReset} className="mt-6 space-y-4">
            <label className="block">
              <span className={labelClass}>Email</span>
              <input name="email" type="email" required autoComplete="email" autoFocus={noAccount} className={fieldClass} />
            </label>
            <button type="submit" className={buttonClass}>
              Send the link
            </button>
          </form>
        </>
      )}
      <p className="mt-6 text-sm">
        <Link href="/login" className="text-muted hover:text-ink">
          Back to log in
        </Link>
      </p>
    </AuthFrame>
  );
}
