import {test,expect} from "@playwright/test";
import { fixtureBootstrap } from "../src/fixture";
import { emptyProductionDesign } from "../src/creativeProduction";
import { emptyNarrativeEditing } from "../src/narrativeEditing";
import type { Change } from "../src/types";
import { seedSyntheticProjectSelection } from "./support/selectedSyntheticProject";

test("browser-only Audio cannot forge a narration take approval or a source snapshot",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:"Audio",exact:true}).click();
  const section=page.locator(".audio-narration-source-review");
  await expect(section).toBeVisible();
  await section.locator("summary").click();
  await expect(section).toContainText("The browser demo cannot invent a measured or approved source take.");
  await expect(section.getByRole("button",{name:/Review measured source baseline/})).toBeDisabled();
  await expect(section.getByRole("button",{name:/Record and protect this source revision/})).toHaveCount(0);
  await expect(section.getByRole("button",{name:/Release exact recorded source/})).toHaveCount(0);
  await expect(section.getByRole("region",{name:"Narration edit impact"})).toHaveCount(0);
});

test("a local-only Audio preview never fabricates transcript impact on an empty project",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:"Audio",exact:true}).click();
  const details=page.locator(".audio-narration-source-review");
  await details.locator("summary").click();
  await expect(details.getByRole("button",{name:/Compare newer revision/})).toBeDisabled();
  await expect(details.getByRole("region",{name:"Original narration source snapshot"})).toHaveCount(0);
  await expect(details.getByRole("region",{name:"Narration source dependency map"})).toHaveCount(0);
});

test("reopens narration impact and confirms source protection changes", async ({page}) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const project = boot.project;
  project.revision = 11;
  project.production_design = emptyProductionDesign();
  const voiceAsset = project.assets.find(asset=>asset.media_type==="audio/wav")!;
  const trackId = "00000000-0000-4000-8000-000000000226";
  const segmentId = "00000000-0000-4000-8000-000000000227";
  const track = {id:trackId,asset_id:voiceAsset.id,label:"Original measured narration",sample_rate_hz:48000,
    channels:1,measured_duration:{num:"3",den:"1"},source_sha256:voiceAsset.content_sha256!,loudness_lufs:null,true_peak_dbfs:null};
  const segment = {id:segmentId,voice_track_id:trackId,start:{num:"0",den:"1"},end:{num:"1",den:"1"},
    text:"Replace this phrase.",speaker:null,alignment:{kind:"manual" as const}};
  project.audio.voice_tracks = [track];
  project.audio.active_voice_track_id = trackId;
  project.audio.transcript = [segment];
  project.audio.cues = [];
  const original = {
    schema:"motionwright.narration-source-snapshot/1", project_id:project.id,generation:project.generation,revision:9,
    voice_track:track,transcript:[{...segment,text:"Keep this phrase."}],cues:[],exact_content_sha256:"b".repeat(64),
    source_classification:"EXISTING_PROJECT_AUDIO_NOT_IMPORTED_ASR_TRUTH",
    timing_review:"SOURCE_MANUAL_OR_MEASURED_HIGH_CONFIDENCE_ONLY",
    human_owner_lock_authenticated:false,audio_media_bytes_decoded:false,publication_approved:false,
  };
  await seedSyntheticProjectSelection(page, project.id);
  await page.addInitScript(({boot,original}) => {
    const runtime = window as unknown as {
      __TAURI_INTERNALS__:{invoke:(command:string,args?:Record<string,unknown>)=>Promise<unknown>};
      narrationCalls:string[];
    };
    runtime.narrationCalls = [];
    let rejectFirstRecord = true;
    runtime.__TAURI_INTERNALS__ = {invoke:async (command,args)=>{
      if (["bootstrap","project_projection_head","open_project"].includes(command))
        return window.__SYNTHETIC_PROJECT_READ__(command,args,structuredClone(boot));
      if (["production_runtime_status","waveform_page"].includes(command)) throw new Error("Unavailable in this fixture.");
      runtime.narrationCalls.push(command);
      const request = args?.request as Record<string,unknown> | undefined;
      const project = boot.project;
      if (request?.project_id!==project.id || request.generation!==project.generation || request.revision!==project.revision)
        throw new Error("Unexpected project scope.");
      const recordable = "c".repeat(64);
      if (command==="issue_effect_grant" && request.effect==="project_edit")
        return {token:"synthetic-narration-edit"};
      if (command==="apply_change" && request.effect_grant==="synthetic-narration-edit") {
        const change = request.change as Change;
        if (change.type==="record_narration_take" && change.expected_source_sha256===recordable
            && change.expected_project_revision===project.revision && !project.production_design!.narration_take_lock) {
          if (rejectFirstRecord) {
            rejectFirstRecord = false;
            throw new Error("The original source decision was rejected.");
          }
          project.production_design!.narration_take_lock = {
            voice_track_id:original.voice_track.id,voice_asset_id:original.voice_track.asset_id,
            voice_asset_sha256:original.voice_track.source_sha256,source_content_sha256:recordable,
            source_project_revision:project.revision,recorded_reviewer:change.reviewer,recorded_reason:change.reason,
            reviewer_identity_authenticated:false,media_bytes_independently_decoded:false,
            artistic_quality_approved:false,publication_approved:false,
          };
        } else if (change.type==="release_narration_take"
            && project.production_design!.narration_take_lock?.source_content_sha256===change.expected_source_sha256) {
          project.production_design!.narration_take_lock = null;
        } else {
          throw new Error("Unexpected source decision.");
        }
        project.revision++;
        return structuredClone(project);
      }
      if (command==="native_narration_take_snapshot" && request.source_revision===undefined) return {
        schema:"motionwright.narration-source-preview/1",
        source:{...original,revision:project.revision,transcript:project.audio.transcript,exact_content_sha256:recordable},
        project_revision:project.revision,recordable_content_sha256:recordable,recordable_source_verified:true,
        recorded_take:project.production_design!.narration_take_lock??null,read_only:true,lock_authenticated:false,
        media_decoded:false,creative_approval:"REQUIRES_HUMAN_REVIEW",
      };
      if (command==="native_narration_take_snapshot" && request.source_revision===9) return {
        schema:"motionwright.narration-source-preview/1",source:original,project_revision:11,
        recordable_content_sha256:null,recordable_source_verified:false,recorded_take:null,
        read_only:true,lock_authenticated:false,media_decoded:false,creative_approval:"REQUIRES_HUMAN_REVIEW",
      };
      if (command==="native_narration_replacement_impact" && request.expected_original_sha256===original.exact_content_sha256
          && (request.original as typeof original)?.revision===9) {
        const digest = "c".repeat(64);
        const scenes = project.scenes.map(scene=>scene.id);
        return {
          schema:"motionwright.narration-impact-preview/1",
          impact:{schema:"motionwright.narration-impact-preview/1",previous_project_revision:9,next_project_revision:11,
            previous_source_sha256:original.exact_content_sha256,candidate_source_sha256:digest,
            changed_segment_ids:[original.transcript[0].id],changed_cue_ids:[],
            affected_spans:[{source_segment_id:original.transcript[0].id,start:original.transcript[0].start,end:original.transcript[0].end}],
            voice_media_replaced:false,caption_timing_invalidation:"CAPTIONS_MUST_REGENERATE_AND_HUMAN_REVIEW",
            cuts_broll_invalidation:"CUTS_AND_BROLL_REQUIRE_REEVALUATION",
            sound_mix_invalidation:"MIX_MUST_REVIEW_CUE_AND_TIMING_CONSEQUENCES",scene_dependency_validation:"NOT_RUN",
            origin_locked_source_unchanged:true,candidate_committed:false,human_owner_approved:false},
          timeline_review:{schema:"motionwright.narration-timeline-dependency-preview/1",project_id:project.id,
            generation:project.generation,source_revision:9,current_revision:11,exact_source_sha256:digest,
            locally_overlapping_scene_ids:scenes.slice(0,1),scene_ids_requiring_cut_review:scenes,
            scene_ids_requiring_broll_review:scenes,deliverable_ids_requiring_caption_review:project.deliverables
              .filter(profile=>profile.captions||profile.burn_in_captions).map(profile=>profile.id),source_scene_count:scenes.length,
            dependency_scope:"CONSERVATIVE_WHOLE_PROJECT_CUT_BROLL_REVIEW",impact_reason:"Synthetic scope",
            original_content_preserved:true,project_mutated:false,media_rendered:false,audio_regenerated:false,human_approved:false},
          applied:false,source_locked:false,owner_approval:"REQUIRED",media_or_captions_rendered:false,
        };
      }
      throw new Error("Unexpected command.");
    }};
  },{boot,original});
  await page.goto("/");
  await page.reload();
  await page.getByRole("button",{name:"Audio",exact:true}).click();
  const review = page.locator(".audio-narration-source-review");
  await review.locator("summary").click();
  await review.getByLabel("Saved narration revision").fill("9");
  await review.getByRole("button",{name:"Load saved narration baseline"}).click();
  await expect(review.getByRole("region",{name:"Original narration source snapshot"})).toContainText("Original source revision 9");
  await expect(review.getByRole("button",{name:/Record and protect this source revision/})).toHaveCount(0);
  await review.getByRole("button",{name:"Compare newer revision"}).click();
  await expect(review.getByRole("region",{name:"Narration edit impact"})).toContainText("Source impact: revision 9 → 11");
  await expect(review.getByRole("region",{name:"Narration source dependency map"})).toContainText("B-roll continuity review");
  const phrases = review.getByRole("region",{name:"Changed narration segments"});
  await expect(phrases.getByText("Keep this phrase.",{exact:true})).toBeVisible();
  await expect(phrases.getByText("Replace this phrase.",{exact:true})).toBeVisible();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r11");
  expect(await page.evaluate(() => (window as unknown as {narrationCalls:string[]}).narrationCalls))
    .toEqual(["native_narration_take_snapshot","native_narration_replacement_impact"]);

  await review.getByRole("button",{name:"Select current source as new baseline",exact:true}).click();
  const record = review.getByRole("button",{name:"Record and protect this source revision",exact:true});
  await review.getByLabel(/Reviewer label/).fill("Local editor");
  await review.getByLabel("Why preserve these exact voice words and timing?").fill("Keep the revised wording");
  const confirm = review.getByRole("checkbox",{name:/I am recording a deliberate editorial source decision/});
  await confirm.check();
  await record.click();
  await expect(review.getByRole("alert")).toContainText("The original source decision was rejected.");
  await expect(review.getByRole("region",{name:"Recorded and protected narration source"})).toHaveCount(0);
  await expect(confirm).not.toBeChecked();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r11");

  await confirm.check();
  await record.click();
  await expect(review.getByRole("region",{name:"Recorded and protected narration source"})).toContainText("Keep the revised wording");
  await expect(review.getByText("Narration source protected at revision 12.",{exact:true})).toBeVisible();
  await expect(confirm).not.toBeChecked();
  await review.getByLabel("Why release this source?").fill("Inspect the next narration");
  await confirm.check();
  await review.getByRole("button",{name:"Release exact recorded source",exact:true}).click();
  await expect(review.getByRole("region",{name:"Recorded and protected narration source"})).toHaveCount(0);
  await expect(review.getByText("Narration source released at revision 13.",{exact:true})).toBeVisible();
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r13");
});

test("Audio checks alignment admission before offering a measurement", async ({ page }) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const project = boot.project;
  const asset = project.assets.find(entry => entry.media_type === "audio/wav")!;
  const trackId = "00000000-0000-4000-8000-000000000618";
  project.audio.voice_tracks = [{
    id: trackId, asset_id: asset.id, label: "Synthetic approved-script take", source_sha256: asset.content_sha256!,
    sample_rate_hz: 16000, channels: 1, measured_duration: { num: "3", den: "1" },
    loudness_lufs: null, true_peak_dbfs: null,
  }];
  project.audio.active_voice_track_id = trackId;
  project.audio.transcript = [];
  const calls: string[] = [];
  await page.exposeFunction("recordAlignmentCommand", (command: string) => calls.push(command));
  await seedSyntheticProjectSelection(page, project.id);
  await page.addInitScript(boot => {
    const runtime = window as unknown as {
      recordAlignmentCommand: (command: string) => void;
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
    };
    runtime.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      if (["bootstrap", "project_projection_head", "open_project"].includes(command))
        return window.__SYNTHETIC_PROJECT_READ__(command, args, structuredClone(boot));
      if (["voice_alignment_preflight", "issue_effect_grant", "run_voice_alignment"].includes(command))
        await runtime.recordAlignmentCommand(command);
      if (command === "voice_alignment_preflight") {
        throw new Error("The authenticated native alignment runtime profile has not been admitted.");
      }
      throw new Error("Unavailable in this fixture.");
    } };
  }, boot);
  await page.goto("/");
  await page.getByRole("button", { name: "Audio", exact: true }).click();
  const panel = page.getByRole("region", { name: "Measure approved script" });
  await panel.getByRole("button", { name: "Inspect voice alignment" }).click();
  await expect(panel.getByRole("status")).toContainText("has not been admitted");
  await expect(panel.getByRole("button", { name: "Measure and save alignment" })).toHaveCount(0);
  expect(calls).toEqual(["voice_alignment_preflight"]);
});

test("an admitted alignment binds both grants and keeps a lost acknowledgement fenced", async ({ page }) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const project = boot.project;
  const asset = project.assets.find(entry => entry.media_type === "audio/wav")!;
  const take = {
    id: "00000000-0000-4000-8000-000000000618", asset_id: asset.id, label: "Synthetic approved-script take",
    source_sha256: asset.content_sha256!, sample_rate_hz: 16000, channels: 1,
    measured_duration: { num: "3", den: "1" }, loudness_lufs: null, true_peak_dbfs: null,
  };
  const script = {
    id: "00000000-0000-4000-8000-000000000619", version: 1, text: "Approved words", sha256: "a".repeat(64),
    approval: {
      id: "00000000-0000-4000-8000-000000000620",
      script_id: "00000000-0000-4000-8000-000000000619", script_version: 1, script_sha256: "a".repeat(64),
      source: { project_id: project.id, generation: project.generation, base_revision: project.revision, branch_id: project.active_branch },
      reviewer: "Fixture reviewer", reason: "Synthetic approval",
    },
    last_release: null,
  };
  project.narrative.editing = { ...emptyNarrativeEditing(), script };
  project.audio.voice_tracks = [take];
  project.audio.active_voice_track_id = take.id;
  const correctedTranscriptId = "00000000-0000-4000-8000-000000000624";
  project.audio.transcript = [{
    id: correctedTranscriptId, voice_track_id: take.id, text: "Corrected editorial transcript",
    speaker: null, start: { num: "0", den: "1" }, end: { num: "1", den: "1" },
    alignment: { kind: "manual" },
  }];
  const measurementGrant = "00000000-0000-4000-8000-000000000621";
  const saveGrant = "00000000-0000-4000-8000-000000000622";
  const receiptId = "00000000-0000-4000-8000-000000000623";
  const calls: { command: string; request: Record<string, unknown> }[] = [];
  await page.exposeFunction("recordAlignmentDispatch", (command: string, request: Record<string, unknown>) => calls.push({ command, request }));
  await seedSyntheticProjectSelection(page, project.id);
  await page.addInitScript(({ boot, take, script, measurementGrant, saveGrant, receiptId }) => {
    const runtime = window as unknown as {
      recordAlignmentDispatch: (command: string, request: Record<string, unknown>) => void;
      __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
    };
    runtime.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      if (["bootstrap", "project_projection_head", "open_project"].includes(command)) {
        const saved = localStorage.getItem("synthetic-saved-alignment");
        const snapshot = structuredClone(boot);
        if (sessionStorage.getItem("synthetic-later-revision") === "1") {
          snapshot.project.revision++;
          snapshot.project.title = "Saved title after alignment";
        }
        if (saved) {
          snapshot.project.revision++;
          snapshot.project.audio.voice_alignment_results = [{
            voice_track_id: take.id, asset_id: take.asset_id, source_sha256: take.source_sha256,
            transcript_version: script.version, transcript_text: script.text, transcript_sha256: script.sha256,
            approved_script: { script_id: script.id, approval_id: script.approval.id },
            receipt: { id: receiptId, request_id: saved }, original_revision: boot.project.revision,
            segments: [], unresolved_word_indices: [0, 1],
          }];
        }
        return window.__SYNTHETIC_PROJECT_READ__(command, args, snapshot);
      }
      const request = args?.request as Record<string, unknown>;
      if (["voice_alignment_preflight", "issue_effect_grant", "run_voice_alignment"].includes(command))
        await runtime.recordAlignmentDispatch(command, request);
      if (command === "voice_alignment_preflight") {
        const terminal = sessionStorage.getItem("synthetic-terminal");
        if (args?.recover && (terminal === "refused" || terminal === "foreign-refusal")) {
          throw {
            schema: "motionwright.voice-alignment-failure/1",
            request_id: terminal === "refused" ? request.request_id : "00000000-0000-4000-8000-000000000625",
            certainty: "not_started",
            message: "The original voice could not be staged. Measurement never started.",
          };
        }
        if (args?.recover && terminal !== "available") {
          throw new Error("The original alignment does not have a confirmed dispatch and terminal");
        }
        return {
          selection: request, voice_track_id: take.id, source_sha256: take.source_sha256,
          script_id: script.id, approval_id: script.approval.id, script_sha256: script.sha256,
          connection_identity: "b".repeat(64),
          ...(args?.recover ? { recovery_receipt: { id: receiptId, sha256: "d".repeat(64),
            ...(Number(request.revision) > boot.project.revision ? { original_revision: boot.project.revision } : {}) } }
            : { admission_sha256: "c".repeat(64) }),
        };
      }
      if (command === "issue_effect_grant") return { token: request.effect === "render_local" ? measurementGrant : saveGrant };
      if (command === "run_voice_alignment") {
        if (request.measurement_grant) throw new Error("Synthetic lost acknowledgement");
        const plan = request.expected as { selection: { request_id: string } };
        localStorage.setItem("synthetic-saved-alignment", plan.selection.request_id);
        return null;
      }
      throw new Error("Unavailable in this fixture.");
    } };
  }, { boot, take, script, measurementGrant, saveGrant, receiptId });
  await page.goto("/");
  const audio = () => page.getByRole("button", { name: "Audio", exact: true }).click();
  const panel = page.getByRole("region", { name: "Measure approved script" });
  await audio();
  await panel.getByRole("button", { name: "Inspect voice alignment" }).click();
  await expect(panel).toContainText("The saved transcript and cues will stay in use.");
  await panel.getByRole("button", { name: "Measure and save alignment" }).click();
  await expect(panel.getByRole("status")).toContainText("could not be confirmed");
  const source = calls[0].request;
  const subject = ["voice-alignment/1", source.request_id, take.id, take.source_sha256,
    script.id, script.approval.id, script.sha256, "b".repeat(64), "c".repeat(64)].join("|");
  expect(calls.map(call => call.command)).toEqual([
    "voice_alignment_preflight", "issue_effect_grant", "issue_effect_grant", "run_voice_alignment",
  ]);
  expect(calls[1].request).toMatchObject({ subject, effect: "render_local", project_id: project.id, revision: project.revision });
  expect(calls[2].request).toMatchObject({ subject, effect: "project_edit", project_id: project.id, revision: project.revision });
  expect(calls[3].request).toMatchObject({
    expected: { selection: source, voice_track_id: take.id, approval_id: script.approval.id },
    measurement_grant: measurementGrant, save_grant: saveGrant,
  });
  await page.reload();
  await audio();
  await expect(panel.getByRole("button", { name: "Measure and save alignment" })).toHaveCount(0);
  await panel.getByRole("button", { name: "Refresh alignment result" }).click();
  await expect(panel.getByRole("status")).toContainText("does not have a confirmed dispatch and terminal");
  await expect(panel.getByRole("button", { name: "Save original alignment" })).toHaveCount(0);
  expect(calls).toHaveLength(5);
  await page.evaluate(() => {
    sessionStorage.setItem("synthetic-terminal", "available");
    sessionStorage.setItem("synthetic-later-revision", "1");
  });
  await page.reload();
  await audio();
  await panel.getByRole("button", { name: "Refresh alignment result" }).click();
  await expect(panel).toContainText("Measured in r" + project.revision);
  await panel.getByRole("button", { name: "Save original alignment" }).click();
  const saved = page.getByRole("region", { name: "Saved alignment results" });
  await expect(saved).toContainText("0 of 2 words measured");
  await expect(panel.getByRole("button", { name: "Inspect voice alignment" })).toBeEnabled();
  expect(calls.map(call => call.command)).toEqual([
    "voice_alignment_preflight", "issue_effect_grant", "issue_effect_grant", "run_voice_alignment",
    "voice_alignment_preflight", "voice_alignment_preflight", "issue_effect_grant", "run_voice_alignment",
  ]);
  expect(calls[4].request).toEqual(source);
  const laterScope = { ...source, revision: project.revision + 1 };
  expect(calls[5].request).toEqual(laterScope);
  expect(calls[6].request).toMatchObject({
    effect: "project_edit", revision: project.revision + 1,
    subject: ["voice-alignment-save/1", source.request_id, take.id, take.source_sha256,
      script.id, script.approval.id, script.sha256, "b".repeat(64), receiptId, "d".repeat(64),
      String(project.revision)].join("|"),
  });
  expect(calls[7].request).not.toHaveProperty("measurement_grant");
  expect(calls[7].request).toMatchObject({
    expected: { selection: laterScope, recovery_receipt: { id: receiptId, sha256: "d".repeat(64),
      original_revision: project.revision } },
    save_grant: saveGrant,
  });
  await page.reload();
  await audio();
  await saved.locator("summary").click();
  await expect(saved).toContainText("Measured in r" + project.revision);
  await expect(saved).toContainText("Approved · UNKNOWN");
  await expect(saved).toContainText("words · UNKNOWN");
  await expect(page.getByLabel("Transcript " + correctedTranscriptId, { exact: true }))
    .toHaveValue("Corrected editorial transcript");
  expect(calls).toHaveLength(8);

  const start = calls.length;
  await panel.getByRole("button", { name: "Inspect voice alignment" }).click();
  await panel.getByRole("button", { name: "Measure and save alignment" }).click();
  await expect(panel.getByRole("status")).toContainText("could not be confirmed");
  await page.reload();
  await audio();

  await page.evaluate(() => sessionStorage.setItem("synthetic-terminal", "foreign-refusal"));
  await panel.getByRole("button", { name: "Refresh alignment result" }).click();
  await expect(panel.getByRole("status")).toHaveText("The original alignment remains unconfirmed.");
  await expect(panel.getByRole("button", { name: "Refresh alignment result" })).toBeEnabled();
  await expect(panel.getByRole("button", { name: "Inspect voice alignment" })).toHaveCount(0);

  await page.evaluate(() => sessionStorage.setItem("synthetic-terminal", "refused"));
  await panel.getByRole("button", { name: "Refresh alignment result" }).click();
  await expect(panel.getByRole("status")).toContainText("Measurement never started");
  await expect(panel.getByRole("button", { name: "Inspect voice alignment" })).toBeEnabled();
  await expect(saved).toContainText("0 of 2 words measured");
  expect(calls.slice(start).map(call => call.command)).toEqual([
    "voice_alignment_preflight", "issue_effect_grant", "issue_effect_grant", "run_voice_alignment",
    "voice_alignment_preflight", "voice_alignment_preflight",
  ]);
});
