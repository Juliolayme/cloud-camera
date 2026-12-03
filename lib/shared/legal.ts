/**
 * Organisation details shown on the public legal pages (/privacy, /terms, /support).
 * Required: LEGAL_ORG_NAME, LEGAL_CONTACT_EMAIL (placeholders are shown until set so nothing
 * impersonates a real organisation by accident). Optional and hidden when empty: LEGAL_ADDRESS,
 * LEGAL_CONTACT_PHONE.
 */
export interface LegalInfo {
  orgName: string;
  email: string;
  address: string | null;
  phone: string | null;
  country: string;
  updatedAt: string;
  siteOrigin: string;
}

function opt(v: string | undefined): string | null {
  const t = v?.trim();
  return t ? t : null;
}

export function legalInfo(): LegalInfo {
  const env = process.env;
  return {
    orgName: opt(env.LEGAL_ORG_NAME) ?? "[Tên tổ chức / Organisation name]",
    email: opt(env.LEGAL_CONTACT_EMAIL) ?? "[email liên hệ / contact email]",
    address: opt(env.LEGAL_ADDRESS),
    phone: opt(env.LEGAL_CONTACT_PHONE),
    country: opt(env.LEGAL_COUNTRY) ?? "Việt Nam",
    updatedAt: opt(env.LEGAL_UPDATED_AT) ?? "2026-12-03",
    siteOrigin: opt(env.APP_ORIGIN) ?? "https://camera.example.com",
  };
}

/** "Org · address · email · phone" with empty optional parts left out (no dangling separators). */
export function contactLine(info: LegalInfo): string {
  return [info.orgName, info.address, info.email, info.phone].filter((x): x is string => !!x).join(" · ");
}
