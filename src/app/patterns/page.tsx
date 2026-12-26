import type { Metadata } from "next";
import Link from "next/link";
import { PageIntro } from "@/components/PageIntro";
import { PatternStudio } from "@/components/PatternStudio";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { RILEY_DEFAULTS, decodeRiley } from "@/lib/riley";

export const metadata: Metadata = {
  alternates: { canonical: "/patterns", types: { "text/markdown": "/patterns.md" } },
  description:
    "Interactive Bridget Riley line-field studio and live Runtime UI Agent Bridge reference demo built with ui-sdk, WebMCP, and stageChanges.",
  title: "Pattern studio",
};

export default async function PatternsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === "string") {
      query.set(key, value);
    }
  }
  const initial = decodeRiley(query.toString(), RILEY_DEFAULTS);

  return (
    <>
      <SiteHeader />
      <main id="main" className="bg-fd-background text-fd-foreground">
        <PageIntro
          className="pb-8 pt-14"
          eyebrow="Pattern studio"
          title="Line fields, after Bridget Riley."
        >
          One curve, repeated. Change how it grows across the field, how it travels from line to
          line, and how it tightens along its length. Every control is also wired to a live{" "}
          <Link
            href="/docs/agentic-ui/runtime-ui-bridge"
            className="text-fd-foreground underline underline-offset-4 focus-ring"
          >
            Runtime UI Agent Bridge
          </Link>{" "}
          so you can preview and revert changes. In browsers with WebMCP, agents can inspect and
          adjust the same controls.
        </PageIntro>
        <section className="page-column pb-20">
          <PatternStudio initial={initial} />
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
