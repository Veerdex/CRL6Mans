-- ─────────────────────────────────────────────────────────────────────────────
-- KEEP THE RV LEDGER PAST TEARDOWN
--
-- player_rv_updates.match_id referenced matches(id) on delete cascade, so every
-- resetSeason wiped the audit trail of the event it closed — the one moment it is
-- needed, since the adjustments it explains outlive the matches. The column stays
-- as a plain uuid: match ids are never reused, so (match_id, player_id) remains a
-- sound dedupe after the match row is gone.
--
-- Safe to run against a live DB: drops a constraint, touches no rows.
-- ─────────────────────────────────────────────────────────────────────────────

alter table player_rv_updates drop constraint if exists player_rv_updates_match_id_fkey;
