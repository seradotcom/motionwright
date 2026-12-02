import { openProductionTool } from "./support/productionTools";
import { expect, test } from "@playwright/test";

test("identity intake focuses the registry and requires an imported declaration", async ({page}) => {
  await page.goto("/");
  await page.getByRole("button", {name:"Production",exact:true}).click();
  await openProductionTool(page, "Identity & consent");
  await expect(page.getByRole("heading", {name:"Identity and consent",exact:true})).toBeFocused();
  await expect(page.getByText("No identity sources are registered.")).toBeVisible();
  await page.keyboard.press("Tab");
  const addSource=page.getByRole("button", {name:"Add identity source",exact:true});
  await expect(addSource).toBeFocused();
  const openMedia = page.getByRole("button", { name: "Open Media", exact: true });
  const revision = await page.locator(".revision-chip").first().innerText();
  await openMedia.press("Enter");
  await expect(page.getByRole("heading", { name: "Media", exact: true })).toBeFocused();
  await expect(page.getByText("Open the desktop app to import or preview original files.")).toBeVisible();
  await page.getByRole("button", { name: "Back to Identity and consent", exact: true }).press("Enter");
  await expect(openMedia).toBeFocused();
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
  await addSource.click();
  await expect(page.getByRole("heading", {name:"Add identity source",exact:true})).toBeFocused();
  await expect(page.getByLabel("Verify provenance file")).toBeDisabled();
  await expect(page.getByRole("button", {name:"Register declared identity source"})).toBeDisabled();
  await expect(page.getByLabel("Verify consent file")).toHaveCount(0);
});
