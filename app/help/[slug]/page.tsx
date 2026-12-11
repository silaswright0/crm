import Link from "next/link";
import { notFound } from "next/navigation";
import { HelpFrame } from "@/components/help-page";
import { HELP_ARTICLES, helpArticle, helpContext } from "@/lib/help-articles";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props) {
  const article = helpArticle((await params).slug);
  return { title: article ? `${article.title} · MusterLog help` : "Help · MusterLog" };
}

export default async function HelpArticlePage({ params }: Props) {
  const article = helpArticle((await params).slug);
  if (!article) notFound();
  const index = HELP_ARTICLES.indexOf(article);
  const next = HELP_ARTICLES[index + 1];

  return (
    <HelpFrame
      title={article.title}
      kicker={
        <Link href="/help" className="hover:text-paper">
          ← Help · {article.group}
        </Link>
      }
    >
      <p className="text-base text-muted">{article.summary}</p>
      {article.body(helpContext())}
      {next ? (
        <p className="mt-10 text-sm">
          <span className="font-mono text-[11px] text-muted">Next </span>
          <Link href={`/help/${next.slug}`} className="underline underline-offset-2 hover:text-lacquer">
            {next.title}
          </Link>
        </p>
      ) : null}
    </HelpFrame>
  );
}
