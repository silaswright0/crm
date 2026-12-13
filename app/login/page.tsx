import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { login, signup } from "@/lib/actions";
import { workspaceContext } from "@/lib/session";
import { appUrl } from "@/lib/site";
import { passwordResetAvailable } from "@/lib/system-mail";
import { AuthFrame } from "@/components/auth-frame";
import { buttonClass, fieldClass, labelClass } from "@/components/ui";

const notices: Record<string, string> = {
  reset: "Your password is saved. Log in with the new one.",
  deleted: "Your account and everything in it are deleted.",
};

const errors: Record<string, string> = {
  missing: "Name, a password, and a workspace name.",
  email: "Use an email address.",
  password: "Use 10 to 72 characters.",
  slow: "Wait a few minutes, then try again.",
  CredentialsSignin: "That email and password do not match a book.",
  opened: "The book is open. Log in with that email.",
  unavailable: "The book could not be opened. Log in if this email is already yours.",
};

type HomeProps = { searchParams: Promise<{ mode?: string; error?: string; notice?: string }> };

/** The sign-in and sign-up form. Search engines are sent to the home page instead. */
export async function generateMetadata({ searchParams }: HomeProps): Promise<Metadata> {
  const params = await searchParams;
  return {
    title: params.mode === "signup" ? "Open a workspace" : "Log in",
    alternates: { canonical: `${appUrl()}/login` },
    robots: { index: false, follow: true },
  };
}

export default async function LoginPage({
  searchParams,
}: HomeProps) {
  // Check the account still exists, not just the cookie: a session for a deleted user or workspace
  // would otherwise bounce between here and /counter forever.
  if (await workspaceContext()) redirect("/counter");

  const params = await searchParams;
  const mode = params.mode === "signup" ? "signup" : "login";
  const error = params.error ? errors[params.error] : undefined;
  const notice = params.notice ? notices[params.notice] : undefined;
  const canReset = passwordResetAvailable();

  return (
    <AuthFrame lede="See the deal that stalled, before it goes cold.">
          <div className="flex gap-5 text-sm">
            <Link href="/login" className={mode === "login" ? "border-b-2 border-ink pb-0.5" : "text-muted"}>
              Log in
            </Link>
            <Link href="/login?mode=signup" className={mode === "signup" ? "border-b-2 border-ink pb-0.5" : "text-muted"}>
              Open a workspace
            </Link>
          </div>
          {notice ? <p className="mt-4 text-sm">{notice}</p> : null}
          {error ? <p className="mt-4 text-sm text-lacquer">{error}</p> : null}
          {mode === "signup" ? (
            <form action={signup} className="mt-6 space-y-4">
              <Field name="name" label="Your name" autoComplete="name" />
              <Field name="email" label="Email" type="email" autoComplete="email" />
              <Field name="password" label="Password" type="password" autoComplete="new-password" minLength={10} />
              <Field name="workspace" label="Workspace" autoComplete="organization" />
              <button type="submit" className={buttonClass}>
                Open the book
              </button>
              <p className="text-xs leading-5 text-muted">
                By opening a workspace you agree to the{" "}
                <Link href="/terms" className="underline underline-offset-2 hover:text-ink">
                  Terms
                </Link>{" "}
                and{" "}
                <Link href="/privacy" className="underline underline-offset-2 hover:text-ink">
                  Privacy policy
                </Link>
                .
              </p>
            </form>
          ) : (
            <form action={login} className="mt-6 space-y-4">
              <Field name="email" label="Email" type="email" autoComplete="email" />
              <Field name="password" label="Password" type="password" autoComplete="current-password" />
              <div className="flex items-center justify-between gap-4">
                <button type="submit" className={buttonClass}>
                  Enter
                </button>
                {canReset ? (
                  <Link href="/reset" className="text-sm text-muted hover:text-ink">
                    Forgot password?
                  </Link>
                ) : null}
              </div>
            </form>
          )}
    </AuthFrame>
  );
}

function Field({
  name,
  label,
  type = "text",
  autoComplete,
  minLength,
}: {
  name: string;
  label: string;
  type?: string;
  autoComplete?: string;
  minLength?: number;
}) {
  return (
    <label className="block">
      <span className={labelClass}>{label}</span>
      <input name={name} type={type} required minLength={minLength} autoComplete={autoComplete} className={fieldClass} />
    </label>
  );
}
