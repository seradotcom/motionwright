import { expect, test } from "@playwright/test";

const sections = [
  ["Compose", "Components"],
  ["Plan", "Production plan"],
  ["Sources", "Native sources"],
  ["Generation", "Generation journal"],
  ["Review", "Render impact"],
] as const;

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Production", exact: true }).click();
});

test("each section opens its first tool, and the nav and content always agree", async ({ page }) => {
  const tools = page.getByRole("navigation", { name: "Production tools", exact: true });
  for (const [section, tool] of sections) {
    const button = tools.getByRole("button", { name: section, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(tools.getByRole("button", { name: tool, exact: true })).toHaveAttribute("aria-current", "page");
    await expect(tools.locator("[aria-current=page]")).toHaveCount(1);
    await expect(tools.locator("[aria-expanded=true]")).toHaveCount(1);
    await expect(button).not.toHaveAccessibleDescription("");
    // Clicking the open section changes nothing.
    await button.click();
    await expect(tools.getByRole("button", { name: tool, exact: true })).toHaveAttribute("aria-current", "page");
  }
  await expect(page.getByText("Current tool", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Resume / })).toHaveCount(0);
});

test("a section reopens on the tool last used there", async ({ page }) => {
  const tools = page.getByRole("navigation", { name: "Production tools", exact: true });
  await tools.getByRole("button", { name: "Sources", exact: true }).click();
  await tools.getByRole("button", { name: "Measured data", exact: true }).click();
  await tools.getByRole("button", { name: "Plan", exact: true }).click();
  await tools.getByRole("button", { name: "Sources", exact: true }).click();
  await expect(tools.getByRole("button", { name: "Measured data", exact: true })).toHaveAttribute("aria-current", "page");
});

test("arrow keys walk the visible rows and every tool explains itself", async ({ page }) => {
  const tools = page.getByRole("navigation", { name: "Production tools", exact: true });
  const compose = tools.getByRole("button", { name: "Compose", exact: true });
  await compose.focus();
  await page.keyboard.press("ArrowDown");
  await expect(tools.getByRole("button", { name: "Components", exact: true })).toBeFocused();
  await expect(tools.getByRole("button", { name: "Components", exact: true })).toHaveAttribute("data-studio-tooltip", /appears in the film/);
  await page.keyboard.press("End");
  await expect(tools.getByRole("button", { name: "Review", exact: true })).toBeFocused();
  await page.keyboard.press("Home");
  await expect(compose).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(compose).toBeFocused();
  for (const row of await tools.locator(".production-tool-group:not([hidden]) > button").all())
    expect((await row.getAttribute("data-studio-tooltip"))?.length).toBeGreaterThan(10);
});

test("narrow screens use one grouped tool select with its purpose", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const tool = page.getByRole("combobox", { name: "Production tool", exact: true });
  await expect(tool).toHaveValue("component");
  await expect(tool).toHaveAccessibleDescription("Type the text that appears in the film and choose its layout.");
  await expect(tool.locator("optgroup")).toHaveCount(5);
  await tool.selectOption({ label: "Pixel contrast" });
  await expect(tool).toHaveAccessibleDescription("Measure text contrast on the rendered frame.");
  await expect(page.getByText("Current tool", { exact: true })).toHaveCount(0);
});
