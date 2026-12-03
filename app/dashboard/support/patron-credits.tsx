import { nameStyle } from "@/app/lib/name-glint";
import { PlayerAvatar } from "@/app/dashboard/player-avatar";

export type Patron = {
  name: string;
  discordId: string;
  avatar: string | null;
  color: string | null;
  outline: boolean;
  glint: string[] | null;
  border: string | null;
};
export type TierSection = { tier: string; rank: number; patrons: Patron[] };

// Ranks past the third reuse the last treatment rather than shrinking forever.
const TIERS = [
  { accent: "#605ef0", avatarPx: 40, gap: "gap-x-8 gap-y-4", text: "text-xl font-semibold text-white", dots: false },
  { accent: "#a855f7", avatarPx: 30, gap: "gap-x-6 gap-y-3", text: "text-lg font-medium text-zinc-100", dots: false },
  { accent: "#a1a1aa", avatarPx: 0, gap: "gap-y-1", text: "text-sm text-zinc-400", dots: true },
];

function Name({ p, className = "" }: { p: Patron; className?: string }) {
  const s = nameStyle(p.color, p.outline, p.glint);
  return (
    <span className={`min-w-0 truncate ${s.className} ${className}`} style={s.style}>
      {p.name}
    </span>
  );
}

// One panel read like closing credits: each tier a labelled divider in its
// colour, names flowing beneath. Size, brightness and avatars carry the rank.
export function PatronCredits({ sections }: { sections: TierSection[] }) {
  return (
    <div className="space-y-7 rounded-2xl border border-zinc-800 bg-zinc-900 px-5 py-7">
      {sections.map(({ tier, rank, patrons }) => {
        const t = TIERS[Math.min(rank, TIERS.length) - 1];
        return (
          <section key={tier} className="space-y-3">
            <div className="flex items-center gap-3">
              <span className="h-px flex-1" style={{ background: `linear-gradient(to right, transparent, ${t.accent}80)` }} />
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.2em]" style={{ color: t.accent }}>
                {tier}
              </h2>
              <span className="h-px flex-1" style={{ background: `linear-gradient(to left, transparent, ${t.accent}80)` }} />
            </div>
            {patrons.length === 0 ? (
              <p className="text-xs italic text-zinc-600">Open</p>
            ) : (
              <div className={`mx-auto flex max-w-lg flex-wrap justify-center ${t.gap} ${t.text}`}>
                {patrons.map((p, i) => (
                  <span key={p.discordId} className="inline-flex min-w-0 items-center gap-2.5">
                    {t.dots && i > 0 && <span className="mx-2 text-zinc-600">·</span>}
                    {t.avatarPx > 0 && (
                      <PlayerAvatar
                        discordId={p.discordId}
                        avatar={p.avatar}
                        border={p.border}
                        style={{ width: t.avatarPx, height: t.avatarPx }}
                      />
                    )}
                    <Name p={p} />
                  </span>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
