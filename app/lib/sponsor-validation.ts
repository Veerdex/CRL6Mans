import { put } from "@vercel/blob";

// Shared by the public sponsor application and a sponsor's change requests, so
// a change can't get past a check the application itself had to pass. A plain
// module rather than a "use server" one: every export there is an endpoint.

export const MAX_SPONSOR_IMAGE_BYTES = 2 * 1024 * 1024;

export type SponsorImage = { bytes: Uint8Array; ext: string };

// Sniffed rather than trusted from file.type. SVG stays out: it can carry
// script and these blobs are served public.
function imageExtension(bytes: Uint8Array): string | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return "webp";
  return null;
}

const CONTENT_TYPE: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };

export function formText(form: FormData, key: string, max: number): string {
  const v = form.get(key);
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

export function httpUrl(v: string): string | null {
  try {
    const u = new URL(v.includes("://") ? v : `https://${v}`);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

export async function readSponsorImage(form: FormData, key: string, label: string): Promise<SponsorImage | string | null> {
  const file = form.get(key);
  if (!(file instanceof File) || file.size === 0) return null;
  if (file.size > MAX_SPONSOR_IMAGE_BYTES) return `${label} must be 2 MB or smaller.`;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = imageExtension(bytes);
  return ext ? { bytes, ext } : `${label} must be a PNG, JPG or WebP image.`;
}

export function uploadSponsorImage(folder: string, img: SponsorImage, name: string): Promise<string> {
  return put(`${folder}/${name}.${img.ext}`, Buffer.from(img.bytes), {
    access: "public",
    addRandomSuffix: true,
    contentType: CONTENT_TYPE[img.ext],
  }).then((b) => b.url);
}

// Shown with a copy button, so a code a player can't type as written is no use to them.
export function promoProblem(code: string | null, description: string | null): string | null {
  if (code && !/^[A-Za-z0-9_-]+$/.test(code))
    return "The promo code can only use letters, numbers, dashes and underscores.";
  if (code && !description) return "Say what the promo code gets players.";
  if (description && !description.includes("{PROMO}"))
    return "Write {PROMO} in the promo message where the code should go.";
  return null;
}
