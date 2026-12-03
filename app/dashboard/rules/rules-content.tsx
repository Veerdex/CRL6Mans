import { supabaseAdmin } from "@/app/lib/supabase";
import { RulesEditorShell, RulesEditButton, RulesMarkdownBody } from "./rules-editable";
import { DEFAULT_RULES_MARKDOWN } from "./rules-default";
import { filterRulesMarkdown, type RulesContext } from "./rules-filter";
import { EpicNotices } from "@/app/lib/epic-notices-block";

export async function getRulesMarkdown(): Promise<string> {
  const { data } = await supabaseAdmin.from("league_settings").select("rules_markdown").single();
  return (data?.rules_markdown as string | null) ?? DEFAULT_RULES_MARKDOWN;
}


export async function RulesContent({
  canEdit,
  context,
}: {
  canEdit: boolean;
  context: RulesContext;
}) {
  const markdown = await getRulesMarkdown();
  const displayMarkdown = filterRulesMarkdown(markdown, context);
  return (
    <RulesEditorShell key={markdown} canEdit={canEdit} markdown={markdown} displayMarkdown={displayMarkdown}>
      <EpicNotices variant="rules" />
      <RulesEditButton />
      <RulesMarkdownBody />
    </RulesEditorShell>
  );
}
