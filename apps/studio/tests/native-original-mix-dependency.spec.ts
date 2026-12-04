import { expect, test } from "@playwright/test";
import { defaultOriginalMix } from "../src/deliveryRecipe";
import { fixtureProject } from "../src/fixture";

test("the actual mix editor compares exact saved and draft source windows", async ({ page }) => {
  const project = structuredClone(fixtureProject);
  project.schema_version = 2;
  project.locks = [];
  const profile = project.deliverables[1];
  profile.audio_sample_rate_hz = 48000;
  profile.included_scene_ids = [];
  const original = "aaaabbbb-cccc-4000-8000-000000000091";
  const replacement = "aaaabbbb-cccc-4000-8000-000000000092";
  const base = "aaaabbbb-cccc-4000-8000-000000000093";
  project.assets.push(...[
    { id: original, name: "Retained music", content_sha256: "a".repeat(64) },
    { id: replacement, name: "Proposed music", content_sha256: "b".repeat(64) },
    { id: base, name: "Original foley", content_sha256: "c".repeat(64) },
  ].map(asset => ({ ...asset, media_type: "audio/wav", source_revision: null })));
  project.production_design = {
    plan: null, heroes: [], capsules: [],
    delivery_recipes: {
      [project.deliverables[0].id]: {
        schema: "motionwright.delivery-recipe/1", scene_intents: [],
        original_mix: { ...defaultOriginalMix(), music_asset_id: original },
      },
      [profile.id]: {
        schema: "motionwright.delivery-recipe/1", scene_intents: [],
        original_mix: { ...defaultOriginalMix(), music_asset_id: original, sfx_asset_id: base, music_source_start_sample: 24000 },
      },
    },
  };
  await page.route("**/src/fixture.ts", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()) + "\nfixtureBootstrap.project = " + JSON.stringify(project) + ";\n" });
  });
  await page.goto("/");
  await page.getByLabel("Editor preview timebase", { exact: true }).selectOption(profile.id);
  const music = page.getByRole("button", { name: "Music in " + project.scenes[1].name + ": Retained music", exact: true });
  const editAudio = page.getByRole("button", { name: "Open audio editor", exact: true });
  const clock = page.getByRole("button", { name: "Go to timecode", exact: true });
  await music.press("Enter");
  const musicTime = await clock.innerText();
  await editAudio.press("Enter");
  const mix = page.getByRole("region", { name: "Original three-bus native PCM audition" });
  await expect(mix.getByText("Original music asset", { exact: true })).toBeFocused();
  await expect(mix.getByLabel("Delivery language / profile", { exact: true })).toHaveValue(profile.id);
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + project.revision);
  const review = page.getByRole("region", { name: "Original mix dependency comparison" });
  await expect(review).toHaveCount(0);

  await page.getByLabel("Original music asset", { exact: true }).selectOption(replacement);
  const start = page.getByLabel("Music source start sample", { exact: true });
  await start.fill("48000");
  const row = review.getByRole("row", { name: /^Original music / });
  await expect(review).toContainText("Saved revision " + project.revision);
  await expect(row.getByRole("cell").first()).toContainText(/Retained music.*Source \[24000,/);
  await expect(row.getByRole("cell").last()).toContainText(/Proposed music.*Source \[48000,/);
  await expect(review.getByRole("row", { name: /Original SFX base/ })).toContainText("Original foley");
  const save = page.getByRole("button", { name: "Save original mix recipe", exact: true });
  await start.fill("48000.1");
  await expect(review).toHaveCount(0);
  await expect(save).toBeDisabled();
  await start.fill("48000");
  await expect(review).toBeVisible();
  const reviewTargets = page.getByRole("button", { name: "Review output audio targets", exact: true });
  await reviewTargets.press("Enter");
  await expect(page.getByRole("region", { name: "Delivery audio targets", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Back to original mix", exact: true }).press("Enter");
  await expect(reviewTargets).toBeFocused();
  await expect(start).toHaveValue("48000");
  const backToMusic = page.getByRole("button", { name: "Back to selected item", exact: true });
  await expect(backToMusic).toBeVisible();
  await backToMusic.press("Enter");
  await expect(music).toBeFocused();
  await expect(page.getByRole("button", { name: /^Music in .*: Retained music$/, pressed: true })).toHaveCount(1);
  await expect(clock).toHaveText(musicTime);
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + project.revision);
  await editAudio.press("Enter");
  await expect(start).toHaveValue("48000");
  await save.click();
  await expect(review).toHaveCount(0);
  await expect(page.getByText("Saved music starts at source sample 48000", { exact: false })).toBeVisible();
  await expect(page.getByLabel("Original music asset", { exact: true })).toHaveValue(replacement);
});
