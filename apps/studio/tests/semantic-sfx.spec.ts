import { expect,test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { fixtureProject } from "../src/fixture";
import { SFX_CUE_SCHEMA, type SemanticSfxCue } from "../src/semanticSfx";

test("unselected SFX source keeps submission blocked while raw timing input is preserved",async({page},testInfo)=>{
  await page.goto("/");
  await page.getByRole("button",{name:"Audio",exact:true}).click();
  const editor=page.getByRole("region",{name:"Sound events",exact:true});
  await expect(editor).toBeVisible();
  await editor.getByRole("button",{name:"New sound event",exact:true}).click();
  const add=editor.getByRole("button",{name:"Add sound event",exact:true});
  const sourceError=editor.getByRole("status").filter({
    hasText:"The imported WAV and its original digest must still match this draft.",
  });
  const revision=page.locator(".command-bar .revision-chip");
  await expect(revision).toHaveText(/^r\d+$/);
  const originalRevision=await revision.innerText();
  // The fixture first scene is timing-locked; isolate this source-selection control.
  await editor.getByLabel("SFX source scene",{exact:true}).selectOption("018f0000-0000-7000-8000-000000000012");
  await expect(editor.getByLabel("SFX Source asset ID",{exact:true})).toHaveValue("");
  await expect(editor.getByLabel("SFX Source SHA-256",{exact:true})).toHaveValue("");
  await expect(sourceError).toBeVisible();
  await expect(add).toBeDisabled();
  await editor.getByLabel("SFX Original source attestation",{exact:true})
    .fill("Fixture-only source declaration; no WAV is selected.");
  await editor.getByLabel("SFX semantic event",{exact:true}).selectOption("confirmation");
  await editor.getByLabel("SFX Source frames",{exact:true}).fill("0");
  await expect(editor.getByLabel("SFX Source frames",{exact:true})).toHaveValue("0");
  await expect(sourceError).toBeVisible();
  await expect(add).toBeDisabled();
  await editor.getByLabel("SFX Source frames",{exact:true}).fill("30");
  await editor.getByLabel("SFX Release frames",{exact:true}).fill("30");
  await page.getByRole("button",{name:"Brief",exact:true}).click();
  await page.getByRole("button",{name:"Audio",exact:true}).click();
  await expect(editor.getByLabel("SFX Source frames",{exact:true})).toHaveValue("30");
  await expect(editor.getByLabel("SFX Release frames",{exact:true})).toHaveValue("30");
  await expect(editor.getByLabel("SFX Source asset ID",{exact:true})).toHaveValue("");
  await expect(editor.getByLabel("SFX Source SHA-256",{exact:true})).toHaveValue("");
  await expect(sourceError).toBeVisible();
  await expect(add).toBeDisabled();
  await expect(revision).toHaveText(originalRevision);
  await expect(editor.getByText("0 saved sound events",{exact:true})).toBeVisible();
  await page.screenshot({path:testInfo.outputPath("semantic-sfx-unselected-source-raw.png"),fullPage:true});
});

test("opens the exact saved sound event from its Timeline lane and preserves other drafts", async ({ page }) => {
  const source = fixtureProject.assets.find(asset => asset.media_type === "audio/wav")!;
  const scene = fixtureProject.scenes[1];
  const cues: SemanticSfxCue[] = (["impact", "confirmation"] as const).map((event, index) => ({
    schema: SFX_CUE_SCHEMA, id: randomUUID(), scene_id: scene.id, event,
    anchor: { kind: "scene_start" }, offset_frames: index * 29,
    source_asset_id: source.id, source_sha256: source.content_sha256!,
    source_frames: 30, gain_milli_db: -12000 - index * 1000, attack_frames: 3, release_frames: 6,
    original_source_attestation: "Original synthetic source reference for this browser test.",
  }));
  await page.route("**/src/fixture.ts*", async route => {
    const response = await route.fetch(), body = await response.text();
    await route.fulfill({ response, body: body + "\nfixtureProject.audio.sfx_cues = " + JSON.stringify(cues)
      + ";\nfixtureProject.deliverables[0].frame_rate = { num: '25', den: '1' };\n"
      + "fixtureBootstrap.project = structuredClone(fixtureProject);\n" });
  });
  await page.goto("/");
  const revision = page.locator(".command-bar .revision-chip");
  const sourceRevision = await revision.innerText();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const editor = page.getByRole("region", { name: "Sound events", exact: true });
  const field = editor.getByLabel("SFX Gain milli dB", { exact: true });
  const entry = (cue: SemanticSfxCue) => editor.locator(".sfx-target-button").filter({ hasText: cue.id });
  await button("Audio").click();
  await entry(cues[0]).click();
  await field.fill("-7000");
  for (const index of [1, 0]) {
    const cue = cues[index];
    await button("Timeline").click();
    const lane = page.locator(".timeline-sfx-track").getByRole("button").and(page.locator('[data-source-id="' + cue.id + '"]'));
    await lane.press("Enter");
    await button("Edit sound event").click();
    await expect(entry(cue)).toHaveAttribute("aria-pressed", "true");
    await expect(entry(cue)).toBeFocused();
    await expect(field).toHaveValue(index === 0 ? "-7000" : String(cue.gain_milli_db));
  }
  await expect(revision).toHaveText(sourceRevision);

  await editor.getByRole("button", { name: "Seek to sound event " + cues[1].id, exact: true }).click();
  await button("Marker").click();
  await expect(revision).toHaveText("r" + (fixtureProject.revision + 1));
  const project = await page.evaluate(async () => {
    const modulePath = "/src/api.ts";
    return (await (await import(modulePath)).bootstrap()).project as import("../src/types").Project;
  });
  expect(project.markers.at(-1)?.at).toEqual({ num: "239", den: "30" });
  expect(project.audio.sfx_cues).toEqual(cues);
});
