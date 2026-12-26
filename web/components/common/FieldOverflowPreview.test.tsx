// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FieldOverflowPreview } from "@/components/common/FieldOverflowPreview";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

beforeEach(() => {
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
    font: "",
    measureText: (text: string) => ({ width: text.length * 12 }),
  })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});

function stubFieldBox(el: HTMLElement, width: number) {
  Object.defineProperty(el, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(el, "scrollWidth", { configurable: true, value: width + 80 });
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
    top: 40,
    left: 16,
    width,
    height: 32,
    bottom: 72,
    right: 16 + width,
    x: 16,
    y: 40,
    toJSON: () => ({}),
  });
}

describe("FieldOverflowPreview", () => {
  it("shows the full value while typing in an overflowing field", async () => {
    const user = userEvent.setup();
    render(
      <>
        <FieldOverflowPreview />
        <input aria-label="Customer" defaultValue="" />
      </>,
    );
    const input = screen.getByLabelText("Customer");
    stubFieldBox(input, 90);
    await user.click(input);
    await user.type(input, "Meridian Solar EPC Private Limited");
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Meridian Solar EPC Private Limited");
  });

  it("does not show a preview for a short value that fits", async () => {
    const user = userEvent.setup();
    render(
      <>
        <FieldOverflowPreview />
        <input aria-label="Code" defaultValue="" />
      </>,
    );
    const input = screen.getByLabelText("Code");
    stubFieldBox(input, 180);
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      font: "",
      measureText: () => ({ width: 24 }),
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    await user.click(input);
    await user.type(input, "INV-1");
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("never previews a password field", async () => {
    const user = userEvent.setup();
    render(
      <>
        <FieldOverflowPreview />
        <input aria-label="Password" type="password" defaultValue="" />
      </>,
    );
    const input = screen.getByLabelText("Password");
    stubFieldBox(input, 80);
    await user.click(input);
    await user.type(input, "super-secret-password-value");
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("hides the preview when Escape is pressed", async () => {
    const user = userEvent.setup();
    render(
      <>
        <FieldOverflowPreview />
        <input aria-label="Customer" defaultValue="Meridian Solar EPC Private Limited" />
      </>,
    );
    const input = screen.getByLabelText("Customer");
    stubFieldBox(input, 90);
    await user.click(input);
    expect(await screen.findByRole("tooltip")).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
