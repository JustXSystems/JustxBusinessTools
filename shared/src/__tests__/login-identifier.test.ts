import { describe, expect, it } from "vitest";
import {
  isValidEmployeeId,
  loginLookupParams,
  parseLoginIdentifier,
  requireEmployeeId,
  requireWorkEmail,
} from "../login-identifier";

describe("parseLoginIdentifier", () => {
  it("treats values with @ as work email", () => {
    expect(parseLoginIdentifier(" Alex@Example.com ")).toEqual({
      raw: "Alex@Example.com",
      email: "alex@example.com",
      employeeId: null,
    });
  });

  it("treats values without @ as Employee ID", () => {
    expect(parseLoginIdentifier(" JX-2291 ")).toEqual({
      raw: "JX-2291",
      email: null,
      employeeId: "JX-2291",
    });
  });
});

describe("requireEmployeeId", () => {
  it("accepts typical employee codes", () => {
    expect(requireEmployeeId("JX-2291")).toEqual({ ok: true, employeeId: "JX-2291" });
    expect(isValidEmployeeId("emp.01_A")).toBe(true);
  });

  it("rejects blank, short, or email-like values", () => {
    expect(requireEmployeeId("")).toEqual({ ok: false, error: "Employee ID is required" });
    expect(requireEmployeeId("A").ok).toBe(false);
    expect(requireEmployeeId("alex@co.com").ok).toBe(false);
  });
});

describe("requireWorkEmail", () => {
  it("normalizes a work email", () => {
    expect(requireWorkEmail(" Staff@Company.COM ")).toEqual({
      ok: true,
      email: "staff@company.com",
    });
  });

  it("rejects blank or invalid emails", () => {
    expect(requireWorkEmail("")).toEqual({ ok: false, error: "Work email is required" });
    expect(requireWorkEmail("not-an-email").ok).toBe(false);
  });
});

describe("loginLookupParams", () => {
  it("fills only the matching lookup key", () => {
    expect(loginLookupParams("a@b.co")).toEqual({ email: "a@b.co", employeeId: "" });
    expect(loginLookupParams("EMP01")).toEqual({ email: "", employeeId: "EMP01" });
  });
});
