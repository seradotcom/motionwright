import type { Page } from "@playwright/test";

export async function openDeliveryProfileAction(page: Page, action: "create" | "derive") {
  const button = action === "create"
    ? page.getByRole("button", { name: "Create profile", exact: true })
    : page.getByRole("button", { name: /^Create variant of / });
  const manage = page.getByRole("button", { name: "Manage profiles", exact: true });
  await button.or(manage).first().waitFor({ state: "visible" });
  if (!await button.isVisible()) await manage.press("Enter");
  return button;
}
