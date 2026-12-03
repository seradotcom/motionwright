import { test, expect, type Page } from "./support/selectedSyntheticProject";
import { applyChange as applySyntheticFixtureChange } from "../src/api";
import { defaultOriginalMix } from "../src/deliveryRecipe";
import { fixtureBootstrap } from "../src/fixture";

type VoiceBinding = "absent" | "different" | "different-reviewed" | "matching";
const activeVoiceId = "00000000-0000-4000-8000-000000000153";
const otherVoiceId = "00000000-0000-4000-8000-000000000154";
const musicId = "00000000-0000-4000-8000-000000000151";
const sfxId = "00000000-0000-4000-8000-000000000152";
const missingBinding = "Explicitly bind this delivery profile to a measured voice take before auditioning.";
const otherAssetId = "00000000-0000-4000-8000-000000000156";
const differentBinding = "Music ducking requires every transcript interval for the delivery voice";
const permissionLabel = /I confirm I have permission to use these exact original sources/;

// Reuses the selected-project and browser authoring fixtures. Bootstrap and
// runtime status are simulated; read-only waveform requests remain unavailable.
// The long binding case can read one synthetic PCM response through the same
// invoke name. No native process, SQLite, grant or receipt is supplied.
async function openBindingFixture(page: Page, binding: VoiceBinding, durationSeconds = "1") {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const project = boot.project;
  const voiceAsset = project.assets.find(asset => asset.media_type === "audio/wav");
  if (!voiceAsset?.content_sha256) throw new Error("The synthetic voice fixture needs a hashed WAV asset.");
  project.assets.push(
    { id: otherAssetId, media_type: "audio/wav", content_sha256: "d".repeat(64),
      name: "Other original voice", source_revision: "synthetic-ui-fixture" },
    { id: musicId, media_type: "audio/wav", content_sha256: "b".repeat(64),
      name: "Synthetic source music", source_revision: "synthetic-ui-fixture" },
    { id: sfxId, media_type: "audio/wav", content_sha256: "c".repeat(64),
      name: "Synthetic source effects", source_revision: "synthetic-ui-fixture" },
  );
  project.audio.voice_tracks = [activeVoiceId, otherVoiceId].map((id, index) => ({
    id, asset_id: index === 0 ? voiceAsset.id : otherAssetId, label: index === 0 ? "Active measured take" : "Other measured take",
    sample_rate_hz: 48_000, channels: 2, measured_duration: { num: durationSeconds, den: "1" },
    source_sha256: index === 0 ? voiceAsset.content_sha256! : "d".repeat(64), loudness_lufs: -22, true_peak_dbfs: -8,
  }));
  project.audio.active_voice_track_id = activeVoiceId;
  project.audio.transcript = [{
    id: "00000000-0000-4000-8000-000000000155", voice_track_id: activeVoiceId,
    start: { num: "0", den: "1" }, end: { num: "1", den: "1" },
    text: "Synthetic manually aligned source words", speaker: null, alignment: { kind: "manual" },
  }];
  if (binding === "different-reviewed") project.audio.transcript.push({
    ...project.audio.transcript[0], id: "00000000-0000-4000-8000-000000000157",
    voice_track_id: otherVoiceId, text: "Other independently reviewed interval",
  });
  project.audio.sfx_cues = [];
  const profileId = project.deliverables[0].id;
  project.deliverables[0].voice_track_id =
    binding === "absent" ? null : binding.startsWith("different") ? otherVoiceId : activeVoiceId;
  boot.project = await applySyntheticFixtureChange(project, {
    type: "set_delivery_recipe", deliverable_profile_id: profileId,
    recipe: { schema: "motionwright.delivery-recipe/1", scene_intents: [],
      original_mix: { ...defaultOriginalMix(), music_asset_id: musicId, sfx_asset_id: sfxId } },
  });

  await page.addInitScript(({ boot, durationSeconds, profileId, musicId, sfxId }) => {
    const runtime = window as unknown as {
      __TAURI_INTERNALS__: {
        invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
      };
      __MIX_VOICE_BINDING_CALLS__: { reads: string[]; auditions: string[]; other: string[] };
    };
    const calls = { reads: [] as string[], auditions: [] as string[], other: [] as string[] };
    runtime.__MIX_VOICE_BINDING_CALLS__ = calls;
    runtime.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      if (["bootstrap", "project_projection_head", "open_project", "production_runtime_status", "waveform_page"].includes(command)) {
        calls.reads.push(command);
      } else if (command === "native_original_mix_audition") {
        calls.auditions.push(command);
      } else {
        calls.other.push(command);
      }
      if (command === "bootstrap" || command === "project_projection_head" || command === "open_project") {
        return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(boot));
      }
      if (command === "production_runtime_status") return {
        status: "ready", reason: null, expected_version: "1.0.0", observed_version: "1.0.0",
        version_compatible: true, executable_sha256: "a".repeat(64),
        connection_identity: "b".repeat(64), pinned_revision: boot.native_sdk.pinned_revision,
      };
      if (command === "native_original_mix_audition" && durationSeconds === "36") {
        const request = args?.request as {
          project_id: string; generation: string; revision: number; deliverable_profile_id: string;
          music_asset_id: string; sfx_asset_id: string; owner_attests_preview_rights: boolean;
          output_window?: { start_frame: number; frame_count: number };
        } | undefined;
        if (request?.project_id !== boot.project.id || request.generation !== boot.project.generation
            || request.revision !== boot.project.revision || request.deliverable_profile_id !== profileId
            || request.music_asset_id !== musicId || request.sfx_asset_id !== sfxId
            || request.owner_attests_preview_rights !== true || request.output_window?.start_frame !== 1_440_000
            || request.output_window.frame_count !== 288_000) throw new Error("Unexpected saved mix scope.");
        const pcmBytes = request.output_window.frame_count * 4;
        const wav = new Uint8Array(44 + pcmBytes), header = new DataView(wav.buffer);
        for (const [at, tag] of [[0, "RIFF"], [8, "WAVEfmt "], [36, "data"]] as const)
          wav.set(Array.from(tag, char => char.charCodeAt(0)), at);
        for (const [at, value] of [[4, 36 + pcmBytes], [16, 16], [24, 48_000], [28, 192_000], [40, pcmBytes]])
          header.setUint32(at, value, true);
        for (const [at, value] of [[20, 1], [22, 2], [32, 4], [34, 16]])
          header.setUint16(at, value, true);
        return wav;
      }
      if (command === "waveform_page") {
        throw new Error("Waveform reads are unavailable in this synthetic voice-binding fixture.");
      }
      throw new Error("No write or native operation is authorized by this synthetic fixture: " + command);
    } };
  }, { boot, durationSeconds, profileId, musicId, sfxId });

  await page.goto("/");
  await page.getByRole("button", { name: "Audio", exact: true }).click();
  const desk = page.locator('section[aria-label="Original three-bus native PCM audition"]');
  await expect(desk).toBeVisible();
  await desk.getByRole("button", { name: /original source mix/ }).click();
  await expect(desk.getByLabel("Delivery language / profile")).toHaveValue(profileId);
  await expect(desk.getByLabel("Original music asset")).toHaveValue(musicId);
  await expect(desk.getByLabel("Original SFX asset")).toHaveValue(sfxId);
  await expect(desk.getByRole("region", { name: "Original mix draft review", exact: true })
    .getByRole("status").first()).toContainText("Showing saved recipe values at revision r" + boot.project.revision);
  return { desk, revision: boot.project.revision };
}

async function expectNoNativeOrWrite(page: Page, revision: number) {
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + revision);
  await expect(page.locator('section[aria-label="Original three-bus native PCM audition"] audio')).toHaveCount(0);
  const calls = await page.evaluate(() => (window as unknown as {
    __MIX_VOICE_BINDING_CALLS__: { reads: string[]; auditions: string[]; other: string[] };
  }).__MIX_VOICE_BINDING_CALLS__);
  await test.info().attach("synthetic-ipc-calls", {
    body: JSON.stringify(calls), contentType: "application/json",
  });
  expect(calls.reads).toContain("bootstrap");
  expect(calls.reads).toContain("project_projection_head");
  expect(calls.reads).toContain("open_project");
  expect(calls.auditions).toEqual([]);
  expect(calls.other).toEqual([]);
}

test("an unbound saved profile blocks audition before permission or a native request", async ({ page }) => {
  const { desk, revision } = await openBindingFixture(page, "absent");
  await expect(desk.getByRole("region", { name: "Original mix audition requirements" }))
    .toContainText(missingBinding);
  await expect(desk).toContainText("It does not change the active Audio take.");
  await expect(desk).not.toContainText("An unbound profile uses that active voice.");
  await expect(desk.getByLabel(permissionLabel)).toBeDisabled();
  await expect(desk.getByLabel(permissionLabel)).not.toBeChecked();
  await expect(desk.getByRole("button", { name: "Create local original PCM audition" })).toBeDisabled();
  await expectNoNativeOrWrite(page, revision);
});

test("a different saved voice without reviewed timing remains blocked without a native request", async ({ page }) => {
  const { desk, revision } = await openBindingFixture(page, "different");
  const requirements = desk.getByRole("region", { name: "Original mix audition requirements" });
  await expect(requirements).toContainText(differentBinding);
  await expect(requirements).not.toContainText(missingBinding);
  await expect(desk.getByLabel(permissionLabel)).toBeDisabled();
  await expect(desk.getByLabel(permissionLabel)).not.toBeChecked();
  await expect(desk.getByRole("button", { name: "Create local original PCM audition" })).toBeDisabled();
  await expectNoNativeOrWrite(page, revision);
});

test("a matching saved voice binding enables local confirmation without dispatch", async ({ page }) => {
  const { desk, revision } = await openBindingFixture(page, "matching", "36");
  await expect(desk.getByRole("region", { name: "Original mix audition requirements" })).toHaveCount(0);
  const permission = desk.getByLabel(permissionLabel);
  const audition = desk.getByRole("button", { name: "Create local original PCM audition" });
  await expect(permission).toBeEnabled();
  await expect(permission).not.toBeChecked();
  await expect(audition).toBeDisabled();
  await permission.check();
  await expect(permission).toBeChecked();
  await expect(audition).toBeEnabled();
  const range = desk.getByRole("group", { name: "Original mix sample window" });
  const next = range.getByRole("button", { name: "Next mix window" });
  await expect(range).toContainText("0–719999");
  await next.click();
  await expect(range).toContainText("720000–1439999");
  await expect(audition).toBeEnabled();
  await expectNoNativeOrWrite(page, revision);
  await permission.uncheck();
  await expect(audition).toBeDisabled();
  await expectNoNativeOrWrite(page, revision);

  await next.click();
  await expect(range).toContainText("1440000–1727999");
  await expect(next).toBeDisabled();
  await permission.check();
  await audition.click();
  await desk.getByRole("button", { name: "Review saved mix on project timeline" }).click();
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  const player = page.getByLabel("Timeline audio playback", { exact: true });
  await expect.poll(() => player.evaluate(element => (element as HTMLAudioElement).duration)).toBe(6);
  await page.getByRole("button", { name: "Seek reviewed audio start", exact: true }).click();
  await expect(page.locator(".timeline-header .timecode")).toHaveText("00:30:00");
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r" + revision);
  const calls = await page.evaluate(() => (window as unknown as {
    __MIX_VOICE_BINDING_CALLS__: { auditions: string[]; other: string[] };
  }).__MIX_VOICE_BINDING_CALLS__);
  expect(calls.auditions).toEqual(["native_original_mix_audition"]);
  expect(calls.other).toEqual([]);
});

test("an explicitly bound reviewed alternate voice is eligible without changing the active take", async ({ page }) => {
  const { desk, revision } = await openBindingFixture(page, "different-reviewed");
  await expect(desk.getByRole("region", { name: "Original mix audition requirements" })).toHaveCount(0);
  await expect(desk).toContainText("explicitly bound measured voice (Other measured take)");
  await desk.getByLabel(permissionLabel).check();
  await expect(desk.getByRole("button", { name: "Create local original PCM audition" })).toBeEnabled();
  await expectNoNativeOrWrite(page, revision);
});
