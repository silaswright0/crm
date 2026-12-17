import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { JsonLd, faqJsonLd, productJsonLd } from "@/components/json-ld";
import { PublicFooter } from "@/components/public-footer";
import { PublicNav, featureHref } from "@/components/public-nav";
import { buttonClass } from "@/components/ui";
import { legalDetails } from "@/lib/legal";
import { COMMON_QUESTIONS, PRO_MONTHLY } from "@/lib/plans";
import { appHref } from "@/lib/site";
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
    text: "Write to a client right from the app, or from your agent. Their recent letters sit beside the deal, so you never reply blind.",
  },
  {
    slug: "automations",
    name: "Follow-ups that send themselves",
    text: "When a deal reaches a stage, send a letter or move it on after a timer. Your website form can add cards straight to a board.",
  },
  {
    slug: "mcp",
    name: "Bring your own AI assistant",
    text: "MusterLog has an MCP server, so Claude or another assistant you already use can work in your book: find who is waiting on a reply, draft the follow-up, or log the call.",
  },
];

/** Where "Book a free call" goes: a booking page if one is set, else an email to the contact address. */
function callHref() {
  const booking = process.env.ONBOARDING_CALL_URL?.trim();
  if (booking) return booking;
  const contact = legalDetails().contact;
  if (contact) return `mailto:${contact}?subject=${encodeURIComponent("Free onboarding call")}`;
  return "/help";
}

/** How an export's own column names land in MusterLog: the mapping the import preview shows. */
const mapping = [
  { from: "Company", to: "Organization" },
  { from: "Full Name", to: "Person" },
  { from: "E-mail Address", to: "Email" },
  { from: "Deal Stage", to: "Stage" },
  { from: "Amount", to: "Value" },
];

const importPoints = [
  "CSV, Excel, vCard, and JSON, from a spreadsheet, your phone, Google or Apple contacts, or another CRM's export.",
  "Columns are matched for you, whatever your old tool called them. You check a preview before anything is saved.",
  "Repeats are combined, not doubled. Deals land on the right stage, with their organization and person linked.",
  "Changed your mind? Undo the whole import for 24 hours.",
];

const callPoints = [
  "We bring your contacts and deals across with you, from whatever you use now.",
  "We set up your stages to match how you actually sell.",
  "We connect your mailbox and your first follow-up, so it runs on its own.",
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
        {/* On a phone the nav takes its own row under the name, so Log in stays beside it. */}
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-4 px-6 pt-6 sm:px-10">
          <p className="font-sign text-[1.7rem] leading-none tracking-[-0.045em]">MusterLog</p>
          <div className="order-last w-full sm:order-none sm:w-auto sm:flex-1 [&>nav]:justify-start sm:[&>nav]:justify-end">
            <PublicNav login={false} />
          </div>
          <Link href={appHref("/login")} className="shrink-0 border border-sign-muted/60 px-3 py-1.5 text-sm text-paper hover:border-paper">
            Log in
          </Link>
        </div>
        <div className="mx-auto max-w-6xl px-6 pb-16 pt-14 sm:px-10 sm:pt-20">
          <h1 className="max-w-4xl font-sign text-[clamp(3rem,8.5vw,6.5rem)] leading-[0.88] tracking-[-0.05em]">
            The small-business CRM that flags stalled deals.
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-8 text-sign-muted">
            Sales and onboarding boards, mail from your own inbox, follow-ups that send themselves, and an MCP server for the AI assistant you already use. Free to start; Pro
            is CA${PRO_MONTHLY} a month.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Link href={appHref("/login?mode=signup")} className="border-2 border-paper bg-paper px-5 py-2.5 text-sm font-medium text-sign hover:bg-transparent hover:text-paper">
              Start free
            </Link>
            <a href={callHref()} className="border-2 border-sign-muted/60 px-5 py-2.5 text-sm font-medium text-paper hover:border-paper">
              Book a free setup call
            </a>
          </div>
          <p className="mt-5 text-sm text-sign-muted">
            Moving from a spreadsheet or another CRM? Import it in minutes, or we&apos;ll do it with you on the call.{" "}
            <Link href={appHref("/login")} className="underline underline-offset-4 hover:text-paper">
              Already have a book? Log in
            </Link>
          </p>
        </div>
      </section>

      <section className="mx-auto w-full max-w-6xl px-6 py-16 sm:px-10">
        <h2 className="sr-only">Features</h2>
        <div className="grid gap-4 sm:grid-cols-2">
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

      <section id="import" className="border-y border-line bg-paper-2">
        <div className="mx-auto grid w-full max-w-6xl items-center gap-10 px-6 py-16 sm:px-10 lg:grid-cols-[1fr_minmax(0,26rem)]">
          <div>
            <p className="font-mono text-[11px] text-lacquer">Switching is free</p>
            <h2 className="mt-2 max-w-xl font-sign text-4xl leading-tight tracking-[-0.04em]">Bring everything with you, in one go</h2>
            <ul className="mt-6 space-y-3">
              {importPoints.map((point) => (
                <li key={point} className="flex gap-3 text-sm leading-6 text-muted">
                  <span aria-hidden="true" className="mt-2.5 h-px w-3 shrink-0 bg-lacquer" />
                  {point}
                </li>
              ))}
            </ul>
            <Link href="/help/import" className="mt-6 inline-block text-sm text-lacquer underline underline-offset-2 hover:text-lacquer-deep">
              How importing works
            </Link>
          </div>
          <figure className="border border-sign bg-paper shadow-[6px_6px_0_#102033]">
            <figcaption className="flex items-baseline justify-between border-b border-line px-4 py-3">
              <span className="font-sign text-lg tracking-[-0.02em]">Import preview</span>
              <span className="font-mono text-[11px] text-muted">old-crm-export.csv</span>
            </figcaption>
            <table className="w-full text-sm">
              <thead>
                <tr className="font-mono text-[11px] text-muted">
                  <th scope="col" className="px-4 pb-1 pt-3 text-left font-normal">Your column</th>
                  <th scope="col" className="px-4 pb-1 pt-3 text-left font-normal">Becomes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {mapping.map((row) => (
                  <tr key={row.from}>
                    <td className="px-4 py-2 text-muted">{row.from}</td>
                    <td className="px-4 py-2">→ {row.to}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="border-t border-line px-4 py-3 font-mono text-[11px] text-steady">214 people · 38 organizations · 41 deals ready</p>
          </figure>
        </div>
      </section>

      <section id="setup-call" className="bg-sign text-paper">
        <div className="mx-auto grid w-full max-w-6xl gap-10 px-6 py-16 sm:px-10 lg:grid-cols-2">
          <div>
            <p className="font-mono text-[11px] text-sign-muted">Free, for every new book</p>
            <h2 className="mt-2 font-sign text-4xl leading-tight tracking-[-0.04em]">A setup call with a real person</h2>
            <p className="mt-4 max-w-lg text-sm leading-7 text-sign-muted">
              Book a free call and we&apos;ll set MusterLog up with you, on screen. Free plan or Pro, there&apos;s no charge and no sales pitch.
            </p>
            <a href={callHref()} className="mt-6 inline-block border-2 border-paper bg-paper px-5 py-2.5 text-sm font-medium text-sign hover:bg-transparent hover:text-paper">
              Book a free setup call
            </a>
          </div>
          <ol className="space-y-5 lg:pt-6">
            {callPoints.map((point, index) => (
              <li key={point} className="flex gap-4">
                <span className="font-mono text-[11px] text-sign-muted">{String(index + 1).padStart(2, "0")}</span>
                <span className="text-sm leading-6">{point}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="border-b border-line">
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

      <section>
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
            <Link href={appHref("/login?mode=signup")} className={`${buttonClass} inline-block`}>
              Start free
            </Link>
            <a href={callHref()} className="text-sm text-lacquer underline underline-offset-2 hover:text-lacquer-deep">
              Book a free setup call
            </a>
            <Link href={appHref("/login")} className="text-sm text-muted underline underline-offset-2 hover:text-ink">
              Log in
            </Link>
          </div>
        </div>
      </section>
      <PublicFooter />
    </main>
  );
}
