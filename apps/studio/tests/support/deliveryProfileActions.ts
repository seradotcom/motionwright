import type { Page } from "@playwright/test";

export async function openDeliveryProfilePicker(page: Page) {
  const launcher = page.getByRole("button", { name: "Profiles", exact: true });
  const selector = page.getByRole("complementary", { name: "Output profiles", exact: true });
  await launcher.or(selector).first().waitFor({ state: "visible" });
  if (await launcher.isVisible() && await launcher.getAttribute("aria-expanded") === "false") {
    await launcher.press("Enter");
  }
}

export async function openDeliveryProfileCustomization(page: Page) {
  const customization = page.locator(".delivery-profile-customization");
  await customization.waitFor({ state: "visible" });
  if (await customization.getAttribute("open") === null) {
    await customization.locator(":scope > summary").press("Enter");
  }
}

export async function openDeliveryProfileAction(page: Page, action: "create" | "derive") {
  const button = action === "create"
    ? page.getByRole("button", { name: "Create profile", exact: true })
    : page.getByRole("button", { name: /^Create variant of / });
  const manage = page.getByRole("button", { name: "Manage profiles", exact: true });
  await openDeliveryProfilePicker(page);
  await button.or(manage).first().waitFor({ state: "visible" });
  if (!await button.isVisible()) await manage.press("Enter");
  return button;
}
