import { describe, expect, it } from "vitest";
import { assessPassword } from "./reset-password-strength";

describe("assessPassword", () => {
  it("is empty and unacceptable for no input", () => {
    expect(assessPassword("")).toMatchObject({ score: 0, label: "", acceptable: false });
  });

  it("flags passwords below the server minimum", () => {
    const a = assessPassword("Ab1!xyz");
    expect(a.acceptable).toBe(false);
    expect(a.score).toBe(1);
    expect(a.rules.find((r) => r.id === "length")?.ok).toBe(false);
  });

  it("flags leading/trailing spaces because sign-in trims them", () => {
    const a = assessPassword(" Strong-Pass-2026 ");
    expect(a.acceptable).toBe(false);
    expect(a.rules.find((r) => r.id === "edges")?.ok).toBe(false);
    expect(assessPassword("Strong Pass 2026").acceptable).toBe(true);
  });

  it("scores longer, more varied passwords higher", () => {
    const fair = assessPassword("lowercaseonly");
    const excellent = assessPassword("Correct-Horse-Battery-9");
    expect(fair.acceptable).toBe(true);
    expect(excellent.score).toBe(4);
    expect(excellent.score).toBeGreaterThan(fair.score);
    expect(excellent.label).toBe("Excellent");
  });

  it("caps repetitive passwords", () => {
    expect(assessPassword("aaaaaaaaaaaaaaaaaa").score).toBe(1);
  });
});
