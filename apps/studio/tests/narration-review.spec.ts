import {test,expect} from "@playwright/test";
import { fixtureBootstrap } from "../src/fixture";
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

test("reopens a saved narration comparison by its original revision", async ({page}) => {
  const boot = structuredClone(fixtureBootstrap);
  boot.native_sdk.mode = "tauri";
  const project = boot.project;
  project.revision = 11;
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
    runtime.__TAURI_INTERNALS__ = {invoke:async (command,args)=>{
      if (["bootstrap","project_projection_head","open_project"].includes(command))
        return window.__SYNTHETIC_PROJECT_READ__(command,args,structuredClone(boot));
      if (["production_runtime_status","waveform_page"].includes(command)) throw new Error("Unavailable in this fixture.");
      runtime.narrationCalls.push(command);
      const request = args?.request as Record<string,unknown> | undefined;
      const project = boot.project;
      if (request?.project_id!==project.id || request.generation!==project.generation || request.revision!==11)
        throw new Error("Unexpected project scope.");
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
  await expect(page.locator(".command-bar .revision-chip")).toHaveText("r11");
  expect(await page.evaluate(() => (window as unknown as {narrationCalls:string[]}).narrationCalls))
    .toEqual(["native_narration_take_snapshot","native_narration_replacement_impact"]);
});
