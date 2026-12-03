import { supabaseAdmin } from "@/app/lib/supabase";
import type { ContentCrop } from "@/app/lib/media-crop";
import { monthKey } from "@/app/lib/sponsor-months";

/**
 * Sponsors switched on but outside their paid months. A sponsor with booked
 * months is shown to players only during a month it has paid for; one added by
 * hand with no bookings is shown whenever it is switched on. Disable hides both.
 */
export async function sponsorsOffSchedule(now = new Date()): Promise<Set<string>> {
  const thisMonth = monthKey(now.getUTCFullYear(), now.getUTCMonth());
  const { data } = await supabaseAdmin.from("sponsor_bookings").select("sponsor_id, month, paid").not("sponsor_id", "is", null);
  const booked = new Set<string>();
  const paidNow = new Set<string>();
  for (const b of data ?? []) {
    booked.add(b.sponsor_id as string);
    if (b.month === thisMonth && b.paid) paidNow.add(b.sponsor_id as string);
  }
  return new Set([...booked].filter((id) => !paidNow.has(id)));
}

export type PublicSponsorLink = {
  label: string;
  url: string;
};

export type PublicSponsor = {
  id: string;
  name: string;
  logo_url: string | null;
  video_url: string | null;
  background_image_url: string | null;
  links: PublicSponsorLink[];
  promo_code: string | null;
  content_crop: ContentCrop;
  click_url: string | null;
  phrase: string | null;
  overview: string | null;
  promo_description: string | null;
};

/** Sponsors players see now. Staff pickers pass ignoreSchedule, so a sponsor can be attached to its event before its month starts. */
export async function getPublicSponsors({ ignoreSchedule = false } = {}): Promise<PublicSponsor[]> {
  const [{ data }, offSchedule] = await Promise.all([
    supabaseAdmin
      .from("sponsors")
      .select(
        "id, name, logo_url, video_url, background_image_url, links, promo_code, content_crop, click_url, phrase, overview, promo_description"
      )
      .eq("status", "active")
      .order("created_at", { ascending: true }),
    ignoreSchedule ? Promise.resolve(new Set<string>()) : sponsorsOffSchedule(),
  ]);

  return ((data ?? []) as PublicSponsor[]).filter((s) => !offSchedule.has(s.id));
}

export type NavVisual = {
  type: "sponsor" | "design";
  name: string;
  imageUrl: string;
  crop: ContentCrop["topNav"];
  clickUrl: string | null;
  sponsorId: string | null;
} | null;

export type NavVisuals = {
  topNav: NavVisual;
  sideNav: NavVisual;
};

export async function getNavVisuals(): Promise<NavVisuals> {
  const { data: settings } = await supabaseAdmin
    .from("league_settings")
    .select("top_nav_sponsor_id, side_nav_sponsor_id, top_nav_design_id, side_nav_design_id")
    .single();

  const topNavSponsorId = (settings?.top_nav_sponsor_id as string | null) ?? null;
  const sideNavSponsorId = (settings?.side_nav_sponsor_id as string | null) ?? null;
  const topNavDesignId = (settings?.top_nav_design_id as string | null) ?? null;
  const sideNavDesignId = (settings?.side_nav_design_id as string | null) ?? null;
  if (!topNavSponsorId && !sideNavSponsorId && !topNavDesignId && !sideNavDesignId) {
    return { topNav: null, sideNav: null };
  }

  const sponsorIds = [topNavSponsorId, sideNavSponsorId].filter((id): id is string => !!id);
  const designIds = [topNavDesignId, sideNavDesignId].filter((id): id is string => !!id);

  const [{ data: sponsors }, { data: designs }, offSchedule] = await Promise.all([
    sponsorIds.length
      ? supabaseAdmin
          .from("sponsors")
          .select("id, name, top_nav_image_url, side_nav_image_url, content_crop, click_url")
          .in("id", sponsorIds)
          .eq("status", "active")
      : Promise.resolve({ data: [] }),
    designIds.length
      ? supabaseAdmin
          .from("designs")
          .select("id, name, top_nav_image_url, side_nav_image_url, content_crop")
          .in("id", designIds)
          .eq("status", "active")
      : Promise.resolve({ data: [] }),
    sponsorIds.length ? sponsorsOffSchedule() : Promise.resolve(new Set<string>()),
  ]);

  const sponsorById = new Map((sponsors ?? []).filter((s) => !offSchedule.has(s.id)).map((s) => [s.id, s]));
  const designById = new Map((designs ?? []).map((d) => [d.id, d]));

  function resolve(
    sponsorId: string | null,
    designId: string | null,
    imageField: "top_nav_image_url" | "side_nav_image_url",
    cropKind: "topNav" | "sideNav"
  ): NavVisual {
    const sponsor = sponsorId ? sponsorById.get(sponsorId) : null;
    if (sponsor?.[imageField]) {
      return {
        type: "sponsor",
        name: sponsor.name,
        imageUrl: sponsor[imageField] as string,
        crop: (sponsor.content_crop as ContentCrop | null)?.[cropKind],
        clickUrl: (sponsor.click_url as string | null) ?? null,
        sponsorId: sponsor.id as string,
      };
    }
    const design = designId ? designById.get(designId) : null;
    if (design?.[imageField]) {
      return {
        type: "design",
        name: design.name,
        imageUrl: design[imageField] as string,
        crop: (design.content_crop as ContentCrop | null)?.[cropKind],
        clickUrl: null,
        sponsorId: null,
      };
    }
    return null;
  }

  return {
    topNav: resolve(topNavSponsorId, topNavDesignId, "top_nav_image_url", "topNav"),
    sideNav: resolve(sideNavSponsorId, sideNavDesignId, "side_nav_image_url", "sideNav"),
  };
}

export type TabSponsor = { id: string; name: string; logoUrl: string | null; clickUrl: string | null };

export async function getTabSponsor(tabKey: string): Promise<TabSponsor | null> {
  const { data: settings } = await supabaseAdmin
    .from("league_settings")
    .select("tab_sponsors")
    .single();

  const sponsorId = (settings?.tab_sponsors as Record<string, string> | null)?.[tabKey] ?? null;
  if (!sponsorId) return null;

  const [{ data: sponsor }, offSchedule] = await Promise.all([
    supabaseAdmin.from("sponsors").select("id, name, logo_url, click_url").eq("id", sponsorId).eq("status", "active").single(),
    sponsorsOffSchedule(),
  ]);
  if (!sponsor?.name || offSchedule.has(sponsorId)) return null;

  return {
    id: sponsor.id as string,
    name: sponsor.name as string,
    logoUrl: (sponsor.logo_url as string | null) ?? null,
    clickUrl: (sponsor.click_url as string | null) ?? null,
  };
}

export type SettingsTabTheme = {
  name: string;
  accent: string;
  shell: string;
  secondary: string;
  bg: string;
  surface: string;
  border: string;
  text: string;
  muted: string;
  mode: "light" | "dark";
} | null;

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export async function getSettingsTabTheme(): Promise<SettingsTabTheme> {
  const { data: settings } = await supabaseAdmin
    .from("league_settings")
    .select("settings_tab_sponsor_id")
    .single();

  const sponsorId = (settings?.settings_tab_sponsor_id as string | null) ?? null;
  if (!sponsorId) return null;

  const [{ data: sponsor }, offSchedule] = await Promise.all([
    supabaseAdmin.from("sponsors").select("name, status, theme_id").eq("id", sponsorId).eq("status", "active").single(),
    sponsorsOffSchedule(),
  ]);
  if (offSchedule.has(sponsorId)) return null;
  const themeId = (sponsor?.theme_id as string | null) ?? null;
  if (!themeId) return null;

  const { data: theme } = await supabaseAdmin
    .from("themes")
    .select("name, mode, bg, surface, border, text, muted, accent, secondary, shell")
    .eq("id", themeId)
    .single();
  if (!theme) return null;

  const colors = [theme.bg, theme.surface, theme.border, theme.text, theme.muted, theme.accent, theme.secondary, theme.shell];
  if (colors.some((c) => typeof c !== "string" || !HEX_COLOR.test(c))) return null;

  return {
    name: theme.name as string,
    accent: theme.accent as string,
    shell: theme.shell as string,
    secondary: theme.secondary as string,
    bg: theme.bg as string,
    surface: theme.surface as string,
    border: theme.border as string,
    text: theme.text as string,
    muted: theme.muted as string,
    mode: theme.mode === "dark" ? "dark" : "light",
  };
}
