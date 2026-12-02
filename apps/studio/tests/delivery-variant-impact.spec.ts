import { expect, test } from "@playwright/test";

test("Deliver comparison shows exactly the saved profile and never mutates the project",async ({page}, info)=>{
  await page.goto("/");
  await page.getByRole("button",{name:"Deliver",exact:true}).click();
  const before=await page.locator(".revision-chip").first().innerText();
  const overview = page.getByRole("region", { name: "Saved profile overview", exact: true });
  await expect(overview).toContainText("No output verified");
  await expect(overview).toContainText("1920 × 1080");
  await expect(overview).toContainText("30 fps");
  await expect(overview).toContainText("AAC");
  await expect(overview.getByRole("img")).toHaveAttribute("viewBox", "0 0 1920 1080");
  const profiles = page.getByRole("list", { name: "Delivery profile index" });
  await profiles.getByRole("button", { name: /^Vertical 9:16/ }).click();
  await expect(overview).toContainText("1080 × 1920");
  await expect(overview.getByRole("img")).toHaveAttribute("viewBox", "0 0 1080 1920");
  for (const width of [1440, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(overview.getByText("No output verified", { exact: true })).toBeInViewport();
  }
  await overview.screenshot({ path: info.outputPath("saved-profile-overview-768.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await profiles.getByRole("button", { name: /^Master 16:9/ }).click();
  const review=page.getByRole("region",{name:"Delivery variant impact comparison"});
  await expect(review.getByRole("heading",{name:"Variant change impact"})).toBeVisible();
  const saved=review.locator("details.variant-impact-set").first();
  await saved.locator(":scope > summary").click();
  await expect(saved).toContainText("The compared profile fields match.");
  await expect(review).toContainText("Verify frames in Render.");
  const comparisonDetails = saved.locator("details.variant-impact-provenance");
  await expect(comparisonDetails.getByText("Generation", { exact: true })).toBeHidden();
  await comparisonDetails.locator("summary").press("Enter");
  await expect(comparisonDetails.getByText("Generation", { exact: true })).toBeVisible();
  await expect(comparisonDetails).toContainText("not a cache invalidation oracle");
  await page.getByText("Compare framing", { exact: true }).click();
  const framing = page.getByRole("region", { name: "Saved framing comparison", exact: true });
  const landscape = framing.getByRole("img", { name: "Master 16:9 framing", exact: true });
  const portrait = framing.getByRole("img", { name: "Vertical 9:16 framing", exact: true });
  await expect(landscape).toHaveAttribute("viewBox", "0 0 1920 1080");
  await expect(portrait).toHaveAttribute("viewBox", "0 0 1080 1920");
  const profile = framing.getByRole("combobox", { name: "Comparison profile", exact: true });
  await profile.selectOption({ label: "Square 1:1" });
  await expect(framing.getByRole("img", { name: "Square 1:1 framing", exact: true })).toHaveAttribute("viewBox", "0 0 1080 1080");
  await profile.selectOption({ label: "Vertical 9:16" });
  const firstX = await landscape.getByText("AI agents can reason.", { exact: true }).getAttribute("x");
  const secondX = await portrait.getByText("AI agents can reason.", { exact: true }).getAttribute("x");
  expect(firstX).not.toBe(secondX);
  await framing.getByLabel("Scene time", { exact: true }).fill("2.5");
  await expect(framing.getByText("2.50 s", { exact: true })).toBeVisible();
  await framing.screenshot({ path: info.outputPath("saved-framing-comparison.png") });
  await profile.selectOption({ label: "Square 1:1" });
  for (const width of [1440, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const expectedProfile = width === 390 ? "Vertical 9:16" : "Master 16:9";
    if (width === 390) await profiles.getByRole("button", { name: /^Vertical 9:16/ }).click();
    await framing.getByRole("button", { name: "Open in Canvas", exact: true }).press("Enter");
    const canvas = page.locator(".canvas-workspace");
    await expect(canvas.locator(".canvas-toolbar")).toBeFocused();
    await expect(canvas.locator(".canvas-toolbar")).toBeInViewport();
    const motionTime = page.getByLabel("Motion playhead", { exact: true });
    await expect(motionTime).toHaveValue("2.5");
    await expect(page.getByLabel("Editor preview timebase").locator("option:checked")).toContainText(expectedProfile);
    await expect(page.locator(".revision-chip").first()).toHaveText(before);
    await page.keyboard.press("Tab");
    await expect.poll(() => canvas.evaluate(element => element.contains(document.activeElement))).toBe(true);
    const tree = canvas.getByRole("complementary", { name: "Canvas object tree" });
    await expect.poll(() => tree.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect.poll(() => tree.getByRole("button", { name: /^rectangle$/i })
      .evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await motionTime.fill("3");
    await expect(motionTime).toHaveValue("3");
    await canvas.getByRole("button", { name: "Back to comparison", exact: true }).press("Enter");
    const heading = framing.getByRole("heading", { name: "Saved framing comparison", exact: true });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    await expect.poll(() => heading.evaluate(el => {
      const bounds = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2));
    })).toBe(true);
    await expect(profile.locator("option:checked")).toHaveText("Square 1:1");
    await expect(framing.getByLabel("Scene time", { exact: true })).toHaveValue("2.5");
    await expect(framing.getByRole("img", { name: expectedProfile + " framing", exact: true }))
      .toHaveAttribute("viewBox", width === 390 ? "0 0 1080 1920" : "0 0 1920 1080");
    await expect(page.locator(".revision-chip").first()).toHaveText(before);
    if (width === 390) await page.screenshot({ path: info.outputPath("framing-return-390.png") });
  }
});

test("unsaved cut changes reveal affected source stages without committing",async ({page}, info)=>{
  await page.goto("/");
  await page.getByRole("button",{name:"Deliver",exact:true}).click();
  const before=await page.locator(".revision-chip").first().innerText();
  await page.getByRole("button",{name:"Customize cut",exact:true}).click();
  const removed=page.locator(".variant-scene-row").filter({hasText:"One revision graph"});
  await removed.locator('input[type="checkbox"]').first().uncheck();
  const review=page.getByRole("region",{name:"Delivery variant impact comparison"});
  const saved=review.locator("details.variant-impact-set").first();
  const savedSummary=saved.locator(":scope > summary");
  await expect(savedSummary).toContainText(/\d+ changed fields?/);
  const entry=page.getByRole("button",{name:"Review profile changes",exact:true});
  await page.setViewportSize({ width:390, height:844 });
  await expect(entry).toBeVisible();
  await entry.press("Enter");
  await expect(savedSummary).toBeFocused();
  await expect(savedSummary).toBeInViewport();
  await expect(saved).toContainText("Source scene selection");
  await expect(saved).toContainText("Removed scenes");
  await expect(saved.locator(".variant-impact-cut-summary").getByText("One revision graph",{exact:true})).toBeVisible();
  const fullOrder=saved.locator("details.variant-impact-order");
  await fullOrder.locator("summary").press("Enter");
  const orders=fullOrder.getByRole("list");
  await expect(orders.nth(0).getByRole("listitem")).toHaveCount(4);
  await expect(orders.nth(1).getByRole("listitem")).toHaveCount(3);
  await expect(orders.nth(0)).toContainText("One revision graph");
  await expect(orders.nth(1)).not.toContainText("One revision graph");
  await fullOrder.locator("summary").press("Enter");
  await expect(saved).toContainText("Picture and layout");
  await expect(saved).toContainText("Narration and mix");
  await expect(saved).toContainText("Caption files and burn-in");
  await expect(saved).toContainText("AV mastering");
  await expect(saved).toContainText("scene timing");
  for (const width of [768, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(() => saved.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  }
  await saved.screenshot({ path: info.outputPath("variant-change-impact-390.png") });
  await review.getByRole("button",{name:"Back to profile changes",exact:true}).press("Enter");
  await expect(entry).toBeFocused();
  await expect(entry).toBeInViewport();
  await expect(page.locator(".revision-chip").first()).toHaveText(before);
});

test("real user-created derivative compares with its parent without inventing native equivalence",async ({page})=>{
  await page.goto("/");
  await page.setViewportSize({width:390,height:844});
  await page.getByRole("button",{name:"Deliver",exact:true}).click();
  const before=await page.locator(".revision-chip").first().innerText();
  await page.getByRole("button",{name:"Derive selected"}).click();
  const review=page.getByRole("region",{name:"Delivery variant impact comparison"});
  const parent=review.locator("details.variant-impact-set").nth(1);
  const parentSummary=parent.locator(":scope > summary");
  await expect(parentSummary).toContainText("Variant vs parent profile");
  const entry=page.getByRole("button",{name:"Review profile changes",exact:true});
  await expect(entry).toBeVisible();
  await entry.press("Enter");
  await expect(parentSummary).toBeFocused();
  await expect(parentSummary).toBeInViewport();
  await expect(parent).toContainText("Master 16:9");
  await expect(parent).toContainText("Recorded source "+before);
  await expect(parent).toContainText("Current project r"+(Number(before.slice(1))+1));
  await expect(parent).toContainText("Parent lineage");
  await expect(parent).toContainText("Recorded source revision");
  await expect(parent).toContainText("Narration timing lock");
  const comparisonDetails = parent.locator("details.variant-impact-provenance");
  await comparisonDetails.locator("summary").press("Enter");
  await expect(comparisonDetails).toContainText("not a cache invalidation oracle");
  await expect(parent).not.toContainText("REAL RENDER PASSED");
});
