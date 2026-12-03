import type { Metadata } from "next";
import { LEGAL } from "@/app/lib/legal";
import { LegalDocument } from "@/app/lib/legal-document";
import { PRIVACY_MARKDOWN } from "./privacy-text";

export const metadata: Metadata = { title: "Privacy Policy" };

export default function PrivacyPage() {
  return <LegalDocument title="Privacy Policy" effective={LEGAL.privacyEffective} markdown={PRIVACY_MARKDOWN} />;
}
