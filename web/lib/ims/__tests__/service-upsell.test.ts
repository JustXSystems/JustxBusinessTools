import { describe, expect, it } from "vitest";
import { serviceUpsellHint } from "../crm";

describe("serviceUpsellHint", () => {
  it("detects AMC renewal intent", () => {
    const h = serviceUpsellHint({
      subject: "AMC renewal due — preventive visit",
      description: "Ask for comprehensive cover",
      category: "amc",
      partyName: "Cascade Systems",
    });
    expect(h.name).toMatch(/AMC/i);
    expect(h.amount).toBeGreaterThan(0);
  });

  it("detects spare kit intent", () => {
    const h = serviceUpsellHint({
      subject: "Spare request — contactor",
      description: "Bill spare kit",
      category: "spare",
      partyName: "Meridian",
    });
    expect(h.name).toMatch(/Spare/i);
  });

  it("falls back to generic follow-up deal", () => {
    const h = serviceUpsellHint({
      subject: "General complaint",
      description: "Noise from panel",
      category: "breakdown",
      partyName: "Bright Lights Pvt Ltd",
    });
    expect(h.name).toMatch(/Service follow-up/i);
  });
});
