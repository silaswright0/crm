import Link from "next/link";
import { verifyEmailToken } from "@/lib/email-verification";
import { AuthFrame } from "@/components/auth-frame";
import { buttonClass } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Confirm your email · MusterLog" };

export default async function VerifyEmailPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const verified = await verifyEmailToken(token);

  return (
    <AuthFrame>
      <h2 className="font-sign text-2xl tracking-[-0.03em]">{verified ? "Email confirmed" : "Link expired"}</h2>
      {verified ? (
        <p className="mt-3 text-sm leading-6">Thanks. Your email is confirmed and every part of MusterLog is open to you.</p>
      ) : (
        <p className="mt-3 text-sm leading-6 text-lacquer">
          That link has expired or was already used. Log in and use &quot;Send a new link&quot; at the top of the page.
        </p>
      )}
      <Link href="/counter" className={`${buttonClass} mt-5 inline-block`}>
        Open MusterLog
      </Link>
    </AuthFrame>
  );
}
