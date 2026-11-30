import {expect,test} from "@playwright/test";

test("Deliver caption reading preflight is source-bound and opens the actual Audio editor",async({page})=>{
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/");
  await page.getByRole("button",{name:"Deliver",exact:true}).click();
  const revision=await page.locator(".revision-chip").first().innerText();
  const report=page.getByRole("region",{name:"Caption reading preflight"});
  await expect(report.locator("summary")).toContainText("Caption reading review");
  const checks=page.getByRole("group",{name:"Output profile checks"});
  await expect(checks).toBeInViewport({ ratio: 1 });
  await checks.getByRole("button",{name:/^Audio targets/}).press("Enter");
  await expect(page.getByRole("region",{name:"Delivery audio targets",exact:true})).toBeFocused();
  await checks.getByRole("button",{name:/^Caption check/}).press("Enter");
  await expect(report).toBeFocused();
  await expect(report).toContainText("No transcript segments exist for caption export");
  await expect(report).toContainText("structural");
  await expect(report).toContainText("Native placement and readability require separate review.");
  expect(await page.locator(".revision-chip").first().innerText()).toBe(revision);
  const transcript = report.getByRole("button", { name: "Review transcript in Audio" });
  await transcript.press("Enter");
  await expect(page.getByRole("button",{name:"Audio",exact:true})).toHaveAttribute("aria-current","page");
  await expect(page.getByRole("heading", { name: "Voice and transcript", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Back to caption check", exact: true }).press("Enter");
  await expect(transcript).toBeFocused();
  await expect(transcript).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
});

test("draft caption and burn-in changes update the advisory without committing",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:"Deliver",exact:true}).click();
  const revision=await page.locator(".revision-chip").first().innerText();
  const report=page.getByRole("region",{name:"Caption reading preflight"});
  await report.locator("summary").click();
  await expect(report.locator("summary")).toContainText("Needs correction");
  const exportPanel=page.getByRole("region",{name:"Caption sidecar export"});
  await exportPanel.getByLabel("Sidecar").uncheck();
  await expect(report.locator("summary")).toContainText("Disabled");
  await expect(page.getByRole("button",{name:"Caption check Disabled",exact:true})).toBeVisible();
  await expect(report).toContainText("captions disabled");
  await exportPanel.getByLabel("Sidecar").check();
  await exportPanel.getByLabel("Burn-in").check();
  await expect(report).toContainText("Native burn-in needed");
  await expect(report.locator("summary")).toContainText("Needs correction");
  await expect(report).toContainText("Unsaved profile draft");
  await expect(page.locator(".revision-chip").first()).toHaveText(revision);
});
