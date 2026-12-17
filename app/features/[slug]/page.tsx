import type { Metadata } from "next";
import Link from "next/link";
import { PublicFooter } from "@/components/public-footer";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { PublicNav, publicFeatures, type FeatureSlug } from "@/components/public-nav";
import { buttonClass } from "@/components/ui";
import { PRO_MONTHLY } from "@/lib/plans";
import { appHref } from "@/lib/site";
import { db } from "@/lib/db";
import { workspaces } from "@/lib/db/schema";

export const dynamic = "force-dynamic";

const premium = new Set<FeatureSlug>(["mail", "automations", "mcp"]);

type FeatureCopy = { title: string; lede: string; intro: string[]; points: string[]; guide: { slug: string; label: string } };

const copy: Record<FeatureSlug, FeatureCopy> = {
  crm: {
    title: "CRM",
    lede: "See the deal that stalled, before it goes cold.",
    intro: [
      "A pipeline only helps if a stuck deal is obvious. MusterLog gives a small business two boards: Sales, for the deals you are chasing, and Onboarding, for the customers who said yes. Each deal is a card that moves from stage to stage as the conversation moves.",
      "Every card keeps its own timeline of notes, mail, and moves, and one clear next step with a due date. When an open deal has had nothing new for a week, MusterLog marks it quiet and puts it on Home, so the deal you meant to chase does not slip away.",
    ],
    points: [
      "Sales stages New, Talking, Proposal, Won, and Lost, and Onboarding stages Welcome, Setup, First win, and Steady, all renamable",
      "Board and list views, drag to move, and a search that finds people, companies, and deals",
      "Quiet-deal alerts after 7 days, and a next action with a due date on every card",
      "An onboarding checklist on each new customer, so setup steps are not forgotten",
      "People and organizations with full timelines, and import from spreadsheets, other CRMs, or your phone",
      "A Home page that compares this month's new deals and their value with last month's",
    ],
    guide: { slug: "boards", label: "How the boards work" },
  },
  mail: {
    title: "Mail",
    lede: "Write the follow-up where the deal already lives.",
    intro: [
      "Switching between your inbox and your CRM is how replies get missed. Connect your own mailbox to MusterLog and write to a client straight from their card, from your own address, through your own provider.",
      "Letters with each person land on their timeline, beside their deals, so the history is there when you write. Connect your own AI assistant over MCP and it can go further: list everyone waiting on a reply, longest wait first, and read the conversation with quoted history trimmed before drafting your answer.",
    ],
    points: [
      "Send from your own address: Gmail, Google Workspace, iCloud, Fastmail, Yahoo, Zoho, and other SMTP providers",
      "Read your inbox beside the deal it belongs to",
      "With the assistant or the API: everyone waiting on a reply, longest wait first",
      "Every letter on the person's timeline, so the whole team sees the history",
      "Your mailbox password is stored encrypted, and you can disconnect at any time",
    ],
    guide: { slug: "mail", label: "Connecting your mailbox" },
  },
  automations: {
    title: "Automations",
    lede: "Follow-ups and card moves that run on their own.",
    intro: [
      "Most deals are lost to silence, not to a no. MusterLog automations send the follow-up you would have meant to send, on time, every time. A stage rule runs when a card arrives in a stage: it can email the person after a timer, move the card on after a timer, or both.",
      "Webhook rules connect the rest of your tools. Point a contact form, a booking tool, or Zapier at MusterLog and every new enquiry becomes a card on your Sales or Onboarding board, with the person and company added for you. If the same person comes back, MusterLog adds a note to their open card instead of making a duplicate.",
    ],
    points: [
      "Stage rules: send a letter, move the card, or both, on a timer of whole days and hours, up to 90 days",
      "Webhook rules: add a card from your website form, send a welcome letter, or both",
      "Repeat enquiries become notes on the open card, not duplicates",
      "Moving a card away cancels what was waiting for it",
      "Letters go out from your own mailbox, on the hour",
    ],
    guide: { slug: "automations", label: "Setting up automations" },
  },
  mcp: {
    title: "MCP",
    lede: "Connect the AI assistant you already use to your deals, mail, and automations.",
    intro: [
      "MusterLog includes an MCP server, the open standard AI assistants such as Claude use to work with other tools. MusterLog has no AI of its own: you bring the assistant, with your own account for it. Connect it once and it can work in the same book you use: look someone up, read the conversation before you reply, log a call, or move a deal.",
      "The assistant only sees your book, and only while its token is valid. Before writing to someone it can pull the whole context in one step: the person, their company, open deals, recent letters with quotes trimmed, and anything already scheduled to them.",
    ],
    points: [
      "Ask questions like \"Who is waiting on a reply?\" or \"Which deals went quiet this week?\"",
      "Draft and send follow-ups from your own mailbox, with the conversation already read",
      "Add people, cards, notes, and next actions by asking",
      "Create stage and webhook automations in plain words",
      "Works with Claude and any other assistant that supports MCP (you need your own account for it); a REST API is there for your own code",
    ],
    guide: { slug: "mcp", label: "Connecting an assistant" },
  },
};

function isFeatureSlug(slug: string): slug is FeatureSlug {
  return publicFeatures.some((feature) => feature.slug === slug);
}

/** Page titles in the words people search with; the page itself keeps its short heading. */
const SEARCH_TITLES: Record<FeatureSlug, string> = {
  crm: "Sales pipeline CRM for small businesses",
  mail: "CRM email from your own inbox",
  automations: "Follow-up email automations and webhooks",
  mcp: "CRM with an MCP server for AI assistants",
};

export function generateStaticParams() {
  return publicFeatures.map((feature) => ({ slug: feature.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  if (!isFeatureSlug(slug)) return {};
  const feature = copy[slug];
  const title = SEARCH_TITLES[slug];
  const description = `${feature.lede} ${feature.intro[0]}`.slice(0, 300);
  return {
    title,
    description,
    alternates: { canonical: `/features/${slug}` },
    openGraph: { title: `${title} · MusterLog`, description, url: `/features/${slug}` },
    twitter: { title: `${title} · MusterLog`, description },
  };
}

async function onProPlan() {
  const session = await auth();
  const workspaceId = session?.user?.workspaceId;
  if (!workspaceId) return false;
  const [workspace] = await db
    .select({ plan: workspaces.plan })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  return workspace?.plan === "pro";
}

export default async function FeaturePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!isFeatureSlug(slug)) notFound();
  const feature = copy[slug];
  const showPro = premium.has(slug) && !(await onProPlan());

  return (
    <main className="flex min-h-dvh flex-col bg-paper">
      <section className="bg-sign text-paper">
        <div className="mx-auto flex max-w-6xl items-start justify-between gap-6 px-6 pt-6 sm:px-10">
          <Link href="/" className="font-sign text-[1.7rem] leading-none tracking-[-0.045em]">
            MusterLog
          </Link>
          <PublicNav current={slug} />
        </div>
        <p className="mx-auto max-w-6xl px-6 pb-6 pt-8 font-sign text-[clamp(4.5rem,14vw,9rem)] leading-[0.76] tracking-[-0.06em] sm:px-10">
          {feature.title}
        </p>
        <h1 className="mx-auto max-w-6xl px-6 pb-14 font-sign text-[clamp(1.6rem,3.5vw,2.4rem)] leading-tight tracking-[-0.03em] text-sign-muted sm:px-10">
          {SEARCH_TITLES[slug]}
        </h1>
      </section>
      <section className="mx-auto grid w-full max-w-6xl gap-10 px-6 py-12 sm:px-10 lg:grid-cols-[1.2fr_1fr]">
        <div>
          <p className="font-sign text-[2rem] leading-[1.05] tracking-[-0.035em]">{feature.lede}</p>
          {feature.intro.map((paragraph) => (
            <p key={paragraph.slice(0, 24)} className="mt-4 text-sm leading-7 text-muted">
              {paragraph}
            </p>
          ))}
          {showPro ? (
            <p className="mt-5 border-l-4 border-lacquer pl-4 text-sm leading-6">
              Part of{" "}
              <Link href="/pricing" className="underline underline-offset-2">
                Pro
              </Link>
              , from CA${PRO_MONTHLY} a month.
            </p>
          ) : null}
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Link href={appHref("/login?mode=signup")} className={`${buttonClass} inline-block`}>
              Start free
            </Link>
            <Link href={`/help/${feature.guide.slug}`} className="text-sm text-muted underline underline-offset-2 hover:text-ink">
              {feature.guide.label}
            </Link>
          </div>
        </div>
        <div>
          <h2 className="font-mono text-[11px] text-muted">What you can do</h2>
          <ul className="mt-3 divide-y divide-line border-y border-line">
            {feature.points.map((point) => (
              <li key={point} className="py-3 text-sm leading-6">
                {point}
              </li>
            ))}
          </ul>
        </div>
      </section>
      <PublicFooter />
    </main>
  );
}
