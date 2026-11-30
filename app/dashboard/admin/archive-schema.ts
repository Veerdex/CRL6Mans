// v2 adds what a player profile needs and v1 could not supply: a discord_id on
// every roster entry (usernames change, so they cannot join a result to an
// account), the placement each team finished in, and the prize pool. Bumped
// rather than added silently so a reader can tell which archives carry them.
export const ARCHIVE_SCHEMA_VERSION = 2 as const;

/**
 * Archives taken before meta.teamSize was recorded fall back to the largest
 * roster, which is the format for any event that filled its teams.
 */
export function archiveTeamSize(archive: {
  meta?: { teamSize?: number };
  teams: { roster?: unknown[] }[];
}): number {
  const size = archive.meta?.teamSize
    ?? Math.max(0, ...archive.teams.map((t) => t.roster?.length ?? 0));
  return size >= 1 && size <= 3 ? Math.floor(size) : 3;
}
