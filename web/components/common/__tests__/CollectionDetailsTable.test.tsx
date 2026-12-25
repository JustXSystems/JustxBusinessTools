// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CollectionBody } from "@/components/common/CollectionDetailsTable";
import { CollectionViewSurface } from "@/components/common/CollectionViewSurface";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("Collection Details table", () => {
  it("shows headings and sorts when a column is clicked", () => {
    render(
      <CollectionViewSurface screen="test-details" defaultView="details">
        <CollectionBody
          className="tool-grid"
          columns={[
            { key: "name", header: "Name" },
            { key: "price", header: "Price", numeric: true },
          ]}
          items={[
            { id: "b", name: "Stock", price: 20 },
            { id: "a", name: "Invoice", price: 10 },
          ]}
          itemKey={(row) => row.id}
          sortValue={(row, key) => (key === "price" ? row.price : row.name)}
          renderItem={(row) => (
            <tr key={row.id}>
              <td>{row.name}</td>
              <td>{row.price}</td>
            </tr>
          )}
        />
      </CollectionViewSurface>,
    );

    expect(screen.getByRole("columnheader", { name: /Name/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Name/ }));
    const first = screen.getAllByRole("row")[1];
    expect(first.textContent).toContain("Invoice");
    fireEvent.click(screen.getByRole("button", { name: /Name/ }));
    expect(screen.getAllByRole("row")[1].textContent).toContain("Stock");
  });
});
