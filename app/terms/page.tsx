import type { Metadata } from "next";
import { LEGAL } from "@/app/lib/legal";
import { LegalDocument } from "@/app/lib/legal-document";
import { TERMS_MARKDOWN } from "./terms-text";

export const metadata: Metadata = { title: "Terms of Service" };

export default function TermsPage() {
  return <LegalDocument title="Terms of Service" effective={LEGAL.termsEffective} markdown={TERMS_MARKDOWN} />;
}
