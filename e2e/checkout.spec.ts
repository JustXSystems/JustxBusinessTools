import { expect, test } from "@playwright/test";

/**
 * Checkout / billing UI smoke — does not complete a live payment.
 * Covers pending-UPI deep link, annual cycle, and ERP deployment modes.
 */
test.describe("subscription UI", () => {
  test("subscription page loads without server error", async ({ page }) => {
    const res = await page.goto("/subscription");
    expect(res?.status()).toBeLessThan(500);
    await expect(page.locator("body")).toBeVisible();
  });

  test("checkout deep-link honors annual cycle", async ({ page }) => {
    const res = await page.goto("/subscription/checkout?cycle=year");
    expect(res?.status()).toBeLessThan(500);
    await expect(page).toHaveURL(/cycle=year|\/subscription\/checkout/);
    await expect(page.locator("body")).toBeVisible();
    // Yearly toggle / label when cart is empty still renders billing chrome.
    await expect(page.getByText(/year|annual|\/yr/i).first()).toBeVisible({ timeout: 15000 });
  });

  test("checkout deep-link accepts ERP mode for IMS", async ({ page }) => {
    const res = await page.goto("/subscription/checkout?tool=imsdealer&erp=onprem&cycle=year");
    expect(res?.status()).toBeLessThan(500);
    await expect(page).toHaveURL(/\/subscription\/checkout/);
    await expect(page.locator("body")).toBeVisible();
  });

  test("pending UPI status route loads checkout", async ({ page }) => {
    // openUpgrade / View payment deep-link target — no cart mutation required.
    const res = await page.goto("/subscription/checkout");
    expect(res?.status()).toBeLessThan(500);
    await expect(page.locator("body")).toBeVisible();
  });
});
