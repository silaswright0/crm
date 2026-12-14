import type { Metadata } from "next";
import { Bricolage_Grotesque, IBM_Plex_Mono, Public_Sans } from "next/font/google";
import { isStaging } from "@/lib/runtime";
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, indexable, siteUrl } from "@/lib/site";
import "./globals.css";

const sans = Public_Sans({
  subsets: ["latin"],
  variable: "--font-public",
});

const sign = Bricolage_Grotesque({
  subsets: ["latin"],
  variable: "--font-bricolage",
});

const mono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-plex",
});

export function generateMetadata(): Metadata {
  return {
    metadataBase: new URL(siteUrl()),
    title: { default: SITE_TITLE, template: `%s · ${SITE_NAME}` },
    description: SITE_DESCRIPTION,
    applicationName: SITE_NAME,
    openGraph: { type: "website", siteName: SITE_NAME, locale: "en_CA", title: SITE_TITLE, description: SITE_DESCRIPTION },
    twitter: { card: "summary_large_image", title: SITE_TITLE, description: SITE_DESCRIPTION },
    robots: indexable() ? { index: true, follow: true } : { index: false, follow: false },
  };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${sign.variable} ${mono.variable} h-full antialiased`}>
      <body className="min-h-full">
        {isStaging() ? (
          <p className="bg-caution px-4 py-1 text-center font-mono text-[11px] text-caution-ink">
            Staging: a test copy. Mail and posts are not sent; data here is not the live book.
          </p>
        ) : null}
        {children}
      </body>
    </html>
  );
}
