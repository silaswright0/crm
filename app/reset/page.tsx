import Link from "next/link";
import { notFound } from "next/navigation";
import { requestPasswordReset } from "@/lib/actions";
import { passwordResetAvailable } from "@/lib/system-mail";
import { AuthFrame } from "@/components/auth-frame";
import { buttonClass, fieldClass, labelClass } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Reset your password · MusterLog" };

const errors: Record<string, string> = {
  email: "Use an email address.",
  slow: "Wait a few minutes, then try again.",
  link: "That reset link has expired or was already used. Ask for a new one.",
};

export default async function ResetRequestPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; error?: string }>;
}) {
  if (!passwordResetAvailable()) notFound();
  const params = await searchParams;
  const error = params.error ? errors[params.error] : undefined;

  return (
    <AuthFrame>
      <h2 className="font-sign text-2xl tracking-[-0.03em]">Reset your password</h2>
      {params.sent ? (
        <p className="mt-4 text-sm leading-6">
          If that email has an account, a reset link is on its way. It works for one hour. Check spam if it does not arrive in a few
          minutes.
        </p>
      ) : (
        <>
          <p className="mt-2 text-sm leading-6 text-muted">Enter the email you log in with. We will send a link to set a new password.</p>
          {error ? <p className="mt-4 text-sm text-lacquer">{error}</p> : null}
          <form action={requestPasswordReset} className="mt-6 space-y-4">
            <label className="block">
              <span className={labelClass}>Email</span>
              <input name="email" type="email" required autoComplete="email" className={fieldClass} />
            </label>
            <button type="submit" className={buttonClass}>
              Send the link
            </button>
          </form>
        </>
      )}
      <p className="mt-6 text-sm">
        <Link href="/" className="text-muted hover:text-ink">
          Back to log in
        </Link>
      </p>
    </AuthFrame>
  );
}
