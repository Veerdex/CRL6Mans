import { EPIC_MARKETING_NOTICES, EPIC_RULES_NOTICES } from "@/app/lib/epic-notices";

// `rules` shows all three statements, `marketing` the two Epic requires on
// promotional material. Epic asks for them to be clearly visible, so this is
// never collapsed or hidden behind a toggle.
export function EpicNotices({ variant, className = "" }: { variant: "rules" | "marketing"; className?: string }) {
  const notices = variant === "rules" ? EPIC_RULES_NOTICES : EPIC_MARKETING_NOTICES;
  return (
    <div className={`rounded-lg border border-zinc-700 bg-zinc-900/60 p-4 space-y-2 text-xs leading-relaxed text-zinc-300 ${className}`}>
      {notices.map((n) => (
        <p key={n}>{n}</p>
      ))}
    </div>
  );
}
