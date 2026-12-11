import { PRIVATE_ROBOTS } from "@/lib/site";
import Link from "next/link";
import { completePasswordReset } from "@/lib/actions";
import { resetLinkValid } from "@/lib/password-reset";
import { AuthFrame } from "@/components/auth-frame";
import { buttonClass, fieldClass, labelClass } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Set a new password", robots: PRIVATE_ROBOTS };

const errors: Record<string, string> = {
  password: "Use 10 to 72 characters.",
  match: "The two passwords do not match.",
  slow: "Wait a few minutes, then try again.",
};

export default async function ResetPasswordPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { token } = await params;
  const query = await searchParams;
  const valid = await resetLinkValid(token);
  const error = query.error ? errors[query.error] : undefined;

  return (
    <AuthFrame>
      <h2 className="font-sign text-2xl tracking-[-0.03em]">Set a new password</h2>
      {valid ? (
        <>
          <p className="mt-2 text-sm leading-6 text-muted">Saving it signs out every other session on this account.</p>
          {error ? <p className="mt-4 text-sm text-lacquer">{error}</p> : null}
          <form action={completePasswordReset} className="mt-6 space-y-4">
            <input type="hidden" name="token" value={token} />
            <label className="block">
              <span className={labelClass}>New password</span>
              <input name="password" type="password" required minLength={10} autoComplete="new-password" className={fieldClass} />
            </label>
            <label className="block">
              <span className={labelClass}>Again</span>
              <input name="confirm" type="password" required minLength={10} autoComplete="new-password" className={fieldClass} />
            </label>
            <button type="submit" className={buttonClass}>
              Save the password
            </button>
          </form>
        </>
      ) : (
        <p className="mt-4 text-sm leading-6 text-lacquer">
          That reset link has expired or was already used.{" "}
          <Link href="/reset" className="underline underline-offset-2">
            Ask for a new one
          </Link>
          .
        </p>
      )}
    </AuthFrame>
  );
}
