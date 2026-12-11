import { PRO_MONTHLY, PRO_YEARLY } from "@/lib/plans";
import { SITE_DESCRIPTION, SITE_NAME, siteUrl } from "@/lib/site";

/** Structured data for search engines. "<" is escaped so no value can close the script tag. */
export function JsonLd({ data }: { data: Record<string, unknown> }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}

/** What MusterLog is and costs, for the home page. Prices come from lib/plans.ts. */
export function productJsonLd() {
  const url = siteUrl();
  return {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "Organization", "@id": `${url}/#organization`, name: SITE_NAME, url },
      {
        "@type": "SoftwareApplication",
        name: SITE_NAME,
        url,
        description: SITE_DESCRIPTION,
        applicationCategory: "BusinessApplication",
        applicationSubCategory: "CRM",
        operatingSystem: "Web",
        publisher: { "@id": `${url}/#organization` },
        offers: [
          { "@type": "Offer", name: "Free", price: "0", priceCurrency: "CAD" },
          { "@type": "Offer", name: "Pro, monthly", price: PRO_MONTHLY, priceCurrency: "CAD" },
          { "@type": "Offer", name: "Pro, yearly", price: PRO_YEARLY, priceCurrency: "CAD" },
        ],
      },
    ],
  };
}

export function breadcrumbJsonLd(items: { name: string; path: string }[]) {
  const url = siteUrl();
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({ "@type": "ListItem", position: index + 1, name: item.name, item: `${url}${item.path}` })),
  };
}

export function faqJsonLd(questions: { q: string; a: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: questions.map((item) => ({ "@type": "Question", name: item.q, acceptedAnswer: { "@type": "Answer", text: item.a } })),
  };
}
