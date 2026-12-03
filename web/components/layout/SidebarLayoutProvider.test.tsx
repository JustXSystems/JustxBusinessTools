/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { SidebarLayoutProvider, useSidebarLayout } from "@/components/layout/SidebarLayoutProvider";
import { SIDEBAR_SNAPS } from "@/lib/sidebar-layout";

const KEY = "test.sidebar-v4";
let api: ReturnType<typeof useSidebarLayout>;

function Probe() {
  api = useSidebarLayout();
  return null;
}

function mount(collapseToOrb: boolean) {
  return render(
    <SidebarLayoutProvider storageKey={KEY} collapseToOrb={collapseToOrb}>
      <Probe />
    </SidebarLayoutProvider>,
  );
}

beforeEach(() => {
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  localStorage.clear();
});
afterEach(cleanup);

describe("SidebarLayoutProvider with collapseToOrb (operator app)", () => {
  it("minimize toggles between the sidebar and the full-screen launcher", () => {
    localStorage.setItem(KEY, JSON.stringify({ attachment: "edge", width: SIDEBAR_SNAPS.normal }));
    mount(true);
    expect(api.mode).toBe("normal");
    act(() => api.toggleMini());
    expect(api.mode).toBe("floating");
    act(() => api.toggleMini());
    expect(api.mode).toBe("normal");
  });

  it("there is no icon rail: a saved Mini width opens as the full sidebar", () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({ attachment: "edge", width: SIDEBAR_SNAPS.mini, restoreWidth: SIDEBAR_SNAPS.normal }),
    );
    mount(true);
    expect(api.mode).toBe("normal");
    expect(api.width).toBe(SIDEBAR_SNAPS.normal);
  });

  it("stepping smaller from Docked minimizes; stepping larger from the launcher restores", () => {
    localStorage.setItem(KEY, JSON.stringify({ attachment: "edge", width: SIDEBAR_SNAPS.docked }));
    mount(true);
    act(() => api.stepSnap(-1));
    expect(api.mode).toBe("floating");
    act(() => api.stepSnap(1));
    expect(api.mode).toBe("docked");
  });

  it("dragging the edge all the way in minimizes to the launcher", () => {
    localStorage.setItem(KEY, JSON.stringify({ attachment: "edge", width: SIDEBAR_SNAPS.normal }));
    mount(true);
    act(() => api.beginResize(300));
    act(() => api.updateResize(100));
    act(() => api.endResize());
    expect(api.mode).toBe("floating");
  });

  it("without collapseToOrb (admin) Mini stays an icon rail", () => {
    localStorage.setItem(KEY, JSON.stringify({ attachment: "edge", width: SIDEBAR_SNAPS.normal }));
    mount(false);
    act(() => api.toggleMini());
    expect(api.mode).toBe("mini");
  });
});
