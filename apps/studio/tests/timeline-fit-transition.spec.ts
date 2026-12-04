import { expect, test } from "@playwright/test";

for (const [width, reducedMotion] of [[320, "no-preference"], [390, "reduce"], [1440, "no-preference"]] as const) {
  test("timeline fits the project and scene while keeping the edit at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 400 ? 720 : 900 });
    await page.emulateMedia({ reducedMotion });
    await page.goto("/");
    const options = page.getByRole("button", { name: "View options", exact: true });
    if (width < 800) await options.click();
    await page.getByLabel("Timeline zoom", { exact: true }).selectOption("4");
    await page.getByRole("button", { name: "Pan timeline later", exact: true }).click();

    const projectFit = page.getByRole("button", { name: "Fit project", exact: true });
    const sceneFit = page.getByRole("button", { name: "Fit scene", exact: true });
    for (const [kind, button] of [["project", projectFit], ["scene", sceneFit]] as const) {
      if (!(await button.isVisible())) await options.click();
      const layout = await button.evaluate(async control => {
        const area = document.querySelector<HTMLElement>(".track-area")!;
        const timeline = area.closest("section")!;
        const read = () => ({
          start: Number(area.dataset.viewStart),
          end: Number(area.dataset.viewEnd),
          clock: timeline.querySelector(".timeline-seek-trigger")!.textContent,
          revision: document.querySelector(".command-bar .revision-chip")!.textContent,
        });
        const before = read();
        const samples: ReturnType<typeof read>[] = [];
        control.focus({ preventScroll: true });
        control.click();
        const finish = performance.now() + 350;
        do {
          await new Promise(resolve => requestAnimationFrame(resolve));
          samples.push(read());
        } while (performance.now() < finish);
        return { before, samples, final: read(), focused: document.activeElement === control };
      });
      const { before, samples, final, focused } = layout;
      const beforeSpan = before.end - before.start;
      const finalSpan = final.end - final.start;
      if (kind === "project") {
        expect(before.start).toBeGreaterThan(0);
        expect(final.start).toBe(0);
        expect(finalSpan).toBeGreaterThan(beforeSpan);
      } else {
        expect(finalSpan).toBeLessThan(beforeSpan);
      }
      expect(focused).toBe(true);
      expect(samples.every(sample => sample.clock === before.clock && sample.revision === before.revision)).toBe(true);
      if (reducedMotion === "reduce") {
        expect(samples[0]).toEqual(final);
      } else {
        expect(samples.some(sample => {
          const span = sample.end - sample.start;
          return span > Math.min(beforeSpan, finalSpan) && span < Math.max(beforeSpan, finalSpan)
            && (kind === "scene" || (sample.start > 0 && sample.start < before.start));
        })).toBe(true);
      }
    }
    const heading = page.getByRole("heading", { name: "Timeline", exact: true });
    await expect(heading).toHaveCount(1);
    await expect(heading.getByText("Timeline", { exact: true })).toHaveClass(/sr-only/);
  });
}
