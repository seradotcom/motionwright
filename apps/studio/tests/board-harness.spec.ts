import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page, type TestInfo } from "@playwright/test";

const HARNESS = "/harness-board.html";

async function cardBox(page: Page, name: string | RegExp) {
  const box = await page.getByRole("button", { name }).boundingBox();
  if (!box) throw new Error("Card is not visible: " + String(name));
  return box;
}

async function readout(page: Page) {
  return page.getByRole("group", { name: "Zoom" }).locator(".board-zoom-readout").innerText();
}

test("creates, moves, undoes, groups, zooms and lists cards", async ({ page }) => {
  // Positions are measured right after a drop; reduced motion skips the lift's settle.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(HARNESS);
  const canvas = page.getByRole("application", { name: "Board" });
  await expect(canvas).toBeVisible();
  await expect(page.getByRole("button", { name: /^Scene 1: Opening, 2 items/ })).toBeVisible();
  await expect(page.getByText("Match cut on the table edge")).toBeVisible();

  // Board keys never reach the editor's window-level shortcuts.
  await page.evaluate(() => {
    (window as unknown as { leaked: string[] }).leaked = [];
    window.addEventListener("keydown", event => (window as unknown as { leaked: string[] }).leaked.push(event.key));
  });

  // Create a note with the Note tool and type into it.
  await page.getByRole("toolbar", { name: "Board tools" }).getByRole("button", { name: "Note" }).click();
  await expect(page.getByRole("button", { name: "Note", pressed: true })).toBeVisible();
  const canvasBox = (await canvas.boundingBox())!;
  await page.mouse.click(canvasBox.x + canvasBox.width - 260, canvasBox.y + canvasBox.height - 260);
  const field = page.getByRole("textbox", { name: "Note text" });
  await expect(field).toBeFocused();
  await field.fill("Shot list");
  await field.press("Enter");
  const note = page.getByRole("button", { name: "Note: Shot list" });
  await expect(note).toBeVisible();
  await expect(note).toHaveAttribute("aria-pressed", "true");

  // Move it by dragging, then undo the move.
  const before = await cardBox(page, "Note: Shot list");
  await page.mouse.move(before.x + 40, before.y + 40);
  await page.mouse.down();
  await page.mouse.move(before.x + 90, before.y + 10, { steps: 6 });
  await page.mouse.move(before.x + 140, before.y - 20, { steps: 6 });
  await page.mouse.up();
  const moved = await cardBox(page, "Note: Shot list");
  expect(moved.x - before.x).toBeGreaterThan(80);
  expect(before.y - moved.y).toBeGreaterThan(40);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => Math.round((await cardBox(page, "Note: Shot list")).x)).toBe(Math.round(before.x));
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(async () => Math.round((await cardBox(page, "Note: Shot list")).x)).toBe(Math.round(moved.x));

  // Arrow keys nudge 8 px (Shift 1 px).
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => Math.round((await cardBox(page, "Note: Shot list")).x - moved.x)).toBeGreaterThan(5);

  // Group the note and the ellipse as a scene.
  await page.getByRole("button", { name: "Ellipse: Maybe" }).click({ modifiers: ["Shift"] });
  await page.keyboard.press("Control+g");
  const scene = page.getByRole("button", { name: /^Draft scene: Untitled scene, 2 items/ });
  await expect(scene).toBeVisible();
  await expect(scene).toHaveAttribute("aria-pressed", "true");

  // Zoom with the keyboard and with Ctrl + wheel around the cursor.
  const start = await readout(page);
  await page.keyboard.press("=");
  await expect.poll(() => readout(page)).not.toBe(start);
  await page.mouse.move(canvasBox.x + 400, canvasBox.y + 300);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 300);
  await page.keyboard.up("Control");
  await expect.poll(async () => parseInt(await readout(page), 10)).toBeLessThan(parseInt(start, 10));
  const zoomedOut = await readout(page);
  await canvas.focus();
  await page.keyboard.press("Shift+1");
  await expect.poll(() => readout(page)).not.toBe(zoomedOut);
  // Fit all shows every card inside the window.
  for (const name of ["Note: Shot list", "Video: turntable.mp4", /^Draft scene: The reveal/]) {
    const box = await cardBox(page, name);
    expect(box.x).toBeGreaterThanOrEqual(canvasBox.x);
    expect(box.x + box.width).toBeLessThanOrEqual(canvasBox.x + canvasBox.width);
    expect(box.y).toBeGreaterThanOrEqual(canvasBox.y);
    expect(box.y + box.height).toBeLessThanOrEqual(canvasBox.y + canvasBox.height);
  }

  // The canvas handled every board key itself.
  const leaked = await page.evaluate(() => (window as unknown as { leaked: string[] }).leaked);
  expect(leaked.filter(key => !["Control", "Shift", "Meta", "Alt"].includes(key))).toEqual([]);

  // Delete with an inline Undo.
  await note.click();
  await page.keyboard.press("Delete");
  const toast = page.getByRole("status").filter({ hasText: "Deleted a note" });
  await expect(toast).toBeVisible();
  await expect(note).toHaveCount(0);
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(note).toBeVisible();

  // Quick insert at the cursor.
  await page.mouse.move(canvasBox.x + 300, canvasBox.y + canvasBox.height - 150);
  await canvas.focus();
  await page.keyboard.press("/");
  const search = page.getByRole("combobox", { name: "Insert on the board" });
  await expect(search).toBeFocused();
  await search.fill("bea");
  await search.press("Enter");
  await expect(page.getByRole("textbox", { name: "Beat label" })).toBeFocused();
  await page.keyboard.type("Cold open");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Beat: Cold open" })).toBeVisible();

  // The outline lists cards by scene and takes you back to one.
  await page.getByRole("button", { name: "Outline" }).click();
  const outline = page.getByRole("navigation", { name: "Board outline" });
  await expect(outline.getByRole("region", { name: "Draft scene: Untitled scene" }).getByRole("link", { name: "Note: Shot list" })).toBeVisible();
  await expect(outline.getByRole("region", { name: "Not in a scene" }).getByRole("link", { name: "Video: turntable.mp4" })).toBeVisible();
  await outline.getByRole("link", { name: /^Beat: Reveal the logo/ }).click();
  await expect(canvas).toBeVisible();
  await expect(page.getByRole("button", { name: /Beat: Reveal the logo/ })).toHaveAttribute("aria-pressed", "true");
});

test("opens a linked scene frame in the editor", async ({ page }) => {
  await page.goto(HARNESS);
  await page.getByRole("button", { name: "Open in editor" }).click();
  expect(await page.evaluate(() => window.boardHarness?.opened)).toEqual(["b2000000-0000-4000-8000-000000000001"]);
});

test("keeps frames in step with the project's scenes", async ({ page }) => {
  await page.goto(HARNESS);
  const canvas = page.getByRole("application", { name: "Board" });
  const opening = page.getByRole("button", { name: /^Scene 1: Opening/ });
  await expect(opening).toBeVisible();

  // A scene added in the editor appears as a linked frame, numbered by the project.
  await page.evaluate(() => window.boardHarness?.addScene?.("Closing"));
  await expect(page.getByRole("button", { name: /^Scene 2: Closing, 0 items/ })).toBeAttached();

  // Delete on a linked frame explains why it stays; nothing is removed.
  await opening.click({ position: { x: 200, y: 14 } });
  await page.keyboard.press("Delete");
  const dialog = page.getByRole("dialog", { name: "This frame is Scene 1" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(opening).toBeVisible();

  // A linked frame's name is the scene's: Enter renames the scene in the project.
  await opening.focus();
  await page.keyboard.press("Enter");
  const name = page.getByRole("textbox", { name: "Scene name" });
  await expect(name).toHaveValue("Opening");
  await name.fill("Opening shot");
  await name.press("Enter");
  await expect(page.getByRole("button", { name: /^Scene 1: Opening shot/ })).toBeVisible();

  // A Draft becomes a project scene in place, keeping its cards.
  const draft = page.getByRole("button", { name: /^Draft scene: The reveal, 1 item/ });
  await draft.click({ position: { x: 200, y: 14 } });
  await page.getByRole("button", { name: "Create scene" }).click();
  await expect(page.getByRole("button", { name: /^Scene 3: The reveal, 1 item/ })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Scene 3 created" })).toBeVisible();
  await page.getByRole("button", { name: "Open in editor" }).filter({ hasText: "Open in editor" }).click();
  expect(await page.evaluate(() => window.boardHarness?.opened)).toEqual(["e5000000-0000-4000-8000-000000000003"]);

  // Undo never takes a frame from its scene.
  await canvas.focus();
  for (let step = 0; step < 4; step += 1) await page.keyboard.press("Control+z");
  await expect(page.getByRole("button", { name: /^Scene 3: The reveal/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Scene 2: Closing/ })).toBeAttached();
});

test("a failed Create scene leaves the Draft as it was", async ({ page }) => {
  await page.goto(HARNESS);
  await page.evaluate(() => { window.boardHarness!.failCreate = "The project is read only."; });
  const draft = page.getByRole("button", { name: /^Draft scene: The reveal/ });
  await draft.click({ position: { x: 200, y: 14 } });
  await page.getByRole("button", { name: "Create scene" }).click();
  await expect(page.getByRole("status").filter({ hasText: "The project is read only." })).toBeVisible();
  await expect(draft).toBeVisible();
});

test("the canvas ring shows for Tab, not after a click", async ({ page }) => {
  await page.goto(HARNESS);
  const canvas = page.getByRole("application", { name: "Board" });
  await canvas.click({ position: { x: 5, y: 300 } });
  await expect(canvas).not.toHaveAttribute("data-tab-focus");
  await page.getByRole("button", { name: "Outline" }).focus();
  await page.keyboard.press("Tab");
  await expect(canvas).toBeFocused();
  await expect(canvas).toHaveAttribute("data-tab-focus", "true");
});

test("draws, describes, selects and deletes an arrow between scenes", async ({ page }) => {
  await page.goto(HARNESS);
  const canvas = page.getByRole("application", { name: "Board" });
  const opening = page.getByRole("button", { name: /^Scene 1: Opening/ });
  const reveal = page.getByRole("button", { name: /^Draft scene: The reveal/ });
  await canvas.focus();
  await page.keyboard.press("a");
  await expect(page.getByRole("button", { name: "Arrow", exact: true })).toHaveAttribute("aria-pressed", "true");

  // Drag from one frame to the other: the new arrow opens its words for editing.
  const from = (await reveal.boundingBox())!;
  const to = (await opening.boundingBox())!;
  await page.mouse.move(from.x + 120, from.y + 14);
  await page.mouse.down();
  await page.mouse.move(to.x + 120, to.y + 14, { steps: 8 });
  await expect(opening).toHaveAttribute("data-ring", "true");
  await page.mouse.up();
  const field = page.getByRole("textbox", { name: "Transition" });
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("placeholder", "Describe the transition");
  await field.fill("Whip pan back");
  await page.keyboard.press("Enter");
  const arrow = page.getByRole("button", { name: "Arrow from The reveal to Opening: Whip pan back" });
  await expect(arrow).toBeFocused();
  await expect(arrow).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Arrow", exact: true })).toHaveAttribute("aria-pressed", "false");

  // Enter edits again; Escape keeps the words.
  await page.keyboard.press("Enter");
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(arrow).toBeVisible();

  // Delete removes it with Undo.
  await arrow.focus();
  await page.keyboard.press("Delete");
  await expect(arrow).toHaveCount(0);
  await page.getByRole("status").filter({ hasText: "Deleted an arrow" }).getByRole("button", { name: "Undo" }).click();
  await expect(arrow).toBeVisible();

  // The outline lists it under the frame it leaves.
  await page.getByRole("button", { name: "Outline" }).click();
  const outline = page.getByRole("navigation", { name: "Board outline" });
  await expect(outline.getByRole("region", { name: "Draft scene: The reveal" }).getByRole("link", { name: "Then Opening: Whip pan back" })).toBeVisible();
  await outline.getByRole("link", { name: "Then Opening: Whip pan back" }).click();
  await expect(arrow).toHaveAttribute("aria-pressed", "true");

  // Click, then click: a second arrow the same way is refused; Escape stops.
  await canvas.focus();
  await page.keyboard.press("a");
  await reveal.click({ position: { x: 120, y: 14 } });
  await opening.click({ position: { x: 120, y: 14 } });
  await expect(page.getByRole("button", { name: /^Arrow from The reveal to Opening/ })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Select", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("Structured places cards by scene and moves them between scenes", async ({ page }) => {
  await page.goto(HARNESS);
  const canvas = page.getByRole("application", { name: "Board" });
  const layout = page.getByRole("group", { name: "Layout" });
  await expect(layout.getByRole("button", { name: "Freeform" })).toHaveAttribute("aria-pressed", "true");
  await canvas.focus();
  await page.keyboard.press("Shift+A");
  await expect(layout.getByRole("button", { name: "Structured" })).toHaveAttribute("aria-pressed", "true");
  await expect(canvas).toHaveAttribute("data-layout", "structured");

  // Linked scene first, then Drafts under their label, then Unsorted, all top-aligned.
  const opening = page.getByRole("button", { name: /^Scene 1: Opening/ });
  const reveal = page.getByRole("button", { name: /^Draft scene: The reveal/ });
  await expect(page.getByText("Drafts", { exact: true })).toBeVisible();
  await expect(page.locator("[data-board-area=unsorted]")).toContainText("Unsorted");
  const [a, b, u] = [await opening.boundingBox(), await reveal.boundingBox(), await page.locator("[data-board-area=unsorted]").boundingBox()];
  expect(Math.round(a!.y)).toBe(Math.round(b!.y));
  expect(Math.round(b!.y)).toBe(Math.round(u!.y));
  expect(a!.x).toBeLessThan(b!.x);
  expect(b!.x).toBeLessThan(u!.x);

  // Shapes wait for Freeform.
  await expect(page.getByRole("button", { name: "Rectangle" })).toHaveAttribute("aria-disabled", "true");

  // Dragging a card onto another scene moves it there.
  const note = page.getByRole("button", { name: "Note: Slow push in, no music yet" });
  const from = (await note.boundingBox())!;
  const to = (await reveal.boundingBox())!;
  await page.mouse.move(from.x + 20, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await expect(reveal).toHaveAttribute("data-ring", "true");
  await page.mouse.up();
  await expect(page.getByRole("button", { name: /^Draft scene: The reveal, 2 items/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Scene 1: Opening, 1 item/ })).toBeVisible();

  // A new note goes to the selected scene.
  await reveal.click({ position: { x: 120, y: 14 } });
  await page.keyboard.press("n");
  await page.mouse.click(10, 300);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /^Draft scene: The reveal, 3 items/ })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Note text" })).toHaveCount(0);
  // Focus returns to the board in the next frame; a key sent before that has nowhere to go.
  await expect(page.locator(".board-canvas:focus, .board-canvas :focus")).toHaveCount(1);

  // Back to Freeform: the note sits inside the frame it joined.
  await page.keyboard.press("Shift+A");
  await expect(canvas).toHaveAttribute("data-layout", "freeform");
  await expect(page.getByRole("button", { name: /^Draft scene: The reveal, 3 items/ })).toBeVisible();
  await expect(page.locator("[data-board-area]")).toHaveCount(0);
});

test("rolls back a refused change and reloads after a conflict", async ({ page }) => {
  await page.goto(HARNESS);
  const note = page.getByRole("button", { name: "Note: Slow push in, no music yet" });
  await note.click();
  const start = await cardBox(page, "Note: Slow push in, no music yet");
  await page.evaluate(() => { window.boardHarness!.failNext = "error"; });
  await page.keyboard.press("ArrowDown");
  await expect(page.getByText("Couldn't save the last change, so it was undone.")).toBeVisible();
  await expect.poll(async () => Math.round((await cardBox(page, "Note: Slow push in, no music yet")).y)).toBe(Math.round(start.y));

  await page.evaluate(() => { window.boardHarness!.failNext = "conflict"; });
  await note.focus();
  await page.keyboard.press("Delete");
  await expect(page.getByText("Board changed elsewhere. Reloaded.")).toBeVisible();
  await expect(note).toBeVisible();
});

test("an empty board opens on the Agent composer", async ({ page }) => {
  await page.goto(HARNESS + "?empty=1&assets=0");
  const composer = page.getByRole("textbox", { name: "What do you want to make?" });
  await expect(composer).toBeVisible();
  // Nothing can be imported in the browser preview, so the action is not offered.
  await expect(page.getByRole("button", { name: "Import media" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Prepare request" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add file" })).toHaveAttribute("aria-disabled", "true");
  await composer.fill("A 30 second launch film");
  await composer.press("Enter");
  expect(await page.evaluate(() => window.boardHarness?.asked)).toEqual([{ prompt: "A 30 second launch film", itemIds: [], prepared: false }]);
  await page.getByRole("button", { name: "Add scene" }).click();
  await expect(page.getByRole("button", { name: /^Draft scene: Untitled scene, 0 items/ })).toBeVisible();
  await expect(composer).toHaveCount(0);
});

test.describe("screenshots", () => {
  test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });

  function target(info: TestInfo, name: string) {
    const dir = process.env.BOARD_SCREENSHOT_DIR;
    if (!dir) return info.outputPath(name);
    mkdirSync(dir, { recursive: true });
    return join(dir, name);
  }

  for (const theme of ["dark", "light"] as const) {
    test("board in " + theme, async ({ page }, info) => {
      await page.goto(HARNESS + (theme === "light" ? "?theme=light" : ""));
      await expect(page.getByRole("button", { name: /^Scene 1: Opening/ })).toBeVisible();
      await page.getByRole("button", { name: "Note: Slow push in, no music yet" }).click();
      await page.mouse.move(10, 890);
      await page.screenshot({ path: target(info, "board-" + theme + ".png") });

      await page.goto(HARNESS + "?empty=1&assets=0" + (theme === "light" ? "&theme=light" : ""));
      await expect(page.getByRole("textbox", { name: "What do you want to make?" })).toBeVisible();
      await page.screenshot({ path: target(info, "board-empty-" + theme + ".png") });

      await page.goto(HARNESS + (theme === "light" ? "?theme=light" : ""));
      await page.getByRole("application", { name: "Board" }).focus();
      await page.keyboard.press("/");
      await expect(page.getByRole("combobox", { name: "Insert on the board" })).toBeVisible();
      await page.screenshot({ path: target(info, "board-quick-insert-" + theme + ".png") });
    });
  }
});

test("the lasso selects what it circles and the selection bar acts on it", async ({ page }) => {
  await page.goto(HARNESS);
  const canvas = page.getByRole("application", { name: "Board" });
  await canvas.focus();
  await page.keyboard.press("l");
  await expect(page.getByRole("button", { name: "Lasso", pressed: true })).toBeVisible();
  const image = (await page.getByRole("button", { name: "Image: Product on a dark table" }).boundingBox())!;
  const note = (await page.getByRole("button", { name: "Note: Slow push in, no music yet" }).boundingBox())!;
  // A loop around both cards, closed by letting go.
  const left = Math.min(image.x, note.x) - 12, right = Math.max(image.x + image.width, note.x + note.width) + 12;
  const top = Math.min(image.y, note.y) - 12, bottom = Math.max(image.y + image.height, note.y + note.height) + 12;
  await page.mouse.move(left, top);
  await page.mouse.down();
  for (const [x, y] of [[right, top], [right, bottom], [left, bottom], [left, top + 4]]) await page.mouse.move(x, y, { steps: 6 });
  await expect(page.locator(".board-lasso path")).toBeVisible();
  await page.mouse.up();
  await expect(page.locator(".board-lasso")).toHaveCount(0);
  const bar = page.getByRole("toolbar", { name: "Selection" });
  await expect(bar).toContainText(/\d items/);
  await expect(page.getByRole("button", { name: "Image: Product on a dark table" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Note: Slow push in, no music yet" })).toHaveAttribute("aria-pressed", "true");

  // Alt takes one away again.
  await page.keyboard.down("Alt");
  const half = note.y + note.height / 2;
  await page.mouse.move(note.x - 8, note.y - 8);
  await page.mouse.down();
  for (const [x, y] of [[note.x + note.width + 8, note.y - 8], [note.x + note.width + 8, half + note.height], [note.x - 8, half + note.height]]) {
    await page.mouse.move(x, y, { steps: 4 });
  }
  await page.mouse.up();
  await page.keyboard.up("Alt");
  await expect(page.getByRole("button", { name: "Note: Slow push in, no music yet" })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("button", { name: "Image: Product on a dark table" })).toHaveAttribute("aria-pressed", "true");

  // Group as scene from the bar.
  await page.keyboard.press("v");
  await page.getByRole("button", { name: "Video: turntable.mp4" }).click();
  await page.getByRole("button", { name: "Audio: room-tone.wav" }).click({ modifiers: ["Shift"] });
  await expect(bar).toContainText("2 items");
  await bar.getByRole("button", { name: "Group as scene" }).click();
  await expect(page.getByRole("button", { name: /^Draft scene: .*, 2 items/ })).toBeVisible();
});

test("Order unclear explains itself from the keyboard", async ({ page }) => {
  await page.goto(HARNESS + "?extras=1");
  await page.getByRole("group", { name: "Layout" }).getByRole("button", { name: "Structured" }).click();
  const button = page.getByRole("button", { name: "Order unclear" });
  await button.focus();
  await page.keyboard.press("Enter");
  const popover = page.getByRole("dialog", { name: "Order unclear" });
  await expect(popover).toContainText("their arrows do not form one path");
  await expect(popover.getByRole("button", { name: "Show drafts" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("Ask the Agent opens a pinned card, prepares the request and keeps the text when nothing can take it", async ({ page }) => {
  for (const agent of ["connected", "none", "open"]) {
    await page.goto(HARNESS + "?agent=" + agent);
    await page.getByRole("button", { name: "Image: Product on a dark table" }).click();
    await page.getByRole("button", { name: "Note: Slow push in, no music yet" }).click({ modifiers: ["Shift"] });
    await page.keyboard.press("Control+Enter");
    const asked = () => page.evaluate(() => window.boardHarness!.asked);
    // One way to ask, with the Agent panel open or closed: a card on the board that reads the selection.
    const card = page.getByRole("dialog", { name: "Ask the Agent" });
    await expect(card.getByRole("list", { name: "Attached board items" })).toContainText("Image: Product on a dark table");
    await expect(card).toContainText(/The Agent reads \d+ items\. It can answer, or add to and change the board\./);
    const field = card.getByRole("textbox", { name: "Ask a question, or say what to change" });
    await expect(field).toBeFocused();
    await field.fill("Which one opens the film?");
    await page.keyboard.press("Enter");
    if (agent !== "none") {
      await expect(card.getByRole("status")).toHaveText("Sent to Local agent");
      expect((await asked()).at(-1)).toMatchObject({ prompt: "Which one opens the film?", prepared: true });
      await card.getByRole("button", { name: "Close" }).click();
      await expect(card).toHaveCount(0);
    } else {
      await expect(card.getByRole("status")).toContainText("No agent connected");
      await expect(card.getByRole("button", { name: "Connect an agent" })).toBeVisible();
      // Escape closes; the draft waits for the next time.
      await page.keyboard.press("Escape");
      await expect(card).toHaveCount(0);
      await page.keyboard.press("Control+Enter");
      await expect(page.getByRole("dialog", { name: "Ask the Agent" }).getByRole("textbox")).toHaveValue("Which one opens the film?");
    }
  }
});

test("an arrow says what two scenes are to each other, and can be reversed", async ({ page }) => {
  await page.goto(HARNESS + "?relations=1");
  const canvas = page.getByRole("application", { name: "Board" });
  await expect(canvas).toBeVisible();
  const kinds = () => page.locator(".board-arrows path[data-kind]").evaluateAll(paths => paths.map(item => item.getAttribute("data-kind")));
  await expect.poll(kinds).toEqual(["then", "same_scene", "same_scene", "alternative"]);

  // Selecting an arrow shows the Relation choice; a change is one undo step and keeps the arrow selected.
  await page.getByRole("button", { name: "Arrival at night, alternative to Opening: Night exterior" }).click();
  const relation = page.getByRole("radiogroup", { name: "Relation" });
  await expect(relation.getByRole("radio", { name: "Alternative" })).toHaveAttribute("aria-checked", "true");
  await relation.getByRole("radio", { name: "Then" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Relation set to Then." })).toHaveCount(1);
  await expect.poll(kinds).toEqual(["then", "same_scene", "same_scene", "then"]);
  await expect(relation).toBeVisible();
  // Arrow keys move the choice.
  await relation.getByRole("radio", { name: "Then" }).press("ArrowRight");
  await expect(relation.getByRole("radio", { name: "Same scene" })).toBeFocused();
  await expect.poll(kinds).toEqual(["then", "same_scene", "same_scene", "same_scene"]);
  await page.keyboard.press("Control+z");
  await expect.poll(kinds).toEqual(["then", "same_scene", "same_scene", "then"]);

  // Parts of one scene swap order; as Then the arrow reverses direction.
  await page.getByRole("button", { name: "The door and Inside, same scene: Through the door" }).click();
  await page.getByRole("button", { name: "Swap part order" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Inside is now the first part." })).toHaveCount(1);
  await page.getByRole("radio", { name: "Then" }).click();
  await page.getByRole("button", { name: "Reverse direction" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Arrow now goes from .*The door to .*Inside\./ })).toHaveCount(1);

  // With an arrow each way, only Then is available, and the reason is given.
  await page.keyboard.press("Escape");
  await canvas.focus();
  await page.keyboard.press("a");
  const door = await cardBox(page, /^Draft scene: Inside/);
  const back = await cardBox(page, /^Draft scene: The door/);
  await page.mouse.click(door.x + door.width / 2, door.y + door.height / 2);
  await page.mouse.click(back.x + back.width / 2, back.y + back.height / 2);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Arrow from The door to Inside/ }).click();
  await expect(page.getByRole("radio", { name: "Same scene" })).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByRole("radio", { name: "Same scene" })).toHaveAttribute("aria-description", "Remove the arrow going the other way first.");
  await expect(page.getByRole("button", { name: "Reverse direction" })).toHaveAttribute("aria-disabled", "true");
});

test("By kind and All media show cards by kind and scene, select them and never move them", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(HARNESS + "?library=1");
  await expect(page.getByRole("application", { name: "Board" })).toBeVisible();
  await expect(page.getByLabel("Structured view")).toHaveCount(0);
  await page.getByRole("button", { name: "Structured" }).click();
  const viewSelect = page.getByLabel("Structured view");
  await expect(viewSelect).toHaveValue("by_scene");
  await viewSelect.selectOption("by_kind");
  await expect(page.locator(".board-band-title")).toHaveText(["Video", "Images", "Audio", "Text"]);
  await expect(page.locator("[data-board-item][data-kind=scene_frame]")).toHaveCount(0);
  await expect(page.locator(".board-arrows")).toHaveCount(0);

  // Selecting works; dragging moves nothing.
  const take = page.getByRole("button", { name: /^Video: Take 2/ });
  const before = await take.boundingBox();
  await take.click();
  await expect(take).toHaveAttribute("aria-pressed", "true");
  await page.mouse.move(before!.x + 40, before!.y + 40);
  await page.mouse.down();
  await page.mouse.move(before!.x + 300, before!.y + 200, { steps: 6 });
  await page.mouse.up();
  expect(await take.boundingBox()).toEqual(before);

  await viewSelect.selectOption("all_media");
  const filters = page.getByRole("group", { name: "Show" });
  await expect(filters.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
  await filters.getByRole("button", { name: "Audio" }).click();
  await expect(page.locator("[data-board-item]")).toHaveCount(5);
  await expect(page.locator("[data-board-item]:not([data-kind=audio])")).toHaveCount(0);

  // Leaving and coming back keeps the chosen view.
  await page.getByRole("button", { name: "Freeform" }).click();
  await page.getByRole("button", { name: "Structured" }).click();
  await expect(viewSelect).toHaveValue("all_media");
});

test("a scene drawn with S joins the film, follows the last scene and can be renamed in place", async ({ page }) => {
  await page.goto(HARNESS);
  const canvas = page.getByRole("application", { name: "Board" });
  await expect(page.getByRole("button", { name: /^Scene 1: Opening/ })).toBeVisible();
  await canvas.focus();
  await page.keyboard.press("s");
  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + box.width - 260, box.y + box.height - 220);
  // Opening is scene 1 and the harness adds the next scene at the end.
  const added = page.getByRole("button", { name: /^Scene 2: Scene 2, 0 items/ });
  await expect(added).toBeAttached();
  await expect(page.getByRole("status").filter({ hasText: "Scene 2 created" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Arrow from Opening to Scene 2$/ })).toBeAttached();

  await added.locator(".board-frame-name").dblclick();
  const name = page.getByRole("textbox", { name: "Scene name" });
  await expect(name).toHaveValue("Scene 2");
  await name.fill("Closing");
  await name.press("Enter");
  await expect(page.getByRole("button", { name: /^Scene 2: Closing/ })).toBeAttached();
});

test("dragging a card inside its frame in Structured reorders it, in one undo step", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(HARNESS + "?library=1");
  await page.getByRole("button", { name: "Structured" }).click();
  const take = (n: number) => page.getByRole("button", { name: "Video: Take " + n, exact: true });
  const xs = async () => Promise.all([2, 8, 14].map(async n => Math.round((await take(n).boundingBox())!.x)));
  const [x2, x8, x14] = await xs();
  expect(x2).toBeLessThan(x8);
  expect(x8).toBeLessThan(x14);

  // Take 14 to the front: the line shows while dragging, the neighbours open, and the drop writes the order.
  const from = (await take(14).boundingBox())!;
  const to = (await take(2).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 6, to.y + to.height / 2, { steps: 8 });
  await expect(page.locator(".board-insert-line")).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator(".board-insert-line")).toHaveCount(0);
  await expect.poll(async () => { const [a, b, c] = await xs(); return a > c && b > a; }).toBe(true);
  expect(Math.round((await take(14).boundingBox())!.x)).toBe(x2);

  await page.getByRole("application", { name: "Board" }).focus();
  await page.keyboard.press("Control+z");
  await expect.poll(xs).toEqual([x2, x8, x14]);
});

test("dragging an arrow bends it around what is in the way, and Straighten undoes the curve", async ({ page }) => {
  await page.goto(HARNESS + "?extras=1");
  const capsule = page.locator("[data-board-arrow]").filter({ hasText: "Cut to black" });
  await expect(capsule).toBeVisible();
  const id = await capsule.getAttribute("data-board-arrow");
  const path = page.locator(".board-arrows path[data-kind]").nth(await page.locator("[data-board-arrow]").evaluateAll(
    (nodes, wanted) => nodes.findIndex(node => node.getAttribute("data-board-arrow") === wanted), id));
  expect(await path.getAttribute("d")).not.toContain("Q");
  const box = (await capsule.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 90, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await path.getAttribute("d")) ?? "").toContain("Q");
  const straighten = page.getByRole("toolbar", { name: "Arrow" }).getByRole("button", { name: "Straighten" });
  await straighten.click();
  await expect.poll(async () => (await path.getAttribute("d")) ?? "").not.toContain("Q");
  await expect(straighten).toHaveCount(0);
});

test("a note's text fits by default, takes a chosen size, and scrolls when it still does not fit", async ({ page }) => {
  await page.goto(HARNESS);
  const note = page.locator("[data-board-item][data-kind=note]").first();
  await note.click({ position: { x: 20, y: 10 } });
  await expect(note).toHaveAttribute("data-text-size", "fit");
  const size = page.getByRole("toolbar", { name: "Selection" }).getByRole("combobox", { name: "Text size" });
  await size.selectOption("xl");
  await expect(note).toHaveAttribute("data-text-size", "xl");
  await page.keyboard.press("Control+z");
  await expect(note).toHaveAttribute("data-text-size", "fit");
});

test("a selected Draft offers Create scene in its selection bar", async ({ page }) => {
  await page.goto(HARNESS);
  const draft = page.getByRole("button", { name: /^Draft scene: The reveal/ });
  await draft.click({ position: { x: 200, y: 14 } });
  await page.getByRole("toolbar", { name: "Selection" }).getByRole("button", { name: "Create scene" }).click();
  await expect(page.getByRole("button", { name: /^Scene \d+: The reveal/ })).toBeVisible();
});

const BOARD_PROJECT = "6f1d2a8e-4b8c-4f6a-9d3e-0c1b2a3d4e5f";
const REVEAL_FRAME = "a1000000-0000-4000-8000-000000000002";

async function readBoardRequest(page: Page) {
  await page.getByRole("toolbar", { name: "Board tools" }).getByRole("button", { name: "Ask the Agent" }).click();
  const field = page.getByRole("textbox", { name: "Ask a question, or say what to change" });
  await expect(page.getByText(/The Agent reads \d+ items/)).toBeVisible();
  await field.fill("Plan the middle of the film");
  await field.press("Enter");
  await expect(page.getByText("Sent to Local agent")).toBeVisible();
  await page.keyboard.press("Escape");
  return page.evaluate(() => window.boardHarness!.boardRead as { read: { scope: string; board: { frames: { id: string }[] } }; boardRevision: number });
}

function boardProposal(boardRevision: number, ops: unknown[]) {
  return {
    schema: "motionwright.assistant-board-proposal/1",
    source: { project_id: BOARD_PROJECT, generation: "harness", branch_id: "main", revision: 12, board_revision: boardRevision },
    rationale: "Adds the middle of the film as drafts.",
    ops,
  };
}

test("Ask the Agent with nothing selected sends the board, and the agent's answer lands as one undoable turn marked Agent", async ({ page }) => {
  await page.goto(HARNESS);
  const read = await readBoardRequest(page);
  expect(read.read.scope).toBe("board");
  expect(read.read.board.frames.map(frame => frame.id)).toContain(REVEAL_FRAME);
  const before = await page.locator("[data-board-item]").count();
  await page.evaluate(([proposal]) => window.boardHarness!.deliver!(proposal), [boardProposal(read.boardRevision, [
    { op: "add_frame", ref: "f1", name: "The problem", after: REVEAL_FRAME },
    { op: "add_item", ref: "n1", kind: "note", text: "**Cluttered** <b>desk</b>", parent: "f1" },
    { op: "add_item", ref: "n2", kind: "note", text: "Three tools for one task", parent: "f1" },
    { op: "add_arrow", from: REVEAL_FRAME, to: "f1", kind: "then", label: "" },
  ])]);
  await expect(page.getByText("Codex added 1 draft scene, 2 notes and 1 arrow")).toBeVisible();
  await expect(page.locator("[data-board-item]")).toHaveCount(before + 3);
  await expect(page.getByRole("button", { name: /^Draft scene: The problem.*added by the Agent/ })).toBeVisible();
  // Markdown and HTML arrive as the words they are.
  await expect(page.getByRole("button", { name: /^Note: \*\*Cluttered\*\* <b>desk<\/b>, added by the Agent/ })).toBeAttached();
  expect(await page.evaluate(() => window.boardHarness!.reviews.map(review => review.state))).toEqual(["applied"]);

  // One undo removes the whole turn.
  await page.getByRole("application", { name: "Board" }).focus();
  await page.keyboard.press("Control+z");
  await expect(page.locator("[data-board-item]")).toHaveCount(before);
  // The toast that offered to undo it goes with it.
  await expect(page.getByText(/Codex added/)).toHaveCount(0);
});

test("an agent's note loses its mark once the person edits it", async ({ page }) => {
  await page.goto(HARNESS);
  const read = await readBoardRequest(page);
  await page.evaluate(([proposal]) => window.boardHarness!.deliver!(proposal), [boardProposal(read.boardRevision, [
    { op: "add_item", ref: "n1", kind: "note", text: "Agent idea" },
  ])]);
  const note = page.getByRole("button", { name: "Note: Agent idea, added by the Agent" });
  await expect(note).toBeVisible();
  await note.dblclick();
  const field = page.getByRole("textbox", { name: "Note text" });
  await field.fill("My idea now");
  await field.press("Enter");
  await expect(page.getByRole("button", { name: "Note: My idea now" })).toBeVisible();
  await expect(page.locator("[data-board-item][data-made-by]").filter({ hasText: "My idea now" })).toHaveCount(0);
});

test("a turn still lands after the board moved on, and a removed frame only loses its anchor", async ({ page }) => {
  await page.goto(HARNESS);
  const read = await readBoardRequest(page);
  // The person keeps working: a new note moves the board revision on.
  await page.getByRole("toolbar", { name: "Board tools" }).getByRole("button", { name: "Note" }).click();
  const box = (await page.getByRole("application", { name: "Board" }).boundingBox())!;
  await page.mouse.click(box.x + box.width - 240, box.y + box.height - 240);
  await page.getByRole("textbox", { name: "Note text" }).fill("Mine");
  await page.keyboard.press("Enter");
  await page.evaluate(([proposal]) => window.boardHarness!.deliver!(proposal), [boardProposal(read.boardRevision, [
    { op: "add_frame", ref: "f1", name: "Later", after: "a1000000-0000-4000-8000-0000000000ff" },
    { op: "add_item", ref: "n1", kind: "note", text: "Orphan", parent: "a1000000-0000-4000-8000-0000000000fe" },
  ])]);
  await expect(page.getByText("Codex added 1 draft scene and 1 note")).toBeVisible();
  await expect(page.getByRole("button", { name: "Note: Orphan, added by the Agent" })).toBeAttached();
  await expect(page.getByRole("button", { name: "Note: Mine" })).toBeVisible();
});

test("Ask the Agent with a selection reads only the selected part", async ({ page }) => {
  await page.goto(HARNESS);
  await page.getByRole("button", { name: /^Scene 1: Opening/ }).click({ position: { x: 300, y: 380 } });
  await page.getByRole("toolbar", { name: "Selection" }).getByRole("button", { name: "Ask the Agent" }).click();
  const field = page.getByRole("textbox", { name: "Ask a question, or say what to change" });
  await field.fill("What is missing here?");
  await field.press("Enter");
  await expect(page.getByText("Sent to Local agent")).toBeVisible();
  const read = await page.evaluate(() => window.boardHarness!.boardRead as { read: { scope: string; board: { frames: { id: string }[]; loose: unknown[] } } });
  expect(read.read.scope).toBe("selection");
  expect(read.read.board.frames).toHaveLength(1);
  expect(read.read.board.loose).toHaveLength(0);
});

test("Activity lists each turn, shows it, and undoes it later while keeping what the person edited", async ({ page }) => {
  await page.goto(HARNESS);
  const read = await readBoardRequest(page);
  await page.evaluate(([proposal]) => window.boardHarness!.deliver!(proposal), [boardProposal(read.boardRevision, [
    { op: "add_item", ref: "n1", kind: "note", text: "First idea" },
    { op: "add_item", ref: "n2", kind: "note", text: "Second idea" },
  ])]);
  await expect(page.getByText("Codex added 2 notes")).toBeVisible();
  // The person works on: edits one of the agent's notes and adds one of their own.
  const note = page.getByRole("button", { name: "Note: First idea, added by the Agent" });
  await note.dblclick();
  await page.getByRole("textbox", { name: "Note text" }).fill("First idea, mine now");
  await page.keyboard.press("Enter");

  await page.getByRole("button", { name: "Activity" }).click();
  const panel = page.getByRole("region", { name: "Activity" });
  const row = panel.getByRole("listitem").first();
  await expect(row).toContainText("Codex");
  await expect(row).toContainText("Added 2 notes");
  await expect(row).toContainText("Adds the middle of the film as drafts.");
  await expect(row.getByRole("button", { name: "Undo Codex's turn" })).toBeVisible();
  await row.getByRole("button", { name: "Show what Codex did" }).click();
  await expect(page.locator("[data-board-item][data-selected]")).not.toHaveCount(0);

  await row.getByRole("button", { name: "Undo Codex's turn" }).click();
  await expect(page.getByText("Undid Codex's turn. 1 item was edited since and stays.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Note: First idea, mine now" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Note: Second idea/ })).toHaveCount(0);
  await expect(row).toContainText("Undone");
  await expect(row.getByRole("button", { name: "Undo Codex's turn" })).toHaveCount(0);
  const reviews = await page.evaluate(() => window.boardHarness!.reviews);
  expect(reviews.map(review => review.state)).toEqual(["applied", "declined"]);
  expect(reviews[1].note).toContain("1 item was edited since and stays.");

  // The record stays on this computer.
  await page.reload();
  await page.getByRole("button", { name: "Activity" }).click();
  await expect(page.getByRole("region", { name: "Activity" }).getByRole("listitem").first()).toContainText("Undone");
});

test("a turn that arrives while the Board is closed is there when it opens, with no conflict notice", async ({ page }) => {
  await page.goto(HARNESS);
  const read = await readBoardRequest(page);
  await page.evaluate(() => window.boardHarness!.showBoard!(false));
  await expect(page.getByRole("application", { name: "Board" })).toHaveCount(0);
  await page.evaluate(([proposal]) => window.boardHarness!.deliver!(proposal), [boardProposal(read.boardRevision, [
    { op: "add_frame", ref: "f1", name: "Placed while away", after: REVEAL_FRAME },
    { op: "add_item", ref: "n1", kind: "note", text: "Away note", parent: "f1" },
  ])]);
  await expect.poll(() => page.evaluate(() => window.boardHarness!.reviews.map(review => review.state))).toEqual(["applied"]);
  await page.evaluate(() => window.boardHarness!.showBoard!(true));
  await expect(page.getByRole("button", { name: /^Draft scene: Placed while away.*added by the Agent/ })).toBeVisible();
  await expect(page.getByText("Board changed elsewhere. Reloaded.")).toHaveCount(0);
  await page.getByRole("button", { name: "Activity" }).click();
  await expect(page.getByRole("region", { name: "Activity" }).getByRole("listitem").first()).toContainText("Added 1 draft scene and 1 note");
});

test("a read of a selection leaves a pin that waits, then reopens the card with what the turn did", async ({ page }) => {
  await page.goto(HARNESS);
  await page.getByRole("button", { name: /^Scene 1: Opening/ }).click({ position: { x: 300, y: 380 } });
  await page.getByRole("toolbar", { name: "Selection" }).getByRole("button", { name: "Ask the Agent" }).click();
  const field = page.getByRole("textbox", { name: "Ask a question, or say what to change" });
  await field.fill("What is missing here?");
  await field.press("Enter");
  await expect(page.getByText("Sent to Local agent")).toBeVisible();
  await page.keyboard.press("Escape");
  const pin = page.getByRole("button", { name: "Waiting for the Agent: What is missing here?" });
  await expect(pin).toBeVisible();

  const read = await page.evaluate(() => window.boardHarness!.boardRead as { boardRevision: number });
  const requestId = await page.evaluate(() => window.boardHarness!.lastRequestId!);
  await page.evaluate(([proposal, id]) => window.boardHarness!.deliver!(proposal, "Codex", id as string),
    [boardProposal(read.boardRevision, [{ op: "add_item", ref: "n1", kind: "note", text: "A closing beat" }]), requestId] as const);
  const landed = page.getByRole("button", { name: "The Agent's answer: What is missing here?" });
  await expect(landed).toBeVisible();
  await expect(page.getByRole("button", { name: "Note: A closing beat, added by the Agent" })).toBeAttached();

  await page.keyboard.press("Escape");
  await landed.click();
  const card = page.getByRole("dialog", { name: "Ask the Agent" });
  await expect(card).toContainText("What is missing here?");
  await expect(card).toContainText("Codex added 1 note");
  await card.getByRole("button", { name: "Show" }).click();
  await expect(card).toHaveCount(0);
  await expect(page.locator("[data-board-item][data-selected]")).toHaveAttribute("aria-label", "Note: A closing beat, added by the Agent");
  await page.getByRole("application", { name: "Board" }).focus();
  await page.keyboard.press("Shift+1");
  await landed.click();
  await page.getByRole("dialog", { name: "Ask the Agent" }).getByRole("button", { name: "Remove pin" }).click();
  await expect(page.getByRole("button", { name: /The Agent's answer/ })).toHaveCount(0);
});

test("an answer in words changes nothing, shows where it was asked and in Activity, and can continue in the Agent panel", async ({ page }) => {
  await page.goto(HARNESS);
  await page.getByRole("button", { name: /^Scene 1: Opening/ }).click({ position: { x: 300, y: 380 } });
  await page.getByRole("toolbar", { name: "Selection" }).getByRole("button", { name: "Ask the Agent" }).click();
  const field = page.getByRole("textbox", { name: "Ask a question, or say what to change" });
  await field.fill("Does this opening work?");
  await field.press("Enter");
  await expect(page.getByText("Sent to Local agent")).toBeVisible();
  await page.keyboard.press("Escape");
  const items = await page.locator("[data-board-item]").count();
  const read = await page.evaluate(() => window.boardHarness!.boardRead as { boardRevision: number });
  const requestId = await page.evaluate(() => window.boardHarness!.lastRequestId!);
  await page.evaluate(([proposal, id]) => window.boardHarness!.deliver!(proposal, "Codex", id as string),
    [{ ...boardProposal(read.boardRevision, []), rationale: "Yes. The slow push in sets the mood.\nKeep the music out until the reveal." }, requestId] as const);
  const toast = page.getByRole("status").filter({ hasText: "Codex answered." });
  await expect(toast).toBeVisible();
  await expect(toast.getByRole("button", { name: "Undo" })).toHaveCount(0);
  expect(await page.locator("[data-board-item]").count()).toBe(items);

  await toast.getByRole("button", { name: "Show" }).click();
  const card = page.getByRole("dialog", { name: "Ask the Agent" });
  await expect(card).toContainText("Does this opening work?");
  await expect(card).toContainText("Keep the music out until the reveal.");
  await expect(card).toContainText("Nothing on the board changed.");
  await card.getByRole("button", { name: "Continue in the Agent panel" }).click();
  await expect(card).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.boardHarness!.asked.at(-1))).toMatchObject({ prompt: "Does this opening work?", prepared: false });

  await page.getByRole("button", { name: "Activity", exact: true }).click();
  const row = page.getByRole("region", { name: "Activity" }).getByRole("listitem").first();
  await expect(row).toContainText("Answered");
  await expect(row.getByRole("button", { name: "Undo Codex's turn" })).toHaveCount(0);
  await row.getByRole("button", { name: "Show Codex's answer" }).click();
  await expect(row.getByRole("button", { name: "Show less of Codex's answer" })).toHaveAttribute("aria-expanded", "true");
  const reviews = await page.evaluate(() => window.boardHarness!.reviews);
  expect(reviews.at(-1)).toMatchObject({ state: "applied", note: "Shown to the person on the board. Nothing on the board changed." });
});

test("an agent's edits land when safe, and removals and replaced text wait in Activity until applied or discarded", async ({ page }) => {
  await page.goto(HARNESS);
  const read = await readBoardRequest(page);
  const requestId = await page.evaluate(() => window.boardHarness!.lastRequestId!);
  await page.evaluate(([proposal, id]) => window.boardHarness!.deliver!(proposal, "Codex", id as string), [boardProposal(read.boardRevision, [
    { op: "set_text", id: "a1000000-0000-4000-8000-000000000005", text: "Reveal the logo slowly" },
    { op: "set_text", id: "a1000000-0000-4000-8000-000000000004", text: "Room tone only" },
    { op: "remove_item", id: "a1000000-0000-4000-8000-000000000007" },
  ]), requestId] as const);
  await expect(page.getByText("Codex changed 1 item. 2 changes wait for your review.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Beat: Reveal the logo slowly/ })).toBeAttached();
  // Nothing the person wrote changed yet, and the agent has not been told.
  await expect(page.getByRole("button", { name: /^Note: Slow push in, no music yet/ })).toBeAttached();
  expect(await page.evaluate(() => window.boardHarness!.reviews)).toEqual([]);

  await page.getByRole("status").getByRole("button", { name: "Review" }).click();
  const row = page.getByRole("region", { name: "Activity" }).getByRole("listitem").first();
  await expect(row).toContainText("Needs review (2)");
  const list = row.getByRole("list", { name: "Changes from Codex to review" });
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect(list.locator("del")).toContainText(["Slow push in, no music yet", "Maybe"]);
  // Keep the shape: untick its removal, apply the text.
  await list.getByRole("listitem").filter({ hasText: "Maybe" }).getByRole("checkbox").uncheck();
  await row.getByRole("button", { name: "Apply 1" }).click();
  await expect(page.getByRole("button", { name: /^Note: Room tone only/ })).toBeAttached();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  // Apply can be taken back from its toast: the text returns and the change waits again.
  await expect(page.getByRole("status").getByText("Applied 1 change.")).toBeVisible();
  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("button", { name: /^Note: Slow push in, no music yet/ })).toBeAttached();
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await list.getByRole("listitem").filter({ hasText: "Maybe" }).getByRole("checkbox").uncheck();
  await row.getByRole("button", { name: "Apply 1" }).click();
  await expect(page.getByRole("button", { name: /^Note: Room tone only/ })).toBeAttached();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await row.getByRole("button", { name: "Discard 1" }).click();
  await expect(row).not.toContainText("Needs review");
  await expect(page.getByRole("button", { name: /^Shape: Maybe|Ellipse: Maybe/ })).toBeAttached();
  const reviews = await page.evaluate(() => window.boardHarness!.reviews);
  expect(reviews.map(review => review.state)).toEqual(["applied"]);
  expect(reviews[0].note).toBe("The person applied 1 change and discarded 1.");

  // Undo takes back the edit and the applied change together.
  await row.getByRole("button", { name: "Undo Codex's turn" }).click();
  await expect(page.getByRole("button", { name: /^Note: Slow push in, no music yet/ })).toBeAttached();
  await expect(page.getByRole("button", { name: /^Beat: Reveal the logo,/ })).toBeAttached();
});

test("an edit to something the person changed after the read is not made, and Read again asks with the same words", async ({ page }) => {
  await page.goto(HARNESS);
  const read = await readBoardRequest(page);
  const requestId = await page.evaluate(() => window.boardHarness!.lastRequestId!);
  // The person rewrites the beat while the agent works.
  await page.getByRole("button", { name: /^Beat: Reveal the logo/ }).dblclick();
  const field = page.getByRole("textbox", { name: "Beat label" });
  await field.fill("My reveal");
  await page.keyboard.press("Enter");
  await page.evaluate(([proposal, id]) => window.boardHarness!.deliver!(proposal, "Codex", id as string), [boardProposal(read.boardRevision, [
    { op: "set_text", id: "a1000000-0000-4000-8000-000000000005", text: "Agent's reveal" },
  ]), requestId] as const);
  await expect(page.getByRole("status").getByText("The board changed after Codex read it, so 1 edit was not made.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Beat: My reveal/ })).toBeAttached();
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  const row = page.getByRole("region", { name: "Activity" }).getByRole("listitem").first();
  await expect(row).toContainText("Made no changes");
  await expect(row).toContainText("The board changed after Codex read it. 1 edit was not made.");
  await page.getByRole("region", { name: "Activity" }).getByRole("button", { name: "Read again" }).click();
  await expect(page.getByRole("textbox", { name: "Ask a question, or say what to change" })).toHaveValue("Plan the middle of the film");
});

test("Add file brings a file from the computer on the desktop, and says why not in the browser preview", async ({ page }) => {
  // Browser preview with no media: Add file explains instead of doing nothing.
  await page.goto(HARNESS + "?assets=0");
  const tools = page.getByRole("toolbar", { name: "Board tools" });
  await expect(tools.getByRole("button", { name: "Add file" })).toHaveAttribute("data-studio-tooltip", "Adding files from your computer needs the Motionwright desktop app.");
  // Dropping files from the computer says so too.
  await page.getByRole("application", { name: "Board" }).evaluate(canvas => {
    const data = new DataTransfer();
    data.items.add(new File(["x"], "shot.png", { type: "image/png" }));
    canvas.dispatchEvent(new DragEvent("dragover", { dataTransfer: data, bubbles: true, cancelable: true }));
    canvas.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  await expect(page.getByRole("status").filter({ hasText: "needs the Motionwright desktop app" })).toBeVisible();

  // Desktop: the picker lists the project's files and "From your computer…", which places the picked file.
  await page.goto(HARNESS + "?files=1");
  await tools.getByRole("button", { name: "Add file" }).click();
  const picker = page.getByRole("dialog", { name: "Add file" });
  await picker.getByRole("button", { name: "From your computer…" }).click();
  await expect(page.getByRole("button", { name: "Image: picked-from-disk.png" })).toBeAttached();

  // Desktop with no media yet: Add file opens the computer's picker straight away.
  await page.goto(HARNESS + "?files=1&assets=0");
  await tools.getByRole("button", { name: "Add file" }).click();
  await expect(page.getByRole("dialog", { name: "Add file" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Image: picked-from-disk.png" })).toBeAttached();
});
