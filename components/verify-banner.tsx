import { resendVerification } from "@/lib/actions";
import { Suspense } from "react";
import { PendingButton } from "@/components/pending-button";
import { VerifyStatus } from "@/components/verify-status";

/** Shown on every signed-in page until the account's email is confirmed. */
export function VerifyBanner({ email }: { email: string }) {
  return (
    <div role="status" className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 border-l-4 border-caution-line bg-caution px-4 py-3 text-sm text-caution-ink">
      <p className="min-w-0 flex-1 leading-6">
        <span className="font-medium">Confirm your email.</span> We sent a link to <span className="font-medium">{email}</span>. Until
        you open it you can use the boards, but not start Pro.
      </p>
      <form action={resendVerification}>
        <PendingButton
          className="border border-caution-ink px-3 py-1.5 text-sm text-caution-ink hover:bg-caution-ink hover:text-caution"
          pending="Sending…"
        >
          Send a new link
        </PendingButton>
      </form>
      <Suspense fallback={null}>
        <VerifyStatus />
      </Suspense>
    </div>
  );
}
