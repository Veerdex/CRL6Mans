import { getBaseUrl } from "@/app/lib/base-url";
import { LEGAL } from "@/app/lib/legal";

// Sent through Resend's REST API. Until RESEND_API_KEY and SPONSOR_EMAIL_FROM
// are set this reports "not-configured" instead of throwing, so approving a
// sponsor never depends on email working; staff copy the link instead.

export type EmailResult = { sent: true } | { sent: false; reason: "not-configured" | "failed" };

export function sponsorManageUrl(token: string): string {
  return `${getBaseUrl("https://www.crlwest6mans.com")}/sponsor/manage/${token}`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export async function sendSponsorLinkEmail({
  to,
  contactName,
  businessName,
  token,
}: {
  to: string;
  contactName: string | null;
  businessName: string;
  token: string;
}): Promise<EmailResult> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.SPONSOR_EMAIL_FROM;
  if (!apiKey || !from) return { sent: false, reason: "not-configured" };

  const url = sponsorManageUrl(token);
  const greeting = contactName ? `Hi ${contactName},` : "Hi,";
  const text = [
    greeting,
    "",
    `CRL West just sent your sponsor link for ${businessName}.`,
    "",
    "Open it to see your sponsorship details and ask us to change your name, website, logo, banner, promo code or contact details:",
    url,
    "",
    "Keep this link private. Anyone who has it can send change requests for your sponsorship, though our staff review every request before it goes live. If it is ever shared by mistake, reply to this email and we will replace it.",
    "",
    "CRL West 6 Mans",
  ].join("\n");
  const html = `<p>${escapeHtml(greeting)}</p>
<p>CRL West just sent your sponsor link for <strong>${escapeHtml(businessName)}</strong>.</p>
<p>Open it to see your sponsorship details and ask us to change your name, website, logo, banner, promo code or contact details:</p>
<p><a href="${url}">Open your sponsor page</a></p>
<p style="color:#666;font-size:13px">Keep this link private. Anyone who has it can send change requests for your sponsorship, though our staff review every request before it goes live. If it is ever shared by mistake, reply to this email and we will replace it.</p>
<p>CRL West 6 Mans</p>`;

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: [to],
        reply_to: LEGAL.contactEmail,
        subject: "CRL West just sent your sponsor link",
        text,
        html,
      }),
    });
    return res.ok ? { sent: true } : { sent: false, reason: "failed" };
  } catch {
    return { sent: false, reason: "failed" };
  }
}
