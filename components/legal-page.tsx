import Link from "next/link";
import type { ReactNode } from "react";
import { LEGAL_UPDATED, legalDetails } from "@/lib/legal";
import { PublicFooter } from "@/components/public-footer";
import { PublicNav } from "@/components/public-nav";

/** Frame for the privacy policy and the terms: the sign, a readable column, and the footer. */
export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  const legal = legalDetails();
  return (
    <main className="flex min-h-dvh flex-col bg-paper">
      <section className="bg-sign text-paper">
        <div className="mx-auto flex max-w-6xl items-start justify-between gap-6 px-6 pt-6 sm:px-10">
          <Link href="/" className="font-mono text-[11px] text-sign-muted hover:text-paper">
            MusterLog
          </Link>
          <PublicNav />
        </div>
        <h1 className="mx-auto max-w-6xl px-6 pb-14 pt-8 font-sign text-[clamp(3.5rem,10vw,6.5rem)] leading-[0.82] tracking-[-0.05em] sm:px-10">
          {title}
        </h1>
      </section>
      <article className="legal mx-auto w-full max-w-3xl px-6 py-10 text-sm leading-7 text-ink sm:px-10">
        <p className="font-mono text-[11px] text-muted">Last updated {LEGAL_UPDATED}</p>
        {legal.missing.length > 0 && process.env.NODE_ENV !== "production" ? (
          <p className="mt-4 border-l-4 border-caution-line bg-caution px-4 py-3 text-caution-ink">
            Draft: set {legal.missing.join(", ")} on the server before launch. This note only shows on a local run.
          </p>
        ) : null}
        {children}
      </article>
      <PublicFooter />
    </main>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="font-sign text-2xl leading-tight tracking-[-0.03em]">{title}</h2>
      <div className="mt-3 space-y-3">{children}</div>
    </section>
  );
}
