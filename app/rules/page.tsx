import type { Metadata } from "next";
import { PublicDocFrame } from "@/app/lib/legal-document";
import { EpicNotices } from "@/app/lib/epic-notices-block";
import { getRulesMarkdown } from "@/app/dashboard/rules/rules-content";
import { RulesEditorShell, RulesMarkdownBody } from "@/app/dashboard/rules/rules-editable";
import { filterRulesMarkdown, GENERAL_RULES_CONTEXT } from "@/app/dashboard/rules/rules-filter";

export const metadata: Metadata = { title: "Rules" };

// The read-only public copy of /dashboard/rules. The Terms incorporate the
// Rules, so they have to be readable before logging in. Editing stays on the
// dashboard page.
export default async function PublicRulesPage() {
  const displayMarkdown = filterRulesMarkdown(await getRulesMarkdown(), GENERAL_RULES_CONTEXT);

  return (
    <PublicDocFrame>
      <div className="space-y-10 text-zinc-300">
        <h1 className="text-3xl font-bold text-white">Rules</h1>
        <EpicNotices variant="rules" />
        <RulesEditorShell canEdit={false} markdown={displayMarkdown} displayMarkdown={displayMarkdown}>
          <RulesMarkdownBody />
        </RulesEditorShell>
      </div>
    </PublicDocFrame>
  );
}
