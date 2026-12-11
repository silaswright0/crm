import type { MetadataRoute } from "next";
import { indexable, siteUrl } from "@/lib/site";

export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  if (!indexable()) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: {
      userAgent: "*",
      allow: ["/", "/features/", "/pricing", "/help", "/privacy", "/terms"],
      // Everything behind login redirects anyway; this keeps crawlers from asking.
      disallow: ["/api/", "/reset", "/counter", "/sales", "/onboarding", "/people", "/organizations", "/cards", "/mail", "/automations", "/mcp", "/developers", "/settings", "/preview", "/agents"],
    },
    sitemap: `${siteUrl()}/sitemap.xml`,
    host: siteUrl(),
  };
}
