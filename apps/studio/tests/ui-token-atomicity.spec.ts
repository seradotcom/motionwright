import { expect, test, type Locator, type Page } from "@playwright/test";

// One component token restyles every legacy button family at once.
const RADIUS = "13px";

async function overrideButtonRadius(page: Page) {
  await page.addStyleTag({ content: "@layer tokens { :root { --button-radius: " + RADIUS + "; } }" });
}

async function radius(control: Locator) {
  await expect(control).toBeVisible();
  return control.evaluate(element => getComputedStyle(element).borderTopLeftRadius);
}

test("--button-radius restyles Agent, Deliver, project library and Timeline buttons", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Reasoning is solved", { exact: true }).first()).toBeVisible();
  await overrideButtonRadius(page);

  const timeline = page.locator(".timeline-panel").getByRole("button", { name: "Fit project", exact: true });
  expect(await radius(timeline)).toBe(RADIUS);

  await page.getByRole("navigation", { name: "Workspace tools", exact: true }).getByRole("button", { name: "Agent", exact: true }).click();
  const agent = page.getByRole("complementary", { name: "Agent", exact: true }).locator(".assistant-header-actions .icon-button").first();
  expect(await radius(agent)).toBe(RADIUS);

  await page.getByRole("button", { name: "Deliver", exact: true }).first().click();
  const deliver = page.locator(".deliver-view .button").filter({ visible: true }).first();
  expect(await radius(deliver)).toBe(RADIUS);

  // The project library dialog needs the desktop bridge, so its button family
  // and the remaining icon families are probed with detached sample controls.
  for (const family of ["project-library-button", "plain-icon", "icon-action"]) {
    const probe = await page.evaluateHandle(className => {
      const element = document.createElement("button");
      element.type = "button";
      element.className = className;
      element.textContent = "Probe";
      document.body.append(element);
      return element;
    }, family);
    expect(await probe.evaluate(element => getComputedStyle(element).borderTopLeftRadius), family)
      .toBe(family === "plain-icon" ? "12px" : RADIUS);
    await probe.evaluate(element => element.remove());
  }
});
