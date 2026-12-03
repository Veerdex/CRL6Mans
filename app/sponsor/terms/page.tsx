import type { Metadata } from "next";
import { LEGAL } from "@/app/lib/legal";
import { LegalDocument } from "@/app/lib/legal-document";
import { SPONSOR_TERMS_MARKDOWN } from "./terms-text";

export const metadata: Metadata = { title: "Sponsorship Terms" };

export default function SponsorTermsPage() {
  return <LegalDocument title="Sponsorship Terms" effective={LEGAL.termsEffective} markdown={SPONSOR_TERMS_MARKDOWN} />;
}
