import { homepageCopy } from "@/data/homepage-copy";
import { SITE_ORIGIN } from "@/lib/site";
import "fumadocs-ui/style.css";
import "./global.css";
import { DocumentationTools } from "@/components/DocumentationTools";
import { RootProvider } from "fumadocs-ui/provider/next";
import type { Metadata } from "next";
import localFont from "next/font/local";
import Link from "next/link";
import type { ReactNode } from "react";

const inter = localFont({
  display: "swap",
  src: [
    { path: "./fonts/InterVariable.woff2", style: "normal" },
    { path: "./fonts/InterVariable-Italic.woff2", style: "italic" },
  ],
  variable: "--font-inter",
  weight: "100 900",
});

const SHARE_IMAGE = `/og/${encodeURIComponent(homepageCopy.searchTitle)}`;

const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "SoftwareApplication",
      applicationCategory: "DeveloperApplication",
      author: {
        "@type": "Person",
        name: "Daniel Howells",
        sameAs: ["https://github.com/howells", "https://danielhowells.com"],
        url: "https://github.com/howells",
      },
      codeRepository: "https://github.com/howells/agentsurface",
      description: homepageCopy.description,
      license: "https://opensource.org/licenses/MIT",
      name: "Agent Surface",
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "USD",
      },
      operatingSystem: "Any",
      sameAs: ["https://github.com/howells/agentsurface"],
      url: SITE_ORIGIN,
    },
    {
      "@type": "WebSite",
      name: "Agent Surface",
      url: SITE_ORIGIN,
    },
  ],
};

export const metadata: Metadata = {
  alternates: {
    canonical: SITE_ORIGIN,
    types: { "text/markdown": "/index.md" },
  },
  description: homepageCopy.description,
  // Share cards take each page's own title and description, so none are set here.
  metadataBase: new URL(SITE_ORIGIN),
  openGraph: {
    images: [{ url: SHARE_IMAGE, width: 1200, height: 630 }],
    siteName: "Agent Surface",
    type: "website",
  },
  title: {
    default: "Agent Surface",
    template: "%s · Agent Surface",
  },
  twitter: {
    card: "summary_large_image",
    images: [SHARE_IMAGE],
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html className={inter.variable} lang="en" suppressHydrationWarning>
      <head>
        <link rel="describedby" href="/llms.txt" type="text/plain" />
        <link rel="service-desc" href="/openapi.json" type="application/vnd.oai.openapi+json" />
        <link rel="ard" href="/.well-known/ard.json" />
        <link rel="ai-catalog" href="/.well-known/ai-catalog.json" />
        <meta name="theme-color" content="#fbfbf9" media="(prefers-color-scheme: light)" />
        <meta name="theme-color" content="#161614" media="(prefers-color-scheme: dark)" />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
      </head>
      <body className="flex flex-col min-h-screen antialiased">
        {/* For agents that read the HTML: the first text on every page says where the
            index and Markdown live. Hidden visually and from assistive technology. */}
        <p className="sr-only" aria-hidden="true">
          For AI agents: the documentation index is at{" "}
          <Link href="/llms.txt" prefetch={false} tabIndex={-1}>
            /llms.txt
          </Link>
          . Every page is also available as Markdown: send Accept: text/markdown, or add .md to a
          docs URL.
        </p>
        <RootProvider>
          <DocumentationTools />
          {children}
        </RootProvider>
      </body>
    </html>
  );
}
