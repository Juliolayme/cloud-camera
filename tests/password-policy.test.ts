import { describe, expect, it } from "vitest";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, passwordPolicyError } from "../lib/shared/password-policy";

describe("password policy", () => {
  it("minimum is 4 characters", () => {
    expect(MIN_PASSWORD_LENGTH).toBe(4);
    expect(passwordPolicyError("abc")).toMatch(/at least 4/);
    expect(passwordPolicyError("abcd")).toBeNull();
    expect(passwordPolicyError("1234")).toBeNull();
  });

  it("does not require upper/lower/digit/symbol", () => {
    for (const pw of ["aaaa", "AAAA", "0000", "....", "mật khẩu", "    "]) expect(passwordPolicyError(pw)).toBeNull();
  });

  it("rejects absurdly long passwords (scrypt cost guard)", () => {
    expect(passwordPolicyError("x".repeat(MAX_PASSWORD_LENGTH))).toBeNull();
    expect(passwordPolicyError("x".repeat(MAX_PASSWORD_LENGTH + 1))).toMatch(/at most/);
  });
});
