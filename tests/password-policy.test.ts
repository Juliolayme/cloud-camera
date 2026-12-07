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

describe("guest accounts", () => {
  it("guests may use 3 characters, staff still need 4", async () => {
    const { passwordPolicyError: err, minPasswordLength } = await import("../lib/shared/password-policy");
    expect(minPasswordLength("guest")).toBe(3);
    expect(minPasswordLength("user")).toBe(4);
    expect(minPasswordLength("admin")).toBe(4);
    expect(err("abc", "guest")).toBeNull();
    expect(err("ab", "guest")).toMatch(/at least 3/);
    expect(err("abc", "user")).toMatch(/at least 4/);
    expect(err("abc", "admin")).toMatch(/at least 4/);
  });

  it("username rule matches the CLI", async () => {
    const { usernamePolicyError } = await import("../lib/shared/password-policy");
    expect(usernamePolicyError("khach1")).toBeNull();
    expect(usernamePolicyError("ab")).not.toBeNull();
    expect(usernamePolicyError("khách")).not.toBeNull();
    expect(usernamePolicyError("a b c")).not.toBeNull();
  });
});
