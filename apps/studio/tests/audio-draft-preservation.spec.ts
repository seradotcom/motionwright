import { randomUUID } from "node:crypto";
import { setStudioAppearance } from "./support/studioAppearance";
import { openDeliveryProfilePicker } from "./support/deliveryProfileActions";
import { readFile, writeFile } from "node:fs/promises";
import { expect, test as base, type Page } from "@playwright/test";
import { seconds, type Change, type Project } from "../src/types";
import type { NarrationSourceSnapshot, NarrationReplacementResponse } from "../src/narrationReviewTypes";
import { ScopedChangeService, type StoreFinalization } from "./support/scopedChangeService";

// Synthetic authored scenarios over actual StudioService, grants, SQLite and CAS.
// The JSONL invoke bridge does not certify Tauri, Film, mastering or human quality.
const test = base.extend<{ audio: { service: ScopedChangeService; peers: ScopedChangeService[]; initial: Project; segmentId: string; cueId: string } }>({
  audio: async ({ page }, use, testInfo) => {
    const service = await ScopedChangeService.create({ databasePath: testInfo.outputPath("service", "studio.sqlite3"), desktopInvokeFixture: true });
    const peers: ScopedChangeService[] = [];
    let initial: Project | undefined;
    try {
      initial = (await service.fixtureBootstrap()).project;
      const source = testInfo.outputPath("synthetic-authored-pcm.wav"); await writeFile(source, pcmWav());
      initial = await service.importVoice(initial, source, "Synthetic audio preservation fixture");
      const track = initial.audio.voice_tracks.at(-1)!;
      if (initial.audio.active_voice_track_id !== track.id) initial = await service.apply(initial, { type: "set_active_voice_track", track_id: track.id });
      const segmentId = randomUUID(), cueId = randomUUID();
      initial = await service.apply(initial, { type: "upsert_transcript_segment", segment: {
        id: segmentId, voice_track_id: track.id, start: { num: "1", den: "3" }, end: { num: "5", den: "3" },
        text: "The author's original sentence.", speaker: "Original speaker", alignment: { kind: "manual" },
      } });
      initial = await service.apply(initial, { type: "upsert_audio_cue", cue: {
        id: cueId, label: "Original cue", at: { num: "1", den: "3" }, source_segment_id: segmentId, evidence: "manual",
      } });
      await service.attachFixturePage(page); await page.goto("/"); await button(page, "Audio").click();
      await expect(page.getByRole("region", { name: "Audio workspace", exact: true })).toBeVisible();
      await use({ service, peers, initial, segmentId, cueId });
    } finally {
      let final: Project | undefined;
      let observationFailure: unknown;
      let finalization: StoreFinalization | undefined;
      try { if (initial) final = await service.project(initial.id); }
      catch (error) { observationFailure = error; }
      try {
        finalization = await service.finalizeClosedStore(testInfo.outputPath("closed-store-1"), final, peers, [
          () => page.close(),
          async () => { if (observationFailure) throw observationFailure; },
        ]);
      } finally {
        const path = testInfo.outputPath("audio-real-service-evidence.json");
        await writeFile(path, JSON.stringify({ scope: "browser_interaction_real_service_sqlite_cas", excludes: ["installed_tauri", "native_audio_render", "human_acceptance"],
          status: testInfo.status, initial, final, canonicalOracle: finalization?.oracle,
          finalizationPath: testInfo.outputPath("closed-store-1-outcomes.json"),
          services: [service, ...peers].map(item => ({ binary: item.binaryPath, transcript: item.transcript,
            exits: item.processExits, lifecycleTaints: item.lifecycleTaints, stderr: item.stderr })),
        }, null, 2));
        await testInfo.attach("audio-real-service-evidence", { path, contentType: "application/json" });
        await testInfo.attach("complete-store-finalization", { path: testInfo.outputPath("closed-store-1-outcomes.json"), contentType: "application/json" });
      }
    }
  },
});
test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN, "Build the real studio_review_session executable; no simulated service fallback.");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true });
const mixSection = (page: Page) => page.getByRole("region", { name: "Global mix intent", exact: true });
const transcriptRow = (page: Page, id: string) => page.locator(".audio-transcript-row").filter({ has: field(page, "Transcript " + id) });
const cueRow = (page: Page, id: string) => page.locator(".audio-cue-row").filter({ has: field(page, "Cue label " + id) });
async function revision(page: Page, expected: number) { await expect(page.locator(".revision-chip").first()).toHaveText("r" + expected); }
async function openAudioAfterReload(page: Page) { await page.reload(); await button(page, "Audio").click(); }
function pcmWav() {
  const rate = 48000, frames = rate * 2, buffer = Buffer.alloc(44 + frames * 2);
  buffer.write("RIFF"); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write("WAVEfmt ", 8); buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22); buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate * 2, 28);
  buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34); buffer.write("data", 36); buffer.writeUInt32LE(frames * 2, 40);
  for (let index = 0; index < frames; index++) buffer.writeInt16LE(index % 2 ? 8192 : -8192, 44 + index * 2);
  return buffer;
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { resolve, promise }; }
function holdApply(service: ScopedChangeService, type: Change["type"], phase: "before" | "after") {
  const original = service.invoke.bind(service), entered = deferred<void>(), release = deferred<void>(), observed = deferred<Project | Error>();
  let armed = true;
  service.invoke = async <T = unknown>(command: string, args: Record<string, unknown> = {}): Promise<T> => {
    if (!armed || command !== "apply_change" || (args.request as { change?: Change })?.change?.type !== type) return original<T>(command, args);
    armed = false; entered.resolve(); if (phase === "before") await release.promise;
    try { const result = await original<T>(command, args); observed.resolve(result as Project); if (phase === "after") await release.promise; return result; }
    catch (reason) { observed.resolve(reason instanceof Error ? reason : new Error(String(reason))); if (phase === "after") await release.promise; throw reason; }
  };
  return { entered: entered.promise, observed: observed.promise, release: () => release.resolve(), restore: () => { release.resolve(); service.invoke = original; } };
}
function mutationCount(service: ScopedChangeService) { return service.transcript.filter(entry => entry.direction === "request" && "command" in entry.payload && entry.payload.command === "apply_change").length; }

test("a narration comparison survives a workspace switch and opens the current transcript at its saved interval", async ({ page, audio }, info) => {
  const { service, initial, segmentId, cueId } = audio;
  const original = service.invoke.bind(service);
  const track = initial.audio.voice_tracks.find(item => item.id === initial.audio.active_voice_track_id)!;
  const segment = initial.audio.transcript.find(item => item.id === segmentId)!;
  // Only these native read responses are controlled. The revision and its edit use
  // the actual StudioService, and the normal Desktop response validator runs.
  const baseline: NarrationSourceSnapshot = {
    schema: "motionwright.narration-source-snapshot/1",
    project_id: initial.id, generation: initial.generation, revision: initial.revision,
    voice_track: track, transcript: [segment], cues: initial.audio.cues.filter(item => item.id === cueId),
    exact_content_sha256: "b".repeat(64), source_classification: "EXISTING_PROJECT_AUDIO_NOT_IMPORTED_ASR_TRUTH",
    timing_review: "SOURCE_MANUAL_OR_MEASURED_HIGH_CONFIDENCE_ONLY",
    human_owner_lock_authenticated: false, audio_media_bytes_decoded: false, publication_approved: false,
  };
  let reads = 0;
  service.invoke = async <T = unknown>(command: string, args: Record<string, unknown> = {}): Promise<T> => {
    const request = args.request as { project_id: string; generation: string; revision: number; original?: NarrationSourceSnapshot };
    if (command === "native_narration_take_snapshot") {
      expect(request).toEqual({ project_id: initial.id, generation: initial.generation, revision: initial.revision });
      return {
        schema: "motionwright.narration-source-preview/1", source: baseline, project_revision: initial.revision,
        recordable_content_sha256: null, recordable_source_verified: false, recorded_take: null,
        read_only: true, lock_authenticated: false, media_decoded: false, creative_approval: "REQUIRES_HUMAN_REVIEW",
      } as T;
    }
    if (command === "native_narration_replacement_impact") {
      reads++;
      const saved = await service.project(initial.id);
      expect(request.original).toEqual(baseline);
      expect(request.revision).toBe(saved.revision);
      expect(saved.audio.transcript.find(item => item.id === segmentId)?.text).toBe("Revised narration wording.");
      const candidate = "c".repeat(64);
      const scenes = saved.scenes.map(item => item.id);
      const response: NarrationReplacementResponse = {
        schema: "motionwright.narration-impact-preview/1", applied: false, source_locked: false,
        owner_approval: "REQUIRED", media_or_captions_rendered: false,
        impact: {
          schema: "motionwright.narration-impact-preview/1", previous_project_revision: baseline.revision,
          next_project_revision: saved.revision, previous_source_sha256: baseline.exact_content_sha256,
          candidate_source_sha256: candidate, changed_segment_ids: [segmentId], changed_cue_ids: [cueId],
          affected_spans: [
            { source_segment_id: segmentId, start: segment.start, end: segment.end },
            { source_segment_id: segmentId, start: saved.audio.transcript.find(item => item.id === segmentId)!.start, end: segment.end },
          ],
          voice_media_replaced: false, caption_timing_invalidation: "CAPTIONS_MUST_REGENERATE_AND_HUMAN_REVIEW",
          cuts_broll_invalidation: "CUTS_AND_BROLL_REQUIRE_REEVALUATION",
          sound_mix_invalidation: "MIX_MUST_REVIEW_CUE_AND_TIMING_CONSEQUENCES",
          scene_dependency_validation: "NOT_RUN", origin_locked_source_unchanged: true,
          candidate_committed: false, human_owner_approved: false,
        },
        timeline_review: {
          schema: "motionwright.narration-timeline-dependency-preview/1", project_id: saved.id,
          generation: saved.generation, source_revision: baseline.revision, current_revision: saved.revision,
          exact_source_sha256: candidate, locally_overlapping_scene_ids: scenes.slice(0, 1),
          scene_ids_requiring_cut_review: scenes, scene_ids_requiring_broll_review: scenes,
          deliverable_ids_requiring_caption_review: saved.deliverables.filter(item => item.captions || item.burn_in_captions).map(item => item.id),
          source_scene_count: scenes.length, dependency_scope: "CONSERVATIVE_WHOLE_PROJECT_CUT_BROLL_REVIEW",
          impact_reason: "Review the saved cut.", original_content_preserved: true, project_mutated: false,
          media_rendered: false, audio_regenerated: false, human_approved: false,
        },
      };
      return response as T;
    }
    return original<T>(command, args);
  };

  await page.setViewportSize({ width: 390, height: 844 });
  const review = page.locator(".audio-narration-source-review");
  await review.locator(":scope > summary").press("Enter");
  await review.getByRole("button", { name: /Review measured source/ }).press("Enter");
  const origin = review.getByRole("region", { name: "Original narration source snapshot", exact: true });
  await expect(origin).toContainText(track.label);
  await field(page, "Transcript " + segmentId).fill("Revised narration wording.");
  await field(page, "Start " + segmentId).fill("0.5");
  await transcriptRow(page, segmentId).getByRole("button", { name: "Save transcript segment as explicit manual alignment" }).press("Enter");
  await revision(page, initial.revision + 1);
  await button(page, "Timeline").press("Enter");
  await button(page, "Audio").press("Enter");
  if (!await review.evaluate(element => (element as HTMLDetailsElement).open)) {
    await review.locator(":scope > summary").press("Enter");
  }
  const compare = review.getByRole("button", { name: "Compare newer revision", exact: true });
  await expect(compare).toBeEnabled();
  await compare.press("Enter");
  const impact = review.getByRole("region", { name: "Narration edit impact", exact: true });
  const impactHeading = impact.getByRole("heading", { name: "Narration changes", exact: true });
  await expect(impactHeading).toBeFocused();
  const audioNav = page.getByRole("navigation", { name: "Audio sections", exact: true });
  expect((await impactHeading.boundingBox())!.y).toBeGreaterThanOrEqual((await audioNav.boundingBox())!.y + (await audioNav.boundingBox())!.height);
  await page.screenshot({ path: info.outputPath("narration-comparison-390.png") });
  await expect(impact.getByRole("listitem")).toHaveCount(1);
  const currentTranscript = impact.getByRole("button", { name: "Open current transcript", exact: true });
  const downstream = impact.getByText("Downstream review", { exact: true });
  await downstream.press("Enter");
  const timelinePosition = page.locator(".audio-playhead-chip strong");
  const originTime = await timelinePosition.innerText();
  const writesBeforeNavigation = mutationCount(service);
  await currentTranscript.press("Enter");
  await expect(field(page, "Transcript " + segmentId)).toBeFocused();
  await expect(page.locator(".audio-playhead-chip")).toContainText("0.50 s");
  await transcriptRow(page, segmentId).getByRole("button", { name: "Back to narration changes", exact: true }).press("Enter");
  await expect(currentTranscript).toBeFocused();
  await expect(timelinePosition).toHaveText(originTime);
  expect(mutationCount(service)).toBe(writesBeforeNavigation);
  await expect(impact.getByText(segment.text, { exact: true })).toBeVisible();
  await expect(impact.getByText("Revised narration wording.", { exact: true })).toBeVisible();
  expect(await impact.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(impact.getByText(initial.scenes[0].name, { exact: true })).toBeVisible();
  expect(await impact.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await revision(page, initial.revision + 1);
  expect((await service.project(initial.id)).revision).toBe(initial.revision + 1);
  expect(reads).toBe(1);
});

test("three audio groups retain one another's drafts, rational timing and canonical revisions through reopen", async ({ page, audio }, testInfo) => {
  test.setTimeout(60_000);
  const { service, initial, segmentId, cueId } = audio;
  const mutationsBefore = mutationCount(service);
  await field(page, "Voice gain dB").fill("-4.5");
  await button(page, "Timeline").click();
  await button(page, "Transcript: The author's original sentence.").press("Enter");
  const transcriptTime = await page.locator(".timeline-header .timecode").innerText();
  await button(page, "Open audio editor").press("Enter");
  await expect(field(page, "Transcript " + segmentId)).toBeFocused();
  await expect(page.locator(".timeline-header .timecode")).toHaveText(transcriptTime);
  await field(page, "Transcript " + segmentId).fill("The revised authored sentence.");
  await button(page, "Step forward one frame").click();
  await button(page, "Back to selected item").press("Enter");
  await expect(button(page, "Transcript: The author's original sentence.")).toBeFocused();
  await expect(page.locator(".timeline-header .timecode")).toHaveText(transcriptTime);

  await button(page, "Cue: Original cue").press("Enter");
  await button(page, "Open audio editor").press("Enter");
  await expect(field(page, "Cue label " + cueId)).toBeFocused();
  await expect(page.locator(".timeline-header .timecode")).toHaveText(transcriptTime);
  await revision(page, initial.revision);
  expect(mutationCount(service)).toBe(mutationsBefore);
  await field(page, "Cue label " + cueId).fill("The director's new cue");
  await button(page, "Save mix intent").click(); await revision(page, initial.revision + 1);
  await expect(field(page, "Transcript " + segmentId)).toHaveValue("The revised authored sentence.");
  await expect(field(page, "Cue label " + cueId)).toHaveValue("The director's new cue");
  await transcriptRow(page, segmentId).getByRole("button", { name: "Save transcript segment as explicit manual alignment", exact: true }).click(); await revision(page, initial.revision + 2);
  await expect(field(page, "Cue label " + cueId)).toHaveValue("The director's new cue");
  await cueRow(page, cueId).getByRole("button", { name: "Save cue", exact: true }).focus(); const playhead = await page.locator(".timeline-header .timecode").innerText();
  await page.keyboard.press("Space"); await revision(page, initial.revision + 3);
  await expect(page.locator(".timeline-header .timecode")).toHaveText(playhead); await expect(button(page, "Play design preview")).toBeVisible();
  const saved = await service.project(initial.id), segment = saved.audio.transcript.find(item => item.id === segmentId)!, cue = saved.audio.cues.find(item => item.id === cueId)!;
  expect(segment).toMatchObject({ text: "The revised authored sentence.", start: { num: "1", den: "3" }, end: { num: "5", den: "3" }, alignment: { kind: "manual" } });
  expect(cue).toMatchObject({ label: "The director's new cue", at: { num: "1", den: "3" }, source_segment_id: segmentId, evidence: "manual" });
  expect(saved.scenes).toEqual(initial.scenes); expect(saved.audio.voice_tracks).toEqual(initial.audio.voice_tracks);
  expect(await service.reopen(saved.id)).toEqual(saved); await openAudioAfterReload(page);
  await expect(field(page, "Voice gain dB")).toHaveValue("-4.5"); await expect(field(page, "Transcript " + segmentId)).toHaveValue(segment.text);
  await mixSection(page).scrollIntoViewIfNeeded(); await page.screenshot({ path: testInfo.outputPath("audio-mix-saved.png") });

  await page.setViewportSize({ width: 390, height: 900 });
  const previewProfile = { ...saved.deliverables[0], frame_rate: { num: "30000", den: "1001" } };
  const tailTime = Math.ceil(Math.max(...saved.scenes.map(scene => seconds(scene.start) + seconds(scene.duration)))) + 2;
  const withPreviewProfile = await service.apply(saved, { type: "upsert_deliverable", profile: previewProfile });
  const captionOrigin = await service.apply(withPreviewProfile, {
    type: "add_marker", at: { num: String(tailTime), den: "1" }, label: "Caption review outside picture",
  });
  await openAudioAfterReload(page);
  await revision(page, captionOrigin.revision);
  await field(page, "Editor preview timebase").selectOption(previewProfile.id);
  await field(page, "Timecode numbering").selectOption("df");
  const clock = page.getByRole("button", { name: "Go to timecode", exact: true });
  await clock.press("Enter");
  const timeAddress = page.getByRole("textbox", { name: "Go to timecode", exact: true });
  await timeAddress.fill(tailTime + "s");
  await timeAddress.press("Enter");
  await expect(page.locator(".audio-playhead-chip strong")).toHaveText(tailTime.toFixed(2) + " s");
  const captionOriginClock = await clock.innerText();
  expect(captionOriginClock).toContain(";");
  await button(page, "Deliver").click();
  const profile = captionOrigin.deliverables[1];
  await openDeliveryProfilePicker(page);
  await page.locator('button[data-profile-id="' + profile.id + '"]').click();
  const check = page.getByRole("button", { name: /^Caption check / });
  await check.press("Enter");
  const report = page.getByRole("region", { name: "Caption reading preflight", exact: true });
  await expect(report).toBeFocused();
  const opening = report.locator('[data-caption-cue="' + segmentId + '"][data-caption-code="FAST_READING"]');
  await opening.press("Enter");
  await expect(field(page, "Transcript " + segmentId)).toBeFocused();
  await expect(field(page, "Editor preview timebase")).toHaveValue(profile.id);
  await revision(page, captionOrigin.revision);

  await field(page, "Transcript " + segmentId).fill("A short line.");
  await transcriptRow(page, segmentId).getByRole("button", { name: "Save transcript segment as explicit manual alignment", exact: true }).click();
  await revision(page, captionOrigin.revision + 1);
  await button(page, "Back to caption check").press("Enter");
  await expect(opening).toBeFocused();
  const showDeliveryTimeline = button(page, "Show timeline");
  if (await showDeliveryTimeline.isVisible()) await showDeliveryTimeline.press("Enter");
  await expect(field(page, "Editor preview timebase")).toHaveValue(previewProfile.id);
  await expect(field(page, "Timecode numbering")).toHaveValue("df");
  await expect(clock).toHaveText(captionOriginClock);
  await expect(report).toContainText("Reviewed cue");
  await expect(report).toContainText("A short line.");
  await report.screenshot({ path: testInfo.outputPath("caption-cue-repaired-390.png") });
  await openDeliveryProfilePicker(page);
  await expect(page.locator('button[data-profile-id="' + profile.id + '"]')).toHaveAttribute("aria-pressed", "true");
  const repaired = await service.project(saved.id);
  expect(repaired.audio.transcript.find(item => item.id === segmentId)).toMatchObject({ text: "A short line.", start: segment.start, end: segment.end });

  const otherProfile = repaired.deliverables[0];
  await openDeliveryProfilePicker(page);
  await page.locator('button[data-profile-id="' + otherProfile.id + '"]').click();
  await check.press("Enter");
  await expect(report).toBeFocused();
  await expect(report).toContainText(otherProfile.name);
  await expect(report).not.toContainText("The original output profile is unavailable.");
  await expect(report).not.toContainText("Reviewed cue");
  expect(await service.project(saved.id)).toEqual(repaired);

  const alternatePath = testInfo.outputPath("synthetic-alternate-caption-take.wav");
  const alternatePcm = pcmWav();
  alternatePcm.writeInt16LE(4096, 44);
  await writeFile(alternatePath, alternatePcm);
  let alternateSource = await service.importVoice(repaired, alternatePath, "Alternate caption take");
  const alternate = alternateSource.audio.voice_tracks.find(track => track.label === "Alternate caption take")!;
  const activeTakeId = repaired.audio.active_voice_track_id!;
  if (alternateSource.audio.active_voice_track_id !== activeTakeId) {
    alternateSource = await service.apply(alternateSource, { type: "set_active_voice_track", track_id: activeTakeId });
  }
  alternateSource = await service.apply(alternateSource, {
    type: "upsert_deliverable", profile: { ...profile, voice_track_id: alternate.id },
  });
  await page.reload();
  await revision(page, alternateSource.revision);
  await button(page, "Deliver").click();
  await openDeliveryProfilePicker(page);
  await page.locator('button[data-profile-id="' + profile.id + '"]').click();
  await check.press("Enter");
  await expect(report).toContainText("Voice transcript missing");
  const transcript = report.getByRole("button", { name: "Review transcript in Audio", exact: true });
  await transcript.press("Enter");
  await expect(field(page, "New transcript text")).toBeFocused();
  await expect(page.getByText("Viewing Alternate caption take", { exact: true })).toBeVisible();
  await expect(field(page, "Transcript " + segmentId)).toHaveCount(0);
  expect(await service.project(saved.id)).toEqual(alternateSource);

  await field(page, "New transcript start").fill("0.25");
  await field(page, "New transcript end").fill("0.125");
  await field(page, "New transcript text").fill("Alternate caption.");
  await expect(button(page, "Add manual segment")).toBeDisabled();
  await button(page, "Back to caption check").press("Enter");
  await expect(transcript).toBeFocused();
  expect(await service.project(saved.id)).toEqual(alternateSource);
  await transcript.press("Enter");
  await expect(field(page, "New transcript end")).toHaveValue("0.125");
  await expect(field(page, "New transcript text")).toHaveValue("Alternate caption.");
  await field(page, "New transcript end").fill("1.75");
  await button(page, "Add manual segment").press("Enter");
  await revision(page, alternateSource.revision + 1);
  const authored = await service.project(saved.id);
  expect(authored.audio.active_voice_track_id).toBe(activeTakeId);
  expect(authored.audio.transcript.find(item => item.id === segmentId)).toEqual(repaired.audio.transcript.find(item => item.id === segmentId));
  const firstCue = authored.audio.transcript.find(item => item.voice_track_id === alternate.id);
  expect(firstCue).toMatchObject({
    text: "Alternate caption.", start: { num: "1", den: "4" }, end: { num: "7", den: "4" },
  });
  await button(page, "Back to caption check").press("Enter");
  const newCaptionAction = report.locator('[data-caption-cue="' + firstCue!.id + '"]').first();
  await expect(newCaptionAction).toBeFocused();
  await expect(newCaptionAction).toBeInViewport();
  await expect(report).toContainText("1 cue");
  await expect(report).toContainText("Alternate caption.");
  await report.screenshot({ path: testInfo.outputPath("caption-first-cue-390.png") });
  await openDeliveryProfilePicker(page);
  await expect(page.locator('button[data-profile-id="' + profile.id + '"]')).toHaveAttribute("aria-pressed", "true");
  expect(await service.reopen(authored.id)).toEqual(authored);
});

for (const kind of ["mix", "transcript", "cue"] as const) test(`${kind}: a late real reply retains Old → Sent → Old, then the next revision saves that intent`, async ({ page, audio }) => {
  const { service, initial, segmentId, cueId } = audio;
  const input = field(page, kind === "mix" ? "Voice gain dB" : kind === "transcript" ? "Transcript " + segmentId : "Cue label " + cueId);
  const save = kind === "mix" ? button(page, "Save mix intent") : kind === "transcript" ? transcriptRow(page, segmentId).getByRole("button", { name: "Save transcript segment as explicit manual alignment", exact: true }) : cueRow(page, cueId).getByRole("button", { name: "Save cue", exact: true });
  const old = await input.inputValue(), sent = kind === "mix" ? "-7" : "The immutable submitted value";
  await input.fill(sent); const gate = holdApply(service, kind === "mix" ? "set_mix_intent" : kind === "transcript" ? "upsert_transcript_segment" : "upsert_audio_cue", "after");
  try {
    await save.click(); const result = await gate.observed; expect(result).not.toBeInstanceOf(Error);
    await input.fill(old); await expect(input).toHaveValue(old); gate.release(); await revision(page, initial.revision + 1);
    await expect(input).toHaveValue(old); await expect(save).toBeEnabled(); await save.click(); await revision(page, initial.revision + 2);
    await expect(input).toHaveValue(old); const final = await service.project(initial.id); expect(await service.reopen(final.id)).toEqual(final);
  } finally { gate.restore(); }
});

test("real CAS rejection, reload and per-field conflict choices preserve other input and keyboard focus", async ({ page, audio }, testInfo) => {
  const { service, peers, initial } = audio;
  await field(page, "Voice gain dB").fill("-3"); await field(page, "Target LUFS").fill("-18");
  const gate = holdApply(service, "set_mix_intent", "before");
  try {
    await button(page, "Save mix intent").click(); await gate.entered;
    const peer = await service.peer(); peers.push(peer);
    const external = await peer.apply(initial, { type: "set_mix_intent", mix: { ...initial.audio.mix, voice_gain_db: -9, music_gain_db: -20 } });
    gate.release(); expect(await gate.observed).toBeInstanceOf(Error);
    await expect(mixSection(page).getByRole("alert")).toContainText("retained");
    await openAudioAfterReload(page); await revision(page, external.revision);
    await expect(field(page, "Voice gain dB")).toHaveValue("-3"); await expect(field(page, "Music gain dB")).toHaveValue("-20"); await expect(field(page, "Target LUFS")).toHaveValue("-18");
    await expect(mixSection(page).getByRole("region", { name: "Voice gain dB conflict", exact: true })).toBeVisible();
    for (const [theme, width] of [["dark", 1440], ["light", 1440], ["light", 1024]] as const) {
      await page.setViewportSize({ width, height: 940 });
      if (await page.locator("html").getAttribute("data-theme") !== theme) await setStudioAppearance(page, theme);
      await mixSection(page).scrollIntoViewIfNeeded();
      const conflict = mixSection(page).getByRole("region", { name: "Voice gain dB conflict", exact: true });
      expect(await conflict.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
      await expect(button(page, "Keep my draft Voice gain dB")).toBeVisible();
      await expect(button(page, "Keep saved Voice gain dB")).toBeVisible();
      await button(page, "Keep my draft Voice gain dB").click({ trial: true });
      await (width === 1024 ? conflict : mixSection(page)).screenshot({ path: testInfo.outputPath(`audio-conflict-${theme}-${width}.png`) });
    }
    await button(page, "Keep my draft Voice gain dB").focus(); await page.keyboard.press("Space");
    await expect(field(page, "Voice gain dB")).toBeFocused(); await expect(field(page, "Target LUFS")).toHaveValue("-18");
    await button(page, "Save mix intent").click(); await revision(page, external.revision + 1);
    expect((await service.project(initial.id)).audio.mix).toMatchObject({ voice_gain_db: -3, music_gain_db: -20, target_lufs: -18 });
    await mixSection(page).scrollIntoViewIfNeeded(); await page.screenshot({ path: testInfo.outputPath("audio-conflict-resolved.png") });
  } finally { gate.restore(); }
});

test("new transcript and cue forms clear only confirmed values while retaining later typing", async ({ page, audio }) => {
  const { service, initial } = audio;
  await field(page, "New transcript start").fill("0"); await field(page, "New transcript end").fill("0.5");
  await field(page, "New transcript text").fill("The new segment sent to the service."); await field(page, "New transcript speaker").fill("Author");
  await field(page, "New cue time").fill("1.5"); await field(page, "New cue label").fill("An independent new cue");
  const gate = holdApply(service, "upsert_transcript_segment", "after");
  try {
    await button(page, "Add manual segment").click(); expect(await gate.observed).not.toBeInstanceOf(Error);
    await expect(field(page, "New transcript text")).toHaveValue("The new segment sent to the service.");
    await field(page, "New transcript text").fill("A second segment still being written."); gate.release(); await revision(page, initial.revision + 1);
    await expect(field(page, "New transcript text")).toHaveValue("A second segment still being written.");
    await expect(field(page, "New transcript start")).toHaveValue(""); await expect(field(page, "New transcript speaker")).toHaveValue("");
    await expect(field(page, "New cue label")).toHaveValue("An independent new cue"); await button(page, "Add cue").click(); await revision(page, initial.revision + 2);
    await expect(field(page, "New cue label")).toHaveValue(""); await expect(field(page, "New transcript text")).toHaveValue("A second segment still being written.");
    const final = await service.project(initial.id); expect(final.audio.transcript).toHaveLength(initial.audio.transcript.length + 1); expect(final.audio.cues).toHaveLength(initial.audio.cues.length + 1);
    await openAudioAfterReload(page); await expect(field(page, "New transcript text")).toHaveValue("A second segment still being written.");
  } finally { gate.restore(); }
});

test("invalid numbers never dispatch and content locks permit recovery without mutation", async ({ page, audio }) => {
  const { service, peers, initial } = audio, before = mutationCount(service);
  await field(page, "Voice gain dB").fill(" "); await expect(button(page, "Save mix intent")).toBeDisabled();
  await expect(mixSection(page).getByRole("status")).toContainText("blank input is not zero");
  await field(page, "Voice gain dB").fill("1e100"); await expect(button(page, "Save mix intent")).toBeDisabled();
  await field(page, "New cue time").fill("Infinity"); await field(page, "New cue label").fill("Keep invalid timing raw"); await expect(button(page, "Add cue")).toBeDisabled();
  expect(mutationCount(service)).toBe(before);
  await field(page, "Voice gain dB").fill("-3"); const peer = await service.peer(); peers.push(peer);
  const locked = await peer.apply(initial, { type: "set_lock", resource: "project:" + initial.id, kind: "content", note: "Synthetic explicit lock fixture" });
  await openAudioAfterReload(page); await revision(page, locked.revision); await expect(field(page, "Voice gain dB")).toHaveValue("-3"); await expect(button(page, "Save mix intent")).toBeDisabled();
  await field(page, "Voice gain dB").fill("-4"); await expect(field(page, "New cue time")).toHaveValue("Infinity");
  expect((await service.project(initial.id)).audio.mix).toEqual(initial.audio.mix);
});

test("corrupt owned recovery is preserved until explicit discard; newer typing survives the discard", async ({ page, audio }) => {
  await field(page, "Voice gain dB").fill("-3");
  const copy = await page.evaluate(() => {
    const key = Object.keys(localStorage).find(key => key.startsWith("motionwright.audio-recovery.v1:") && decodeURIComponent(key).includes('"kind":"mix"'))!;
    if (!key) throw new Error("Expected this writer's actual mix recovery copy"); localStorage.setItem(key, "{explicitly-corrupt-audio-copy"); return key;
  });
  await openAudioAfterReload(page);
  await expect(mixSection(page).getByRole("alert")).toContainText("unreadable copy"); await field(page, "Voice gain dB").fill("-6");
  await expect(button(page, "Save mix intent")).toBeDisabled(); expect(await page.evaluate(key => localStorage.getItem(key), copy)).toBe("{explicitly-corrupt-audio-copy");
  await mixSection(page).locator("summary").click();
  await mixSection(page).getByRole("group").filter({ hasText: "Unreadable copy, original bytes preserved" })
    .getByRole("button", { name: "Discard copy", exact: true }).click();
  await expect(field(page, "Voice gain dB")).toHaveValue("-6"); await expect(button(page, "Save mix intent")).toBeEnabled();
  await button(page, "Save mix intent").click(); await revision(page, audio.initial.revision + 1); expect((await audio.service.project(audio.initial.id)).audio.mix.voice_gain_db).toBe(-6);
});

test("a removed cue retains its human draft as a readable recovery copy and never recreates itself", async ({ page, audio }, testInfo) => {
  const { service, peers, initial, cueId } = audio;
  await field(page, "Cue label " + cueId).fill("Human cue wording preserved after deletion.");
  const peer = await service.peer(); peers.push(peer); const removed = await peer.apply(initial, { type: "remove_audio_cue", cue_id: cueId });
  await openAudioAfterReload(page); await revision(page, removed.revision); await expect(field(page, "Cue label " + cueId)).toHaveCount(0);
  const retained = page.getByRole("region", { name: "Retained audio drafts", exact: true }); await expect(retained).toBeVisible();
  await retained.locator("summary").first().click(); await expect(retained).toContainText("Human cue wording preserved after deletion.");
  const download = page.waitForEvent("download"); await retained.getByRole("button", { name: "Download retained audio copy", exact: true }).first().click();
  const file = await download; const path = testInfo.outputPath("retained-audio-copy.json"); await file.saveAs(path);
  expect(JSON.parse(await readFile(path, "utf8")).draft.fields.label.raw).toBe("Human cue wording preserved after deletion.");
  expect((await service.project(initial.id)).audio.cues.some(item => item.id === cueId)).toBe(false); expect(await service.reopen(initial.id)).toEqual(removed);
});
