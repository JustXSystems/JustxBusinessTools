import { describe, expect, it } from "vitest";
import {
  formatAddressLine2WithState,
  formatLetterheadAddress,
  formatStateWithCode,
} from "../letterhead-address";

describe("formatStateWithCode", () => {
  it("joins state and code", () => {
    expect(formatStateWithCode("Karnataka", "29")).toBe("Karnataka (29)");
  });

  it("handles missing pieces", () => {
    expect(formatStateWithCode("Karnataka", null)).toBe("Karnataka");
    expect(formatStateWithCode("", "29")).toBe("29");
    expect(formatStateWithCode(null, null)).toBe("");
  });
});

describe("formatAddressLine2WithState", () => {
  it("appends state and code to address line 2", () => {
    expect(
      formatAddressLine2WithState(
        "Poornapragna Nagara, Uttarahalli, Bengaluru",
        "Karnataka",
        "29",
      ),
    ).toBe("Poornapragna Nagara, Uttarahalli, Bengaluru, Karnataka (29)");
  });

  it("uses state alone when line 2 is blank", () => {
    expect(formatAddressLine2WithState("", "Karnataka", "29")).toBe("Karnataka (29)");
  });
});

describe("formatLetterheadAddress", () => {
  it("builds a two-line letterhead address", () => {
    expect(
      formatLetterheadAddress({
        addressLine1: "Flat 102, 51 Cross",
        addressLine2: "Uttarahalli, Bengaluru",
        state: "Karnataka",
        stateCode: "29",
      }),
    ).toBe("Flat 102, 51 Cross\nUttarahalli, Bengaluru, Karnataka (29)");
  });
});
