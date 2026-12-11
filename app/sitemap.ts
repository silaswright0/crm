import type { MetadataRoute } from "next";
import { publicFeatures } from "@/components/public-nav";
import { HELP_ARTICLES } from "@/lib/help-articles";
import { siteUrl } from "@/lib/site";

export const dynamic = "force-dynamic";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  const page = (path: string, priority: number, changeFrequency: "weekly" | "monthly" | "yearly") => ({
    url: `${base}${path}`,
    priority,
    changeFrequency,
  });
  return [
    page("/", 1, "weekly"),
    ...publicFeatures.map((feature) => page(`/features/${feature.slug}`, 0.8, "monthly")),
    page("/pricing", 0.9, "monthly"),
    page("/help", 0.7, "monthly"),
    ...HELP_ARTICLES.map((article) => page(`/help/${article.slug}`, 0.6, "monthly")),
    page("/privacy", 0.2, "yearly"),
    page("/terms", 0.2, "yearly"),
  ];
}
