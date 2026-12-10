import { readFile } from "node:fs/promises";
import { expect, test, type Locator } from "@playwright/test";

async function fieldSize(field: Locator) {
  return field.evaluate(element => ({
    height: element.getBoundingClientRect().height,
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    resize: getComputedStyle(element).resize,
  }));
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test("a long Assistant instruction stays intact and scrolls at " + viewport.width + " px", async ({ page, context }) => {
    await page.setViewportSize(viewport);
    const fallback = viewport.width === 1440;
    if (fallback) await page.addInitScript(() => {
      const original = CSS.supports.bind(CSS) as (...args: string[]) => boolean;
      CSS.supports = (first: string, second?: string) => first === "field-sizing: content"
        ? false : second === undefined ? original(first) : original(first, second);
    });
    await page.goto("/");
    if (fallback) await page.addStyleTag({ content: "textarea.assistant-instruction { field-sizing: fixed !important; }" });
    await page.locator(".assistant-toggle").press("Enter");
    const dock = page.locator(".assistant-dock");
    const instruction = dock.getByRole("textbox", { name: "Editing instruction", exact: true });
    const prepare = dock.getByRole("button", { name: "Prepare request", exact: true });
    const revision = await page.locator(".command-bar .revision-chip").innerText();
    const before = await fieldSize(instruction);

    await instruction.fill(" \t ");
    await expect(prepare).toBeDisabled();

    await instruction.fill("First line");
    await instruction.press("End");
    await instruction.press("Shift+Enter");
    await page.keyboard.insertText("Second line\nThird line\nFourth line");
    await expect.poll(async () => (await fieldSize(instruction)).height).toBeGreaterThan(before.height);

    const payload = "  Leading spaces\n\n" + "  Adjust framing around café 🎬  \n".repeat(4100)
      + "\n \t Exact ending  ";
    expect(Buffer.byteLength(payload, "utf8")).toBeGreaterThan(128 * 1024);
    await instruction.fill("");
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.evaluate(text => navigator.clipboard.writeText(text), payload);
    await instruction.focus();
    await instruction.press("Control+v");
    expect((await instruction.inputValue()) === payload).toBe(true);
    const long = await fieldSize(instruction);
    expect(long.height).toBeLessThanOrEqual(141);
    expect(long.scrollHeight).toBeGreaterThan(long.clientHeight);
    expect(long.resize).toBe("none");
    await expect(prepare).toBeEnabled();
    await instruction.press("Enter");
    await expect(instruction).toHaveValue("");
    await expect(instruction).toBeFocused();

    const openDownload = dock.getByRole("button", { name: /^Download request 1 for / });
    const history = dock.getByRole("list", { name: "Prepared requests", exact: true });
    const preview = history.locator("li p");
    const expand = history.getByRole("button", { name: "Read full request", exact: true });
    await expect(preview).toHaveCSS("-webkit-line-clamp", "4");
    await expand.press("Enter");
    await expect(history.getByRole("button", { name: "Show less", exact: true })).toBeFocused();
    await expect(preview).toHaveAttribute("data-expanded", "true");
    await history.getByRole("button", { name: "Show less", exact: true }).press("Enter");
    await expect(expand).toBeFocused();
    await expect(preview).toHaveCSS("-webkit-line-clamp", "4");
    const first = page.waitForEvent("download");
    await openDownload.click();
    const saved = await readFile(await (await first).path());
    const request = JSON.parse(saved.toString("utf8"));
    expect(request.intention === payload).toBe(true);
    expect(request.schema).toBe("motionwright.assistant-request/1");
    expect("r" + request.source.revision).toBe(revision);
    expect(request.scope.length).toBeGreaterThan(0);
    await expect(page.locator(".command-bar .revision-chip")).toHaveText(revision);

    const second = page.waitForEvent("download");
    await openDownload.click();
    const repeated = await readFile(await (await second).path());
    expect(repeated.equals(saved)).toBe(true);
    if (fallback) {
      await dock.getByRole("button", { name: "More Agent actions", exact: true }).click();
      await dock.getByRole("button", { name: "Import or export changes", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Change files", exact: true });
      await dialog.locator("input[type=file]").setInputFiles({
        name: "oversized-proposal.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify({ rationale: payload })),
      });
      await expect(dialog.getByRole("alert")).toContainText("The proposal exceeds 128 KiB.");
      await expect(page.locator(".command-bar .revision-chip")).toHaveText(revision);
    }
  });
}
