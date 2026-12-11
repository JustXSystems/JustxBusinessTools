import { describe, expect, it } from "vitest";
import { formatAddressLine2WithState, formatLetterheadAddress } from "../letterhead-address";

describe("formatAddressLine2WithState", () => {
  it("appends state and pincode to address line 2", () => {
    expect(
      formatAddressLine2WithState(
        "Poornapragna Nagara, Uttarahalli, Bengaluru",
        "Karnataka",
        "560061",
      ),
    ).toBe("Poornapragna Nagara, Uttarahalli, Bengaluru, Karnataka - 560061");
  });

  it("uses state alone when line 2 and pincode are blank", () => {
    expect(formatAddressLine2WithState("", "Karnataka", null)).toBe("Karnataka");
  });

  it("uses pincode alone when line 2 and state are blank", () => {
    expect(formatAddressLine2WithState("", "", "560061")).toBe("560061");
  });
});

describe("formatLetterheadAddress", () => {
  it("builds a two-line letterhead address with pincode", () => {
    expect(
      formatLetterheadAddress({
        addressLine1: "Flat 102, 51 Cross",
        addressLine2: "Uttarahalli, Bengaluru",
        state: "Karnataka",
        pincode: "560061",
      }),
    ).toBe("Flat 102, 51 Cross\nUttarahalli, Bengaluru, Karnataka - 560061");
  });
});
