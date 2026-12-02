import type { Page } from "@playwright/test";

const toolAreas = {
  Components: "Compose",
  "Craft library": "Compose",
  ProductStage: "Compose",
  Camera: "Compose",
  "Scene boundaries": "Compose",
  Graph: "Compose",
  "Scoped changes": "Compose",
  "Production plan": "Plan",
  "Brand & taste": "Plan",
  "Native sources": "Sources",
  "Capture sources": "Sources",
  "Source boards": "Sources",
  "Measured data": "Sources",
  Procedural: "Sources",
  "Identity & consent": "Generation",
  "Generation journal": "Generation",
  "Render impact": "Review",
  Evaluators: "Review",
  "Native inspection": "Review",
  "Pixel contrast": "Review",
  Distillation: "Review",
} as const;

export async function openProductionTool(page: Page, tool: keyof typeof toolAreas, activation: "click" | "keyboard" = "click") {
  const workspace = page.getByRole("region", { name: "Creative production workstation", exact: true });
  await workspace.waitFor({ state: "visible" });
  const area = toolAreas[tool];
  const sidebar = workspace.getByRole("navigation", { name: "Production tools", exact: true });
  if (await sidebar.isVisible()) {
    const areaButton = sidebar.getByRole("button", { name: area, exact: true });
    if (await areaButton.getAttribute("aria-pressed") !== "true") {
      if (activation === "keyboard") await areaButton.press("Enter");
      else await areaButton.click();
    }
    const toolButton = sidebar.getByRole("group", { name: area, exact: true })
      .getByRole("button", { name: tool, exact: true });
    if (activation === "keyboard") await toolButton.press("Enter");
    else await toolButton.click();
  } else {
    const areaSelect = workspace.getByRole("combobox", { name: "Production area", exact: true });
    if (await areaSelect.locator("option:checked").textContent() !== area) await areaSelect.selectOption({ label: area });
    await workspace.getByRole("combobox", { name: "Production tool", exact: true }).selectOption({ label: tool });
  }
}
