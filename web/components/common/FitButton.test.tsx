// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FitButton } from "@/components/common/FitButton";
import { PlanePicker } from "@/components/market/PlanePicker";

afterEach(() => cleanup());

describe("FitButton", () => {
  it("keeps the full action name available while showing the label", () => {
    render(<FitButton label="Try free for 14 days" className="btn btn-primary btn-sm" />);
    const btn = screen.getByRole("button", { name: "Try free for 14 days" });
    expect(btn.querySelector(".fit-txt")?.textContent).toBe("Try free for 14 days");
    expect(btn.querySelector(".fit-ico")).toBeTruthy();
  });
});

describe("PlanePicker", () => {
  it("exposes Cloud SaaS and On-Premise as named radios", () => {
    render(
      <PlanePicker
        options={[
          { id: "buy_saas", label: "Cloud SaaS" },
          { id: "buy_onprem", label: "On-Premise" },
        ]}
        value="buy_saas"
        onChange={() => undefined}
        showHybridAsk
        onAskHybrid={() => undefined}
      />,
    );
    expect(screen.getByRole("radio", { name: "Cloud SaaS" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "On-Premise" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Need both?" })).toBeTruthy();
  });
});
