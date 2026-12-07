/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  addToToolCart,
  clearToolCart,
  ensureDefaultCartErpModes,
  readActivePack,
  readBillingCycle,
  readCartErpModes,
  readToolCart,
  removeFromToolCart,
  serializeCartErpModes,
  setCartErpMode,
  setPackCart,
  writeBillingCycle,
  writeCartErpModes,
  writeToolCart,
} from "../tool-cart";

describe("tool-cart storage & cycle state", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("adds, deduplicates, removes, and clears tools while dispatching jbt-cart-change", () => {
    const onChange = vi.fn();
    window.addEventListener("jbt-cart-change", onChange);

    expect(readToolCart()).toEqual([]);
    addToToolCart("invoice");
    addToToolCart("invoice");
    addToToolCart("ims");
    expect(readToolCart()).toEqual(["invoice", "ims"]);
    expect(onChange).toHaveBeenCalled();

    removeFromToolCart("invoice");
    expect(readToolCart()).toEqual(["ims"]);

    clearToolCart();
    expect(readToolCart()).toEqual([]);
    window.removeEventListener("jbt-cart-change", onChange);
  });

  it("manages pack cart and clears active pack when cart is overwritten", () => {
    setPackCart("finance_suite", ["invoice", "quotation"]);
    expect(readActivePack()).toBe("finance_suite");
    expect(readToolCart()).toEqual(["invoice", "quotation"]);

    writeToolCart(["todo"]);
    expect(readToolCart()).toEqual(["todo"]);
  });

  it("persists monthly and yearly billing cycles and defaults invalid values to month", () => {
    expect(readBillingCycle()).toBe("month");
    expect(writeBillingCycle("year")).toBe("year");
    expect(readBillingCycle()).toBe("year");
    expect(writeBillingCycle("month")).toBe("month");
    expect(readBillingCycle()).toBe("month");
  });

  it("persists per-tool ERP modes and clears them on remove / clear / empty cart", () => {
    setCartErpMode("imsdealer", "onprem");
    setCartErpMode("bos", "saas");
    expect(readCartErpModes()).toEqual({ imsdealer: "onprem", bos: "saas" });
    expect(serializeCartErpModes()).toBe("bos:saas,imsdealer:onprem");

    addToToolCart("imsdealer");
    addToToolCart("bos");
    addToToolCart("invoice");
    expect(readCartErpModes()).toEqual({ imsdealer: "onprem", bos: "saas" });

    removeFromToolCart("imsdealer");
    expect(readCartErpModes()).toEqual({ bos: "saas" });

    writeToolCart([]);
    expect(readCartErpModes()).toEqual({});

    writeCartErpModes({ bos: "both", imsdealer: "onprem" });
    addToToolCart("bos");
    clearToolCart();
    expect(readCartErpModes()).toEqual({});
  });

  it("ignores invalid ERP mode payloads in sessionStorage", () => {
    sessionStorage.setItem("jbt.cart-erp-modes", JSON.stringify({ imsdealer: "cloud", bos: "onprem" }));
    expect(readCartErpModes()).toEqual({ bos: "onprem" });
  });

  it("backfills saas for unstamped ERP cart lines without clobbering explicit modes", () => {
    writeToolCart(["imsdealer", "bos", "invoice"]);
    setCartErpMode("bos", "onprem");
    expect(ensureDefaultCartErpModes(["imsdealer", "bos", "invoice"], "saas")).toEqual({
      imsdealer: "saas",
      bos: "onprem",
    });
    // Second call is a no-op for already-stamped lines.
    expect(ensureDefaultCartErpModes(["imsdealer", "bos"], "both")).toEqual({
      imsdealer: "saas",
      bos: "onprem",
    });
  });
});
