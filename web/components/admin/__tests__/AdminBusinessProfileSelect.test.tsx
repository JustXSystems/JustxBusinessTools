// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { AdminBusinessProfileSelect } from "@/components/admin/AdminBusinessProfileSelect";

vi.mock("@/lib/api", () => ({
  api: vi.fn(),
}));

afterEach(() => {
  cleanup();
});

describe("AdminBusinessProfileSelect", () => {
  it("renders provided options and reports selection changes", () => {
    const onChange = vi.fn();
    render(
      <AdminBusinessProfileSelect
        value={null}
        onChange={onChange}
        options={[
          {
            id: 10,
            businessName: "Acme HQ",
            organizationName: "Acme",
            isDefault: true,
          },
          {
            id: 11,
            businessName: "Acme Branch",
            organizationName: "Acme",
          },
        ]}
      />,
    );

    expect(screen.getByText("Select a Business Profile…")).toBeTruthy();
    const select = screen.getByLabelText("Business Profile");
    fireEvent.change(select, { target: { value: "10" } });
    expect(onChange).toHaveBeenCalledWith(10);
  });

  it("allows clearing back to null", () => {
    const onChange = vi.fn();
    render(
      <AdminBusinessProfileSelect
        value={10}
        onChange={onChange}
        emptyLabel="Select a Business Profile…"
        options={[{ id: 10, businessName: "Acme HQ" }]}
      />,
    );
    fireEvent.change(screen.getByLabelText("Business Profile"), { target: { value: "" } });
    expect(onChange).toHaveBeenCalledWith(null);
  });
});
