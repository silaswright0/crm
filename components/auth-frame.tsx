import type { ReactNode } from "react";
import { PublicFooter } from "@/components/public-footer";
import { PublicNav } from "@/components/public-nav";

/** The sign and the card that the login, sign-up, and password reset forms sit in. */
export function AuthFrame({ children, lede }: { children: ReactNode; lede?: string }) {
  return (
    <main className="flex min-h-dvh flex-col bg-paper">
      <section className="overflow-hidden bg-sign text-paper">
        <div className="mx-auto flex max-w-6xl justify-end px-6 pt-6 sm:px-10">
          <PublicNav />
        </div>
        <h1 className="mx-auto max-w-6xl px-6 pb-20 pt-6 font-sign text-[clamp(5rem,18vw,10.5rem)] leading-[0.76] tracking-[-0.06em] sm:px-10">
          MusterLog
        </h1>
      </section>
      <section className="mx-auto flex max-w-6xl flex-col items-start gap-10 px-6 py-10 sm:px-10">
        {lede ? (
          <div className="max-w-md">
            <p className="font-sign text-[2rem] leading-[1.05] tracking-[-0.035em]">{lede}</p>
          </div>
        ) : null}
        <div className="w-full max-w-sm border-2 border-sign bg-paper p-5 shadow-[7px_7px_0_#102033]">{children}</div>
      </section>
      <PublicFooter />
    </main>
  );
}
