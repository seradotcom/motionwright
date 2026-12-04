import { expect, test } from "@playwright/test";

const voiceId = "11111111-1111-4111-8111-111111111111", segmentId = "22222222-2222-4222-8222-222222222222";
// Browser-fixture interaction only. Store reopening and sidecar effects are
// covered separately by the opt-in real Service test, never simulated here.
test("caption word selection follows editing, shared playback and explicit format negotiation", async ({ page }, info) => {
  await page.route("**/src/fixture.ts*", async route => {
    const response = await route.fetch(), body = await response.text();
    const setup = {
      voice_tracks: [{ id: voiceId, asset_id: "00000000-0000-7000-8000-000000000031", label: "Synthetic UI caption fixture",
        sample_rate_hz: 48000, channels: 1, measured_duration: { num: "2", den: "1" },
        source_sha256: "5f".repeat(32), loudness_lufs: null, true_peak_dbfs: null }],
      active_voice_track_id: voiceId,
      transcript: [{ id: segmentId, voice_track_id: voiceId, start: { num: "11", den: "30" }, end: { num: "5", den: "3" },
        text: "Una decisión clara", speaker: "Authored fixture", alignment: { kind: "manual" } }],
      cues: [],
    };
    await route.fulfill({ response, body: body + "\nObject.assign(fixtureProject.audio," + JSON.stringify(setup) + ");"
      + "\nfixtureProject.audio.voice_tracks[0].asset_id=fixtureProject.assets[0].id;"
      + "\nfixtureProject.locks=[];fixtureProject.branch_workspaces=[];"
      + "\nfixtureProject.deliverables[0].voice_track_id=" + JSON.stringify(voiceId) + ";"
      + "\nfixtureProject.scenes[0].start={num:'1',den:'10'};fixtureProject.scenes[0].duration={num:'69',den:'10'};"
      + "\nfixtureBootstrap.project=structuredClone(fixtureProject);\n" });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Audio", exact: true }).click();
  const input = page.getByLabel("Transcript " + segmentId, { exact: true });
  const row = page.locator(".audio-transcript-row").filter({ has: input });
  await expect(row).toHaveCount(1);
  const editor = row.getByRole("group", { name: "Caption emphasis audio-transcript-" + segmentId + "-emphasis", exact: true });
  const save = row.getByTitle("Save transcript segment", { exact: true });
  const word = editor.getByRole("button", { name: "Emphasis word 2: decisión", exact: true });
  const revision = page.locator(".command-bar .revision-chip");
  const initialRevision = Number((await revision.innerText()).replace("r", ""));
  await word.click(); await expect(word).toHaveAttribute("aria-pressed", "true");
  await expect(editor.getByLabel("Caption cue style preview").locator("strong")).toHaveText("decisión");
  await page.getByRole("button", { name: "Brief", exact: true }).click();
  await page.getByRole("button", { name: "Audio", exact: true }).click();
  await expect(word).toHaveAttribute("aria-pressed", "true"); await expect(save).toBeEnabled();
  await save.click(); await expect(revision).toHaveText("r" + (initialRevision + 1));
  await row.getByTitle("Seek project timeline to transcript start", { exact: true }).click();
  await page.getByRole("button", { name: "Timeline", exact: true }).click();
  const program = page.getByLabel("Program caption source study", { exact: true });
  await expect(program).toHaveAttribute("data-caption-id", segmentId);
  await expect(program.locator("strong")).toHaveText("decisión");
  await page.getByRole("button", { name: "Step back one frame", exact: true }).click();
  await expect(program).toHaveAttribute("data-caption-id", "");
  await page.getByRole("button", { name: "Step forward one frame", exact: true }).click();
  await expect(program).toHaveAttribute("data-caption-id", segmentId);
  await expect(revision).toHaveText("r" + (initialRevision + 1));
  await page.getByRole("button", { name: "Audio", exact: true }).click();
  await input.fill("Otra decisión clara");
  await expect(editor.getByRole("alert", { name: "Caption emphasis source conflict" })).toContainText("matching");
  await expect(save).toBeDisabled();
  await editor.getByRole("button", { name: "Clear caption emphasis", exact: true }).click();
  await word.click(); await save.click(); await expect(revision).toHaveText("r" + (initialRevision + 2));
  await expect(editor.getByLabel("Caption cue style preview")).toHaveText("Otra decisión clara");
  await row.scrollIntoViewIfNeeded();
  const controlsFit = () => row.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return element.scrollWidth <= element.clientWidth && [...element.querySelectorAll("input, textarea, button, fieldset")].every(control => {
      const box = control.getBoundingClientRect(); return box.left >= bounds.left - 1 && box.right <= bounds.right + 1;
    });
  });
  expect(await controlsFit()).toBe(true);
  await page.screenshot({ path: info.outputPath("caption-word-emphasis-editable.png") });
  await page.setViewportSize({ width: 1024, height: 940 });
  expect(await controlsFit()).toBe(true);
  await page.getByRole("button", { name: "Deliver", exact: true }).click();
  const sidecar = page.getByRole("region", { name: "Caption sidecar export", exact: true });
  await sidecar.getByRole("combobox", { name: "Format", exact: true }).selectOption("srt");
  await expect(sidecar.getByLabel("Caption style format conflict")).toContainText("Choose WebVTT");
  await expect(sidecar.getByRole("button", { name: "Export sidecar", exact: true })).toBeDisabled();
  await sidecar.getByRole("combobox", { name: "Format", exact: true }).selectOption("web_vtt");
  await expect(sidecar.getByLabel("Caption style format conflict")).toHaveCount(0);
  await expect(revision).toHaveText("r" + (initialRevision + 2));
});

test("the transcript marks the same exact cue as Program and keeps unverified timing out of playback", async ({ page }) => {
  const second = "33333333-3333-4333-8333-333333333333";
  const unknown = "44444444-4444-4444-8444-444444444444";
  const stale = "55555555-5555-4555-8555-555555555555";
  const at = (num: string, den: string = "1") => ({ num, den });
  const sourceSha = "5f".repeat(32);
  const segment = (id: string, start: ReturnType<typeof at>, end: ReturnType<typeof at>, text: string) =>
    ({ id, voice_track_id: voiceId, start, end, text, speaker: null, alignment: { kind: "manual" } });
  const transcript = [
    segment(segmentId, at("0"), at("1"), "Outgoing sentence"),
    segment(second, at("1"), at("3", "2"), "Incoming sentence"),
    { ...segment(unknown, at("3", "2"), at("7", "4"), "Unverified sentence"), alignment: { kind: "unknown" } },
    { ...segment(stale, at("7", "4"), at("2"), "Stale sentence"),
      alignment: { kind: "measured", engine: "Synthetic fixture", source_sha256: "ca".repeat(32), confidence_millis: null } },
  ];
  const markers = [
    { label: "Before transcript boundary", at: at("36028797018963967", "36028797018963968") },
    { label: "At transcript boundary", at: at("1") },
    { label: "Unknown transcript position", at: at("13", "8") },
    { label: "Stale transcript position", at: at("15", "8") },
  ].map((marker, index) => ({ ...marker, id: "00000000-0000-4000-8000-00000000007" + index }));
  await page.route("**/src/fixture.ts*", async route => {
    const response = await route.fetch(), body = await response.text();
    const setup = {
      voice_tracks: [{ id: voiceId, asset_id: "00000000-0000-7000-8000-000000000031", label: "Synthetic transcript fixture",
        sample_rate_hz: 48000, channels: 1, source_sha256: sourceSha, measured_duration: at("2"),
        loudness_lufs: null, true_peak_dbfs: null }],
      active_voice_track_id: voiceId, transcript, cues: [],
    };
    await route.fulfill({ response, body: body + "\nObject.assign(fixtureProject.audio," + JSON.stringify(setup) + ");"
      + "\nfixtureProject.audio.voice_tracks[0].asset_id=fixtureProject.assets[0].id;"
      + "\nfixtureProject.deliverables[0].voice_track_id=" + JSON.stringify(voiceId) + ";"
      + "\nfixtureProject.markers=" + JSON.stringify(markers) + ";"
      + "\nfixtureBootstrap.project=structuredClone(fixtureProject);" });
  });
  await page.goto("/");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const caption = page.getByLabel("Program caption source study", { exact: true });
  const row = (id: string) => page.locator(".audio-transcript-row").filter({ has: page.getByLabel("Transcript " + id, { exact: true }) });
  const revision = page.locator(".command-bar .revision-chip"), before = await revision.innerText();
  for (const [index, marker] of markers.entries()) {
    const active = index === 0 ? segmentId : index === 1 ? second : null;
    await button("Marker: " + marker.label).press("Enter");
    await expect(caption).toHaveAttribute("data-caption-id", active ?? "");
    await button("Audio").click();
    for (const item of transcript) {
      if (item.id === active) await expect(row(item.id)).toHaveAttribute("aria-current", "true");
      else await expect(row(item.id)).not.toHaveAttribute("aria-current", "true");
    }
    if (index >= 2) {
      await expect(row(transcript[index].id).getByRole("button", { name: /^Seek to nominal transcript at / })).toBeEnabled();
    }
    await button("Timeline").click();
  }
  await expect(revision).toHaveText(before);
});

test("saved partial voice alignment reopens with UNKNOWN words outside the transcript clock", async ({ page }) => {
  const sourceSha = "5f".repeat(32);
  const assetId = "00000000-0000-7000-8000-000000000031";
  const receiptId = "44444444-4444-4444-8444-444444444444";
  const receiptHash = "ce".repeat(32);
  const replacementId = "00000000-0000-7000-8000-000000000032";
  const replacementAsset = {
    id: "00000000-0000-7000-8000-000000000033",
    name: "Retained replacement.wav", media_type: "audio/wav",
    content_sha256: "b7".repeat(32), source_revision: "Synthetic replacement import",
  };
  let activeTake = voiceId;
  const first = {
    id: segmentId, voice_track_id: voiceId, text: "Alpha", speaker: null,
    start: { num: "1", den: "50" }, end: { num: "3", den: "50" },
    alignment: { kind: "measured", engine: "Synthetic fixture", source_sha256: sourceSha, confidence_millis: null },
  };
  const partial = {
    profile: "acc007-en-ctc-1", voice_track_id: voiceId, asset_id: assetId, source_sha256: sourceSha,
    transcript_text: "Alpha Beta Alpha", transcript_version: 1, transcript_sha256: "42".repeat(32),
    approved_script: { script_id: "55555555-5555-4555-8555-555555555555", approval_id: "66666666-6666-4666-8666-666666666666" },
    receipt: { id: receiptId, receipt_sha256: receiptHash }, segments: [first], unresolved_word_indices: [1, 2], cues: [],
  };
  await page.route("**/src/fixture.ts*", async route => {
    const response = await route.fetch(), body = await response.text();
    const audio = {
      voice_tracks: [{ id: voiceId, asset_id: assetId, label: "Synthetic original take",
        sample_rate_hz: 16000, channels: 1, measured_duration: { num: "2", den: "1" },
        source_sha256: sourceSha, loudness_lufs: null, true_peak_dbfs: null },
        { id: replacementId, asset_id: replacementAsset.id, label: "Synthetic replacement take",
          sample_rate_hz: 16000, channels: 1, measured_duration: { num: "2", den: "1" },
          source_sha256: replacementAsset.content_sha256, loudness_lufs: null, true_peak_dbfs: null }],
      active_voice_track_id: activeTake, transcript: [], cues: [],
      voice_alignment_results: [
        partial,
        { ...partial, source_sha256: "3a".repeat(32), transcript_text: "Another original",
          receipt: { id: "77777777-7777-4777-8777-777777777777" } },
      ],
    };
    await route.fulfill({ response, body: body + "\nObject.assign(fixtureProject.audio," + JSON.stringify(audio) + ");"
      + "\nfixtureProject.assets.push(" + JSON.stringify(replacementAsset) + ");"
      + (activeTake===replacementId ? "\nfixtureProject.revision++;" : "")
      + "\nfixtureBootstrap.project=structuredClone(fixtureProject);" });
  });
  await page.goto("/");
  const checkResult = async () => {
    await page.getByRole("button", { name: "Audio", exact: true }).click();
    const savedResults = page.getByRole("region", { name: "Saved alignment results", exact: true });
    await expect(savedResults.locator("details")).toHaveCount(1);
    await savedResults.locator("summary").click();
    await expect(savedResults.getByRole("listitem")).toHaveText([
      "Alpha · Measured · 1/50–3/50 s", "Beta · UNKNOWN", "Alpha · UNKNOWN",
    ]);
    await expect(savedResults).toContainText(receiptId);
    await expect(savedResults).not.toContainText("Another original");
    await expect(page.locator(".audio-transcript-row")).toHaveCount(0);
  };
  await checkResult();
  const revision = page.locator(".command-bar .revision-chip");
  const initial = await revision.innerText();
  await page.reload();
  await checkResult();
  await expect(revision).toHaveText(initial);

  activeTake = replacementId;
  await page.reload();
  await checkResult();
  const saved = page.getByRole("region", { name: "Saved alignment results", exact: true });
  await expect(saved).toContainText("Synthetic original take");
  await expect(saved).toContainText("Previous take");
  await expect(saved).toContainText(sourceSha);
  await expect(saved).toContainText(receiptHash);
  await expect(page.getByRole("region", { name: "Audio measurements" })).toContainText("Synthetic replacement take");
  const afterSelection = await revision.innerText();
  expect(afterSelection).not.toBe(initial);
  await saved.locator("summary").click();
  await saved.locator("summary").click();
  await expect(revision).toHaveText(afterSelection);
});
