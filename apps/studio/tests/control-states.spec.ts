import { expect, test, type Page } from "@playwright/test";

/*
 * One hover surface per control, hover is visible, and keyboard focus shows a ring.
 * Scans every visible control in the default workspace in both themes.
 */
type Paint = { layers: string[]; signature: string; outline: string };

const controlSelector = "button:not([disabled]), summary, [role='switch'], .mw-menu-row, .mw-segment";
const within = (scope: string) => controlSelector.split(", ").map(item => scope + " " + item).join(", ");

async function paint(page: Page, controls: string, index: number): Promise<Paint> {
  return page.locator(controls).nth(index).evaluate(element => {
    const painted = (color: string) => Boolean(color) && color !== "transparent" && !/rgba\(0, 0, 0, 0\)|\/ 0\)$/.test(color);
    const layers: string[] = [];
    const own = getComputedStyle(element);
    if (painted(own.backgroundColor)) layers.push("own");
    for (const pseudo of ["::before", "::after"]) {
      const style = getComputedStyle(element, pseudo);
      if (style.content !== "none" && style.content !== "normal" && painted(style.backgroundColor) && parseFloat(style.width) > 10) layers.push(pseudo);
    }
    for (const child of element.querySelectorAll("*")) {
      const style = getComputedStyle(child);
      const box = child.getBoundingClientRect();
      // A child that fills most of the control would read as a second surface.
      const host = element.getBoundingClientRect();
      if (painted(style.backgroundColor) && box.width > host.width * 0.6 && box.height > host.height * 0.6
        && !child.matches("input, select, textarea, img, canvas, video, [role='switch'], .mw-switch")) layers.push("child");
    }
    const before = getComputedStyle(element, "::before");
    const signature = [own.backgroundColor, own.color, own.boxShadow, own.filter, own.borderColor, own.textDecorationLine, own.opacity,
      before.backgroundColor, before.opacity, before.transform,
      // A control may paint through a child surface (the panel disclosure circle) or recolour its label.
      ...[...element.querySelectorAll("*")].flatMap(child => {
        const style = getComputedStyle(child);
        const pseudo = getComputedStyle(child, "::before");
        return [style.backgroundColor, style.color, style.textDecorationLine, pseudo.backgroundColor];
      })].join("|");
    const outline = [own.outlineStyle !== "none" ? own.outlineWidth : "", before.outlineStyle !== "none" ? before.outlineWidth : "",
      own.boxShadow.includes("0px 0px 0px") ? "ring" : ""].join("");
    return { layers, signature, outline };
  });
}

async function scan(page: Page, scope: string) {
  const controls = within(scope);
  const total = await page.locator(controls).count();
  const doubled: string[] = [];
  const silent: string[] = [];
  const unfocused: string[] = [];
  for (let index = 0; index < total; index += 1) {
    const control = page.locator(controls).nth(index);
    if (!(await control.isVisible())) continue;
    await control.scrollIntoViewIfNeeded().catch(() => undefined);
    const box = await control.boundingBox();
    if (!box || box.width < 8 || box.height < 8) continue;
    // Hover only what the pointer can reach: skip a control covered by another surface.
    const reachable = await control.evaluate((node, [x, y]) => {
      const hit = document.elementFromPoint(x, y);
      return Boolean(hit && (node === hit || node.contains(hit)));
    }, [box.x + box.width / 2, box.y + box.height / 2]);
    if (!reachable) continue;
    // The current or selected item already shows its strongest state.
    const selected = await control.evaluate(node => ["aria-current", "aria-pressed", "aria-selected", "aria-checked"]
      .some(name => !["false", null].includes(node.getAttribute(name))) || node.matches(":has(> input:checked)"));
    const name = (await control.evaluate(node => (node.getAttribute("aria-label") ?? node.textContent ?? "").trim().slice(0, 40)))
      || await control.evaluate(node => node.className.toString());
    await page.mouse.move(1, 1);
    const rest = await paint(page, controls, index);
    // Hover through Playwright so the pointer lands on this control even if the panel is still settling,
    // and only judge once the browser agrees the control is hovered and the colour has eased in.
    let hover = rest;
    let hovered = false;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await control.hover({ timeout: 2_000 }).catch(() => undefined);
      hovered = await control.evaluate(node => node.matches(":hover"));
      hover = await paint(page, controls, index);
      if (hovered && hover.signature !== rest.signature) break;
      await page.waitForTimeout(80);
    }
    if (hover.layers.length > 1) doubled.push(name + " [" + hover.layers.join(", ") + "]");
    // A control a passing tooltip kept from being hovered is not evidence either way.
    if (hovered && !selected && hover.signature === rest.signature) silent.push(name);
    await page.mouse.move(1, 1);
    await page.keyboard.press("Shift");
    await control.focus();
    const focused = await paint(page, controls, index);
    if (!focused.outline) unfocused.push(name);
  }
  expect.soft(doubled, scope + ": controls that paint two surfaces on hover").toEqual([]);
  expect.soft(silent, scope + ": controls whose hover changes nothing").toEqual([]);
  expect.soft(unfocused, scope + ": controls without a visible focus ring").toEqual([]);
}

for (const colorScheme of ["dark", "light"] as const) {
  test(`every visible control has one hover surface and a focus ring in ${colorScheme}`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1440, height: 940 });
    await page.goto("/");
    await expect(page.locator(".app-shell")).toBeVisible();
    await scan(page, "body");
    await page.getByRole("button", { name: "Agent", exact: true }).press("Enter");
    const dock = page.getByRole("complementary", { name: "Agent", exact: true });
    await expect(dock).toBeVisible();
    await scan(page, ".assistant-dock");
    await dock.getByRole("button", { name: "Agent position", exact: true }).click();
    await expect(page.locator(".assistant-placement-choices")).toBeVisible();
    await scan(page, ".assistant-placement-choices");
    await page.keyboard.press("Escape");
    await dock.getByRole("button", { name: "More Agent actions", exact: true }).click();
    await expect(page.locator(".agent-actions-menu")).toBeVisible();
    await scan(page, ".agent-actions-menu");
  });
}
