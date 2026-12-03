import { afterEach, describe, expect, it } from "vitest";
import { contactLine, legalInfo } from "../lib/shared/legal";

const KEYS = ["LEGAL_ORG_NAME", "LEGAL_CONTACT_EMAIL", "LEGAL_ADDRESS", "LEGAL_CONTACT_PHONE", "LEGAL_COUNTRY", "LEGAL_UPDATED_AT"];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("legalInfo", () => {
  it("hides optional address/phone when empty and never leaves a dangling separator", () => {
    process.env.LEGAL_ORG_NAME = "Nguyễn Văn A";
    process.env.LEGAL_CONTACT_EMAIL = "a@example.com";
    process.env.LEGAL_ADDRESS = "   ";
    delete process.env.LEGAL_CONTACT_PHONE;
    const info = legalInfo();
    expect(info.address).toBeNull();
    expect(info.phone).toBeNull();
    expect(contactLine(info)).toBe("Nguyễn Văn A · a@example.com");
  });

  it("shows placeholders only for the required fields", () => {
    delete process.env.LEGAL_ORG_NAME;
    delete process.env.LEGAL_CONTACT_EMAIL;
    const info = legalInfo();
    expect(info.orgName).toMatch(/^\[/);
    expect(info.email).toMatch(/^\[/);
    expect(contactLine(info)).not.toContain("[Địa chỉ");
  });

  it("includes address and phone when set", () => {
    process.env.LEGAL_ORG_NAME = "Org";
    process.env.LEGAL_CONTACT_EMAIL = "e@x.vn";
    process.env.LEGAL_ADDRESS = "1 Đường A";
    process.env.LEGAL_CONTACT_PHONE = "0900";
    expect(contactLine(legalInfo())).toBe("Org · 1 Đường A · e@x.vn · 0900");
  });
});
