import { createHash, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { seconds, type Project } from "../src/types";
import { ScopedChangeService } from "./support/scopedChangeService";

test.skip(!process.env.MOTIONWRIGHT_SERVICE_TEST_BIN, "Requires the source-built StudioService.");
test.setTimeout(120_000);

function originalVoice(duration: number): Buffer {
  const rate = 8_000, frames = rate * duration;
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write("data", 36); wav.writeUInt32LE(frames * 2, 40);
  for (let frame = 0; frame < frames; frame++) wav.writeInt16LE((frame % 32 - 16) * 250, 44 + frame * 2);
  return wav;
}

test("compares different saved story orders on one program clock with the original voice after reopen", async ({page}, info) => {
  const service = await ScopedChangeService.create({
    databasePath: info.outputPath("story-review", "studio.sqlite3"), desktopInvokeFixture: true,
  });
  let saved: Project | undefined;
  try {
    saved = (await service.fixtureBootstrap()).project;
    for (const lock of saved.locks)
      saved = await service.apply(saved, {type: "remove_lock", lock_id: lock.id});
    for (const name of ["Opening evidence", "Earlier conclusion"]) {
      saved = await service.apply(saved, {type: "add_scene", name, objective: name, duration_seconds: 4});
    }
    const [evidence, conclusion] = saved.scenes.slice(-2);
    const template = saved.scenes.flatMap(scene => scene.nodes).find(node => node.kind === "text")!;
    for (const [scene, text] of [[evidence, "AUTHORED EVIDENCE"], [conclusion, "AUTHORED CONCLUSION"]] as const)
      saved = await service.apply(saved, {
        type: "add_canvas_node", scene_id: scene.id,
        node: {...template, id: randomUUID(), name: text, text, parent_id: null, keyframes: [], relations: [], property_locks: []},
      });
    const voicePath = info.outputPath("synthetic-original-voice.wav");
    const voiceDuration = Math.ceil(seconds(evidence.start)) + 2;
    const voiceBytes = originalVoice(voiceDuration);
    await writeFile(voicePath, voiceBytes);
    saved = await service.importVoice(saved, voicePath, "Measured program voice");
    const inactiveVoicePath = info.outputPath("inactive-original.wav");
    await writeFile(inactiveVoicePath, originalVoice(voiceDuration + 1));
    saved = await service.importVoice(saved, inactiveVoicePath, "Retained inactive voice");
    saved = await service.apply(saved, {
      type: "set_active_voice_track", track_id: saved.audio.voice_tracks.find(track => track.label === "Measured program voice")!.id,
    });
    expect(saved.audio.voice_tracks).toHaveLength(2);
    const main = saved.active_branch;
    saved = await service.apply(saved, {type: "create_branch", name: "Conclusion before evidence"});
    const alternative = saved.branches.at(-1)!.id;
    saved = await service.apply(saved, {type: "checkout_branch", branch_id: alternative});
    saved = await service.apply(saved, {type: "move_scene", scene_id: conclusion.id, to_index: saved.scenes.length - 2});
    saved = await service.apply(saved, {type: "checkout_branch", branch_id: main});
    saved = await service.apply(saved, {type: "create_branch", name: "Story order with a different voice"});
    const otherVoiceBranch = saved.branches.at(-1)!.id;
    saved = await service.apply(saved, {type: "checkout_branch", branch_id: otherVoiceBranch});
    saved = await service.apply(saved, {type: "move_scene", scene_id: conclusion.id, to_index: saved.scenes.length - 2});
    const otherVoicePath = info.outputPath("different-synthetic-original.wav");
    await writeFile(otherVoicePath, originalVoice(voiceDuration - 1));
    saved = await service.importVoice(saved, otherVoicePath, "Different measured voice");
    saved = await service.apply(saved, {type: "checkout_branch", branch_id: main});
    const before = saved;
    const originalTrack = before.audio.voice_tracks.find(track => track.id === before.audio.active_voice_track_id)!;
    expect(originalTrack.source_sha256).toBe(createHash("sha256").update(voiceBytes).digest("hex"));

    // The StudioService fixture owns project, branch, history, import and
    // custody. Only the desktop-only binary response is supplied here.
    let voiceReads = 0;
    const invoke = service.invoke.bind(service);
    service.invoke = async <T = unknown>(command: string, args: Record<string, unknown> = {}) => {
      if (command !== "read_original_voice_audition") return invoke<T>(command, args);
      expect(args.request).toEqual({
        project_id: before.id, generation: before.generation, revision: before.revision, track_id: originalTrack.id,
        source_sha256: originalTrack.source_sha256, owner_attests_preview_rights: true,
      });
      voiceReads++;
      return Array.from(voiceBytes) as unknown as T;
    };

    await service.close();
    await service.start();
    await service.attachFixturePage(page, before.id);
    await page.goto("/");
    await page.getByRole("button", {name: "Review", exact: true}).click();
    const compare = page.getByRole("region", {name: "Creative alternatives evidence"});
    await compare.getByLabel("Creative alternative branch", {exact: true}).selectOption(alternative);
    const story = compare.getByRole("region", {name: "Story order on the program clock"});
    const jump = story.getByRole("button", {name: "Go to first changed cut", exact: true});
    await expect(jump).toBeVisible();
    await jump.click();
    const a = story.getByRole("img", {name: "Current story source", exact: true});
    const b = story.getByRole("img", {name: "Alternative story source", exact: true});
    await expect(a).toContainText("AUTHORED EVIDENCE");
    await expect(b).toContainText("AUTHORED CONCLUSION");
    await expect(story.getByLabel("Story comparison program time", {exact: true})).toHaveValue(String(seconds(evidence.start)));

    await story.getByRole("button", {name: "Listen to an original voice take", exact: true}).click();
    await expect(story.getByLabel("Take to listen to", {exact: true})).toHaveCount(0);
    await story.getByLabel("Confirm original take listening rights", {exact: true}).check();
    await story.getByRole("button", {name: "Load original take for playback", exact: true}).click();
    const attachVoice = story.getByRole("button", {name: "Review active take on project timeline", exact: true});
    await expect(attachVoice).toBeEnabled();
    await attachVoice.click();
    const playback = page.getByRole("region", {name: "Timeline audio review", exact: true});
    await expect(playback).toContainText("Measured program voice");
    const linked = playback.getByLabel("Timeline audio playback", {exact: true});
    await expect.poll(() => linked.evaluate(node => (node as HTMLAudioElement).duration)).toBe(voiceDuration);
    await expect.poll(() => linked.evaluate(node => (node as HTMLAudioElement).currentTime)).toBe(seconds(evidence.start));
    expect(voiceReads).toBe(1);
    await expect(a).toContainText("AUTHORED EVIDENCE");
    await expect(b).toContainText("AUTHORED CONCLUSION");

    await compare.getByLabel("Creative alternative branch", {exact: true}).selectOption(otherVoiceBranch);
    await expect(playback).toHaveCount(0);
    await expect(story.getByRole("button", {name: "Listen to an original voice take", exact: true})).toHaveCount(0);
    await expect(a).toContainText("AUTHORED EVIDENCE");
    await expect(b).toContainText("AUTHORED CONCLUSION");
    await story.getByLabel("Story comparison program time", {exact: true}).press("End");
    await expect(story.getByText("No scene at this program time.", {exact: true})).toHaveCount(2);
    expect(voiceReads).toBe(1);
    expect(await service.project(before.id)).toEqual(before);
    expect(await service.history(before.id, before.revision)).toEqual([]);
  } finally {
    await service.finalizeClosedStore(info.outputPath("closed-store"), saved, [], [() => page.close()]);
  }
});
