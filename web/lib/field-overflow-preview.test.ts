// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  isOverflowPreviewField,
  isTextOverflowing,
  placeOverflowPreview,
  shouldShowOverflowPreview,
} from "@/lib/field-overflow-preview";

describe("isTextOverflowing", () => {
  it("is false when the text still fits the inner width", () => {
    expect(isTextOverflowing(80, 120)).toBe(false);
    expect(isTextOverflowing(120, 120)).toBe(false);
  });

  it("is true when the text is wider than the inner width", () => {
    expect(isTextOverflowing(140, 120)).toBe(true);
  });
});

describe("isOverflowPreviewField", () => {
  it("accepts common single-line text inputs and textareas", () => {
    const text = document.createElement("input");
    const email = document.createElement("input");
    email.type = "email";
    const area = document.createElement("textarea");
    expect(isOverflowPreviewField(text)).toBe(true);
    expect(isOverflowPreviewField(email)).toBe(true);
    expect(isOverflowPreviewField(area)).toBe(true);
  });

  it("skips password, number, date, disabled, and opted-out fields", () => {
    const password = document.createElement("input");
    password.type = "password";
    const number = document.createElement("input");
    number.type = "number";
    const date = document.createElement("input");
    date.type = "date";
    const disabled = document.createElement("input");
    disabled.disabled = true;
    const opted = document.createElement("input");
    opted.setAttribute("data-overflow-preview", "off");
    expect(isOverflowPreviewField(password)).toBe(false);
    expect(isOverflowPreviewField(number)).toBe(false);
    expect(isOverflowPreviewField(date)).toBe(false);
    expect(isOverflowPreviewField(disabled)).toBe(false);
    expect(isOverflowPreviewField(opted)).toBe(false);
  });
});

describe("shouldShowOverflowPreview", () => {
  it("shows only when an eligible field has overflowing text", () => {
    const el = document.createElement("input");
    el.value = "Meridian Solar EPC Private Limited";
    Object.defineProperty(el, "clientWidth", { configurable: true, value: 80 });
    Object.defineProperty(el, "scrollWidth", { configurable: true, value: 240 });
    expect(shouldShowOverflowPreview(el, (text) => text.length * 10)).toBe(true);

    el.value = "Acme";
    Object.defineProperty(el, "scrollWidth", { configurable: true, value: 40 });
    expect(shouldShowOverflowPreview(el, () => 30)).toBe(false);
  });

  it("hides empty values, passwords, and fields whose listbox is open", () => {
    const empty = document.createElement("input");
    empty.value = "   ";
    expect(shouldShowOverflowPreview(empty, () => 200)).toBe(false);

    const password = document.createElement("input");
    password.type = "password";
    password.value = "super-secret-password-value";
    expect(shouldShowOverflowPreview(password, () => 400)).toBe(false);

    const combo = document.createElement("input");
    combo.value = "Very long customer name that cannot fit";
    combo.setAttribute("aria-expanded", "true");
    combo.setAttribute("aria-controls", "missing-list");
    Object.defineProperty(combo, "clientWidth", { configurable: true, value: 80 });
    expect(shouldShowOverflowPreview(combo, (text) => text.length * 10)).toBe(false);
  });
});

describe("placeOverflowPreview", () => {
  const viewport = { width: 800, height: 600 };

  it("places the card below the field when there is room", () => {
    const placed = placeOverflowPreview(
      { top: 40, left: 20, width: 180, height: 32, bottom: 72, right: 200 },
      { width: 240, height: 48 },
      viewport,
    );
    expect(placed.side).toBe("below");
    expect(placed.top).toBe(78);
    expect(placed.left).toBe(20);
  });

  it("flips above when the field sits near the bottom of the viewport", () => {
    const placed = placeOverflowPreview(
      { top: 540, left: 20, width: 180, height: 32, bottom: 572, right: 200 },
      { width: 240, height: 48 },
      viewport,
    );
    expect(placed.side).toBe("above");
    expect(placed.top).toBe(486);
  });

  it("clamps the card inside the viewport", () => {
    const placed = placeOverflowPreview(
      { top: 40, left: 760, width: 80, height: 32, bottom: 72, right: 840 },
      { width: 240, height: 48 },
      viewport,
    );
    expect(placed.left).toBe(552);
    expect(placed.maxWidth).toBe(420);
  });

  it("parks a hover tooltip to the right of the field when that space is free", () => {
    const placed = placeOverflowPreview(
      { top: 40, left: 20, width: 180, height: 32, bottom: 72, right: 200 },
      { width: 240, height: 36 },
      viewport,
      6,
      8,
      true,
    );
    expect(placed.side).toBe("right");
    expect(placed.left).toBe(206);
    expect(placed.top).toBe(40);
  });
});
