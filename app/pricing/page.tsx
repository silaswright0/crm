import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd, faqJsonLd } from "@/components/json-ld";
import { PublicFooter } from "@/components/public-footer";
import { PublicNav } from "@/components/public-nav";
import { buttonClass } from "@/components/ui";
import { COMMON_QUESTIONS, PLAN_ROWS, PRO_MONTHLY, PRO_YEARLY } from "@/lib/plans";
import { appHref } from "@/lib/site";

export const dynamic = "force-dynamic";

const description = `MusterLog is free for boards, contacts, and import. Pro adds mail, automations, an MCP server for your own AI assistant, and the API for CA$${PRO_MONTHLY} a month or CA$${PRO_YEARLY} a year.`;

export const metadata: Metadata = {
  title: `Pricing: a CRM from CA$${PRO_MONTHLY} a month`,
  description,
  alternates: { canonical: "/pricing" },
  openGraph: { title: "Pricing · MusterLog", description, url: "/pricing" },
};

const billingQuestions = [
  {
    q: "How does yearly billing work?",
    a: `Pay CA$${PRO_YEARLY} once a year instead of CA$${PRO_MONTHLY} a month: about two months free. Switch between monthly and yearly from Manage billing in Settings.`,
  },
  { q: "How do I pay?", a: "By card, through Stripe. MusterLog never sees your card number. Invoices are in Manage billing." },
  {
    q: "What happens when I cancel?",
    a: "Pro stays on until the end of the period you paid for, then the book goes back to Free. Nothing is deleted; the Pro pages lock until you upgrade again.",
  },
  { q: "Is help with setup extra?", a: "No. The guides are free for everyone, and you can book a free setup call on any plan." },
];

function Mark({ on }: { on: boolean }) {
  return on ? (
    <span aria-label="Included">✓</span>
  ) : (
    <span aria-label="Not included" className="text-muted">
      –
    </span>
  );
}

export default function PricingPage() {
  const questions = [...billingQuestions, ...COMMON_QUESTIONS.filter((item) => !/cancel/i.test(item.q))];
  return (
    <main className="flex min-h-dvh flex-col bg-paper">
      <JsonLd data={faqJsonLd(questions)} />
      <section className="bg-sign text-paper">
        <div className="mx-auto flex max-w-6xl items-start justify-between gap-6 px-6 pt-6 sm:px-10">
          <Link href="/" className="font-sign text-[1.7rem] leading-none tracking-[-0.045em]">
            MusterLog
          </Link>
          <PublicNav />
        </div>
        <div className="mx-auto max-w-6xl px-6 pb-14 pt-12 sm:px-10">
          <h1 className="font-sign text-[clamp(3rem,8vw,5.5rem)] leading-[0.88] tracking-[-0.05em]">Pricing</h1>
          <p className="mt-5 max-w-xl text-lg leading-8 text-sign-muted">Start free. Upgrade when you want mail, automations, and MCP access for your assistant.</p>
        </div>
      </section>

      <section className="mx-auto w-full max-w-4xl px-6 py-12 sm:px-10">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="border border-line p-6">
            <h2 className="font-sign text-3xl tracking-[-0.03em]">Free</h2>
            <p className="mt-2 font-sign text-5xl tracking-[-0.04em]">CA$0</p>
            <p className="mt-2 text-sm text-muted">For as long as you like.</p>
            <Link href={appHref("/login?mode=signup")} className={`${buttonClass} mt-6 inline-block`}>
              Start free
            </Link>
          </div>
          <div className="border-2 border-sign p-6 shadow-[7px_7px_0_#102033]">
            <h2 className="font-sign text-3xl tracking-[-0.03em]">Pro</h2>
            <p className="mt-2 font-sign text-5xl tracking-[-0.04em]">
              CA${PRO_MONTHLY}
              <span className="ml-2 font-sans text-base tracking-normal text-muted">a month</span>
            </p>
            <p className="mt-2 text-sm text-muted">Or CA${PRO_YEARLY} a year, about two months free.</p>
            <Link href={appHref("/login?mode=signup")} className={`${buttonClass} mt-6 inline-block`}>
              Start free, upgrade in Settings
            </Link>
          </div>
        </div>

        <table className="mt-10 w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-ink">
              <th className="py-2 pr-4 font-mono text-[11px] font-normal text-muted">Feature</th>
              <th className="w-20 py-2 text-center font-mono text-[11px] font-normal text-muted">Free</th>
              <th className="w-20 py-2 text-center font-mono text-[11px] font-normal text-muted">Pro</th>
            </tr>
          </thead>
          <tbody>
            {PLAN_ROWS.map((row) => (
              <tr key={row.feature} className="border-b border-line">
                <td className="py-3 pr-4">{row.feature}</td>
                <td className="py-3 text-center">
                  <Mark on={row.free} />
                </td>
                <td className="py-3 text-center">
                  <Mark on={row.pro} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-sm text-muted">Prices are in Canadian dollars. Payment is handled by Stripe.</p>
      </section>

      <section className="border-t border-line">
        <div className="mx-auto w-full max-w-3xl px-6 py-12 sm:px-10">
          <h2 className="font-sign text-4xl leading-tight tracking-[-0.04em]">Questions</h2>
          <dl className="mt-6 divide-y divide-line border-y border-line">
            {questions.map((item) => (
              <div key={item.q} className="py-4">
                <dt className="font-medium">{item.q}</dt>
                <dd className="mt-1 text-sm leading-6 text-muted">{item.a}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
      <PublicFooter />
    </main>
  );
}
