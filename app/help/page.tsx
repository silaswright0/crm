import Link from "next/link";
import { HelpFrame } from "@/components/help-page";
import { HELP_ARTICLES, HELP_GROUPS } from "@/lib/help-articles";

export const metadata = {
  title: "Help",
  description: "Short guides to MusterLog: getting started, importing contacts, connecting mail, automations, the API, MCP, and billing.",
  alternates: { canonical: "/help" },
  openGraph: { title: "Help · MusterLog", description: "Short guides to MusterLog: getting started, importing contacts, connecting mail, automations, the API, MCP, and billing.", url: "/help" },
};
export const dynamic = "force-dynamic";

export default function HelpIndexPage() {
  return (
    <HelpFrame title="Help">
      <p className="text-muted">Short guides to getting set up and getting more out of MusterLog.</p>
      {HELP_GROUPS.map((group) => (
        <section key={group} className="mt-10">
          <h2 className="font-mono text-[11px] text-muted">{group}</h2>
          <ul className="mt-2 divide-y divide-line border-y border-line">
            {HELP_ARTICLES.filter((article) => article.group === group).map((article) => (
              <li key={article.slug}>
                <Link href={`/help/${article.slug}`} className="block py-3 hover:text-lacquer">
                  <span className="block font-sign text-xl leading-tight tracking-[-0.02em]">{article.title}</span>
                  <span className="mt-1 block text-muted">{article.summary}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </HelpFrame>
  );
}
