/**
 * Organisation details shown on the public legal pages (/privacy, /terms, /support).
 * Fill them in via environment variables; placeholders are shown until then so nothing
 * impersonates a real company by accident.
 */
export interface LegalInfo {
  orgName: string;
  address: string;
  email: string;
  phone: string | null;
  country: string;
  updatedAt: string;
  siteOrigin: string;
}

export function legalInfo(): LegalInfo {
  const env = process.env;
  return {
    orgName: env.LEGAL_ORG_NAME?.trim() || "[Tên tổ chức / Organisation name]",
    address: env.LEGAL_ADDRESS?.trim() || "[Địa chỉ / Address]",
    email: env.LEGAL_CONTACT_EMAIL?.trim() || "[email liên hệ / contact email]",
    phone: env.LEGAL_CONTACT_PHONE?.trim() || null,
    country: env.LEGAL_COUNTRY?.trim() || "Việt Nam",
    updatedAt: env.LEGAL_UPDATED_AT?.trim() || "2026-12-03",
    siteOrigin: env.APP_ORIGIN?.trim() || "https://camera.example.com",
  };
}
