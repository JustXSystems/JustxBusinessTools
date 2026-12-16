/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SearchableSelect } from "./SearchableSelect";

describe("SearchableSelect", () => {
  it("opens and filters without requiring BosRoot", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <SearchableSelect
        aria-label="Category"
        value="website"
        options={[
          { value: "website", label: "Website" },
          { value: "domain", label: "Domain" },
          { value: "hosting", label: "Hosting" },
        ]}
        onChange={onChange}
      />,
    );

    const input = screen.getByRole("combobox", { name: "Category" });
    expect(input).toHaveValue("Website");

    await user.click(input);
    await user.clear(input);
    await user.type(input, "dom");

    expect(await screen.findByRole("option", { name: "Domain" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Hosting" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("option", { name: "Domain" }));
    expect(onChange).toHaveBeenCalledWith("domain");
  });
});
