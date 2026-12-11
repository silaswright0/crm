import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { JsonLd, faqJsonLd, productJsonLd } from "@/components/json-ld";
import { PublicFooter } from "@/components/public-footer";
import { PublicNav, featureHref } from "@/components/public-nav";
import { buttonClass } from "@/components/ui";
import { COMMON_QUESTIONS, PRO_MONTHLY } from "@/lib/plans";
import { workspaceContext } from "@/lib/session";

type HomeProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export const dynamic = "force-dynamic";

export const metadata: Metadata = { alternates: { canonical: "/" }, openGraph: { url: "/" } };

const features = [
  {
    slug: "crm",
    name: "Boards that flag stalled deals",
    text: "Sales and Onboarding boards with stages you can rename. A deal with nothing new for a week is marked quiet, so nothing goes cold unnoticed.",
  },
  {
    slug: "mail",
    name: "Mail from your own inbox",
    text: "Write to a client from their card, from your own address. Their recent letters sit beside the deal, so you never reply blind.",
  },
  {
    slug: "automations",
    name: "Follow-ups that send themselves",
    text: "When a deal reaches a stage, send a letter or move it on after a wait. Your website form can add cards straight to a board.",
  },
  {
    slug: "mcp",
    name: "An AI assistant that knows your book",
    text: "Connect Claude or another assistant over MCP. Ask who is waiting on a reply, draft the follow-up, or log the call.",
  },
];

const steps = [
  { name: "Bring your contacts", text: "Import a spreadsheet, an export from another CRM, or your phone's contacts. You see a preview before anything is saved." },
  { name: "Put deals on the board", text: "Add a card for each deal, with the organization, the person, and the value. Move it when the conversation moves." },
  { name: "Let MusterLog watch", text: "Home shows this month against last, and lists every deal that has gone quiet, so you know who to call next." },
];

export default async function Home({ searchParams }: HomeProps) {
  if (await workspaceContext()) redirect("/counter");

  // The sign-in form used to live here; old links and bookmarks with its parameters go to /login.
  const params = await searchParams;
  const legacy = ["mode", "error", "notice"].filter((key) => typeof params[key] === "string");
  if (legacy.length > 0) {
    redirect(`/login?${new URLSearchParams(legacy.map((key) => [key, params[key] as string])).toString()}`);
  }

  return (
    <main className="flex min-h-dvh flex-col bg-paper">
      <JsonLd data={productJsonLd()} />
      <JsonLd data={faqJsonLd(COMMON_QUESTIONS)} />
      <section className="overflow-hidden bg-sign text-paper">
        <div className="mx-auto flex max-w-6xl items-start justify-between gap-6 px-6 pt-6 sm:px-10">
          <p className="font-sign text-[1.7rem] leading-none tracking-[-0.045em]">MusterLog</p>
          <PublicNav />
        </div>
        <div className="mx-auto max-w-6xl px-6 pb-16 pt-14 sm:px-10 sm:pt-20">
          <h1 className="max-w-4xl font-sign text-[clamp(3rem,8.5vw,6.5rem)] leading-[0.88] tracking-[-0.05em]">
            The small-business CRM that flags stalled deals.
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-8 text-sign-muted">
            Sales and onboarding boards, mail from your own inbox, follow-ups that send themselves, and an AI assistant. Free to start; Pro
            is CA${PRO_MONTHLY} a month.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Link href="/login?mode=signup" className="border-2 border-paper bg-paper px-5 py-2.5 text-sm font-medium text-sign hover:bg-transparent hover:text-paper">
              Start free
            </Link>
            <Link href="/pricing" className="text-sm text-sign-muted underline underline-offset-4 hover:text-paper">
              See pricing
            </Link>
          </div>
        </div>
      </section>

      <section className="mx-auto w-full max-w-6xl px-6 py-16 sm:px-10">
        <h2 className="max-w-2xl font-sign text-4xl leading-tight tracking-[-0.04em]">What a small team needs, and nothing it doesn&apos;t</h2>
        <div className="mt-8 grid gap-4 sm:grid-cols-2">
          {features.map((feature) => (
            <Link key={feature.slug} href={featureHref(feature.slug)} className="block border border-line bg-paper p-6 hover:border-ink">
              <h3 className="font-sign text-2xl leading-tight tracking-[-0.03em]">{feature.name}</h3>
              <p className="mt-3 text-sm leading-6 text-muted">{feature.text}</p>
              <p className="mt-4 font-mono text-[11px] text-lacquer">More →</p>
            </Link>
          ))}
        </div>
        <p className="mt-6 text-sm text-muted">
          Building something of your own?{" "}
          <Link href="/help/api" className="underline underline-offset-2 hover:text-ink">
            The REST API
          </Link>{" "}
          connects your website, your code, or Zapier.
        </p>
      </section>

      <section className="border-y border-line bg-paper-2">
        <div className="mx-auto w-full max-w-6xl px-6 py-16 sm:px-10">
          <h2 className="font-sign text-4xl leading-tight tracking-[-0.04em]">Up and running in an afternoon</h2>
          <ol className="mt-8 grid gap-8 sm:grid-cols-3">
            {steps.map((step, index) => (
              <li key={step.name}>
                <p className="font-mono text-[11px] text-muted">{String(index + 1).padStart(2, "0")}</p>
                <h3 className="mt-2 font-sign text-2xl leading-tight tracking-[-0.03em]">{step.name}</h3>
                <p className="mt-2 text-sm leading-6 text-muted">{step.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mx-auto grid w-full max-w-6xl gap-10 px-6 py-16 sm:px-10 lg:grid-cols-2">
        <div>
          <h2 className="font-sign text-4xl leading-tight tracking-[-0.04em]">Made for Canadian small businesses</h2>
          <p className="mt-4 text-sm leading-7 text-muted">
            Your book is hosted in Canada and handled under Canada&apos;s privacy law (PIPEDA). Prices are in Canadian dollars, with no
            exchange-rate surprises. The guides cover Canada&apos;s anti-spam law (CASL), so your follow-ups stay on the right side of it.
          </p>
        </div>
        <div>
          <h2 className="font-sign text-4xl leading-tight tracking-[-0.04em]">Simple pricing</h2>
          <p className="mt-4 text-sm leading-7 text-muted">
            The boards, contacts, and import are free. Pro adds mail, automations, the AI assistant, and the API for CA${PRO_MONTHLY} a
            month, or less by the year. Cancel any time.
          </p>
          <Link href="/pricing" className={`${buttonClass} mt-5 inline-block`}>
            Compare plans
          </Link>
        </div>
      </section>

      <section className="border-t border-line">
        <div className="mx-auto w-full max-w-3xl px-6 py-16 sm:px-10">
          <h2 className="font-sign text-4xl leading-tight tracking-[-0.04em]">Questions</h2>
          <dl className="mt-6 divide-y divide-line border-y border-line">
            {COMMON_QUESTIONS.map((item) => (
              <div key={item.q} className="py-4">
                <dt className="font-medium">{item.q}</dt>
                <dd className="mt-1 text-sm leading-6 text-muted">{item.a}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-10 flex flex-wrap items-center gap-4">
            <Link href="/login?mode=signup" className={`${buttonClass} inline-block`}>
              Start free
            </Link>
            <Link href="/help" className="text-sm text-muted underline underline-offset-2 hover:text-ink">
              Read the guides
            </Link>
          </div>
        </div>
      </section>
      <PublicFooter />
    </main>
  );
}
