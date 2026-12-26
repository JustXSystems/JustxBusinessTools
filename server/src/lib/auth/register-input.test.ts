import { describe, expect, it } from "vitest";
import {
  normalizeAccountType,
  requireBusinessNameForNewGstin,
  requireHomeToolsForNewBusiness,
  validateRegisterPayload,
} from "./register-input.js";

describe("normalizeAccountType", () => {
  it("accepts individual", () => {
    expect(normalizeAccountType("individual")).toBe("individual");
    expect(normalizeAccountType("Individual")).toBe("individual");
  });

  it("defaults unknown values to business", () => {
    expect(normalizeAccountType("business")).toBe("business");
    expect(normalizeAccountType("")).toBe("business");
    expect(normalizeAccountType(null)).toBe("business");
    expect(normalizeAccountType("corp")).toBe("business");
  });
});

describe("validateRegisterPayload", () => {
  const base = {
    email: "Alex@Example.com",
    password: "secret123",
    name: "Alex Rao",
    phone: "9876543210",
  };

  it("validates individual registration without GSTIN", () => {
    const result = validateRegisterPayload({ ...base, accountType: "individual" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.accountType).toBe("individual");
    expect(result.data.email).toBe("alex@example.com");
    expect(result.data.name).toBe("Alex Rao");
    expect(result.data.gstin).toBe("");
    expect(result.data.phone).toBe("9876543210");
    expect(result.data.employeeId).toBeNull();
  });

  it("requires name for individual", () => {
    const result = validateRegisterPayload({
      accountType: "individual",
      email: "a@b.co",
      password: "secret123",
      name: "  ",
    });
    expect(result).toEqual({ ok: false, error: "Your name is required" });
  });

  it("requires GSTIN for business", () => {
    const result = validateRegisterPayload({ ...base, accountType: "business", employeeId: "EMP001" });
    expect(result).toEqual({ ok: false, error: "A valid 15-character GSTIN is required" });
  });

  it("requires Employee ID for business", () => {
    const result = validateRegisterPayload({
      ...base,
      accountType: "business",
      gstin: "29ABCDE1234F1Z5",
    });
    expect(result).toEqual({ ok: false, error: "Employee ID is required" });
  });

  it("accepts business with valid GSTIN, work email, and Employee ID", () => {
    const result = validateRegisterPayload({
      ...base,
      accountType: "business",
      gstin: "29ABCDE1234F1Z5",
      employeeId: "EMP001",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.gstin).toBe("29ABCDE1234F1Z5");
    expect(result.data.accountType).toBe("business");
    expect(result.data.employeeId).toBe("EMP001");
    expect(result.data.email).toBe("alex@example.com");
  });

  it("requires name for business too", () => {
    const result = validateRegisterPayload({
      accountType: "business",
      email: "a@b.co",
      password: "secret123",
      gstin: "29ABCDE1234F1Z5",
      employeeId: "EMP001",
      name: " ",
    });
    expect(result).toEqual({ ok: false, error: "Your name is required" });
  });

  it("trims password before length check", () => {
    const result = validateRegisterPayload({
      accountType: "individual",
      email: "a@b.co",
      password: "  secret123  ",
      name: "Alex",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.password).toBe("secret123");
  });

  it("rejects short passwords", () => {
    const result = validateRegisterPayload({
      accountType: "individual",
      email: "a@b.co",
      password: "short",
      name: "Alex",
    });
    expect(result).toEqual({ ok: false, error: "Email and password (min 8 chars) required" });
  });

  it("defaults missing accountType to business rules", () => {
    const result = validateRegisterPayload({
      email: "a@b.co",
      password: "secret123",
      name: "Alex",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/Employee ID|GSTIN|work email/i);
  });
});

describe("requireHomeToolsForNewBusiness", () => {
  it("rejects empty or missing tool lists", () => {
    expect(requireHomeToolsForNewBusiness([])).toMatch(/at least one tool/i);
    expect(requireHomeToolsForNewBusiness(null)).toMatch(/at least one tool/i);
    expect(requireHomeToolsForNewBusiness(undefined)).toMatch(/at least one tool/i);
  });

  it("accepts a non-empty list", () => {
    expect(requireHomeToolsForNewBusiness(["gstcalc"])).toBeNull();
  });
});

describe("requireBusinessNameForNewGstin", () => {
  it("rejects blank business names", () => {
    expect(requireBusinessNameForNewGstin("")).toMatch(/Business name/i);
    expect(requireBusinessNameForNewGstin("   ")).toMatch(/Business name/i);
    expect(requireBusinessNameForNewGstin(null)).toMatch(/Business name/i);
  });

  it("accepts a real business name", () => {
    expect(requireBusinessNameForNewGstin("Acme Solar")).toBeNull();
  });
});
