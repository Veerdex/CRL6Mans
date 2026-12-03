import type { Metadata } from "next";
import { PublicDocFrame } from "@/app/lib/legal-document";
import { EpicNotices } from "@/app/lib/epic-notices-block";
import { getRulesMarkdown, getSeasonMinMmr } from "@/app/dashboard/rules/rules-content";
import { RulesEditorShell, RulesMarkdownBody } from "@/app/dashboard/rules/rules-editable";
import { filterRulesMarkdown, seasonRulesContext } from "@/app/dashboard/rules/rules-filter";

export const metadata: Metadata = { title: "Rules" };

// The read-only public copy of /dashboard/rules. The Terms incorporate the
// Rules, so they have to be readable before logging in. Editing stays on the
// dashboard page.
export default async function PublicRulesPage() {
  const [markdown, { minMmr2v2, minMmr3v3 }] = await Promise.all([getRulesMarkdown(), getSeasonMinMmr()]);
  const displayMarkdown = filterRulesMarkdown(markdown, seasonRulesContext(minMmr2v2, minMmr3v3));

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
