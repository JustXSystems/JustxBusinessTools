/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useToolTabSync } from "@/hooks/useToolTabSync";

const replace = vi.fn();
let search = "tab=list";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/tools/quotation",
  useSearchParams: () => new URLSearchParams(search),
}));

function Probe() {
  const [route, setRoute] = useToolTabSync<"new" | "list">("quotationv1", "new");
  return (
    <div>
      <span data-testid="route">{route}</span>
      <button type="button" onClick={() => setRoute("new")}>
        Open
      </button>
      <button type="button" onClick={() => setRoute("list")}>
        Saved
      </button>
    </div>
  );
}

afterEach(() => {
  cleanup();
  replace.mockReset();
  search = "tab=list";
});

describe("useToolTabSync", () => {
  it("keeps Compose after opening a saved quotation while ?tab=list is still in the URL", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Probe />);
    expect(screen.getByTestId("route").textContent).toBe("list");

    await user.click(screen.getByRole("button", { name: "Open" }));
    expect(screen.getByTestId("route").textContent).toBe("new");
    expect(replace).toHaveBeenCalled();

    rerender(<Probe />);
    expect(screen.getByTestId("route").textContent).toBe("new");

    search = "";
    rerender(<Probe />);
    expect(screen.getByTestId("route").textContent).toBe("new");
  });

  it("follows a later URL tab change from deep links or back/forward", () => {
    search = "tab=list";
    const { rerender } = render(<Probe />);
    expect(screen.getByTestId("route").textContent).toBe("list");

    search = "";
    rerender(<Probe />);
    expect(screen.getByTestId("route").textContent).toBe("new");

    search = "tab=list";
    rerender(<Probe />);
    expect(screen.getByTestId("route").textContent).toBe("list");
  });
});
