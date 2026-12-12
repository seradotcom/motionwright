import { validateVoiceCutIntervals } from "./voiceCut";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, AudioWaveform, ShieldCheck } from "./studioIcons";
import { nativeOriginalMixAudition, readOriginalVoiceCutAudition } from "./api";
import { audioReviewScope, buildAudioReviewClock, type AudioReviewActions } from "./audioReviewClock";
import { useLocalAudioElement } from "./audioReviewPlayback";
import { useVoiceCutReview } from "./useVoiceCutReview";
import { originalMixDependencyComparison, originalMixEnvelopeKeys, requireOriginalMixSfx, selectedOriginalMixCues } from "./audioRecipeContract";
import type { OriginalMixTargetsResume } from "./deliveryNavigation";
import { RecipeDraftReview, containRecipeKeyboard } from "./RecipeDraftReview";
import { parseOriginalMixSamples, savedDeliveryRecipe, silenceReleaseFields, validateDeliveryRecipe, type DeliveryRecipe } from "./deliveryRecipe";
import { useDeliveryRecipeDraft } from "./deliveryRecipeDraft";
import { ORIGINAL_MIX_SAMPLE_PEAK_GUARD_DBFS, type OriginalMixPreviewOptions } from "./nativeMixTypes";
import type { Change, Project, VoiceTrack } from "./types";
import { Button, DisclosureChevron } from "./ui";

const explain = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const wavTypes = ["audio/wav", "audio/x-wav", "audio/wave"];
const envelopeBuses = [
  {key:"voice_envelope", label:"Voice"}, {key:"music_envelope", label:"Music"}, {key:"sfx_envelope", label:"SFX"},
] as const;
const numericFields = [
  { key: "sfx_gain_db", label: "SFX gain dB", help: "−80 to 12 dB; decimals are allowed." },
  { key: "duck_attenuation_db", label: "Music duck attenuation dB", help: "0 to 30 dB; decimals are allowed." },
  { key: "duck_attack_samples", label: "Attack (samples at 48 kHz)", help: "1 to 48,000 whole samples." },
  { key: "duck_release_samples", label: "Release (samples at 48 kHz)", help: "1 to 48,000 whole samples." },
] as const;

const silenceDurationFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 5 });

function approximateSilenceDuration(value: string): string | null {
  if (!value.trim()) return null;
  try {
    const samples = parseOriginalMixSamples(value);
    return "Approx. " + silenceDurationFormat.format(samples / 48_000) + " s";
  } catch {
    return null;
  }
}

function measuredVoiceProblem(voice: VoiceTrack): string | null {
  if (voice.sample_rate_hz !== 48_000 || voice.channels !== 2) return "The delivery's measured voice must be stereo at 48 kHz for this audition.";
  try {
    const num = BigInt(voice.measured_duration.num), den = BigInt(voice.measured_duration.den);
    if (den <= 0n || num <= 0n || (num * 48_000n) % den !== 0n) return "The delivery voice duration must resolve to exact 48-kHz samples.";
    const samples = num * 48_000n / den;
    if (samples < 48_000n || samples > 720_000n) return "The local original PCM audition supports measured takes from 1 to 15 seconds.";
  } catch { return "The delivery voice has no valid measured duration for an original PCM audition."; }
  return null;
}

export default function NativeOriginalMixReview({
  project, desktopMode, commit, audioReview, initiallyExpanded = false, focusProfileId, onProfileFocused,
  onOpenOutputTargets, outputTargetsResume,
}: {
  project: Project;
  desktopMode: boolean;
  commit: (change: Change) => Promise<Project>;
  audioReview?: AudioReviewActions;
  initiallyExpanded?: boolean;
  focusProfileId?: string;
  onProfileFocused?: () => void;
  onOpenOutputTargets?: (profileId: string) => void;
  outputTargetsResume?: OriginalMixTargetsResume;
}) {
  const player = useLocalAudioElement();
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const panelId = useId();
  const silenceReleaseHelpId = panelId + "-silence-release-help";
  const [profileId, setProfileId] = useState(() => project.deliverables.find(profile =>
    savedDeliveryRecipe(project, profile.id)?.original_mix || savedDeliveryRecipe(project, profile.id)?.voice_only_cut_sha256)?.id ?? project.deliverables[0]?.id ?? "");
  const requestedProfileId = outputTargetsResume?.profileId ?? focusProfileId;
  const requestedProfile = project.deliverables.find(profile => profile.id === requestedProfileId);
  const selectedProfile = requestedProfile ?? project.deliverables.find(profile => profile.id === profileId)
    ?? project.deliverables[0] ?? null;
  const musicField = useRef<HTMLSpanElement>(null);
  const outputTargetsButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!requestedProfile) return;
    setProfileId(requestedProfile.id);
    setExpanded(true);
    if (outputTargetsResume) {
      const button = outputTargetsButton.current;
      button?.scrollIntoView({ block: "center", inline: "nearest" });
      button?.focus({ preventScroll: true });
      outputTargetsResume.onResumed();
    } else {
      musicField.current?.focus();
      onProfileFocused?.();
    }
  }, [requestedProfile, onProfileFocused, outputTargetsResume]);
  const mixDraft = useDeliveryRecipeDraft(project, selectedProfile?.id ?? "", "mix", commit);
  const recipe = selectedProfile ? savedDeliveryRecipe(project, selectedProfile.id) : null;
  const savedMix = recipe?.original_mix ?? null;
  const voiceOnly = !savedMix && recipe?.voice_only_cut_sha256 !== undefined;
  const voiceCut = useVoiceCutReview(project, selectedProfile);
  const sourceAudio = useMemo(() => project.assets.filter(asset =>
    wavTypes.includes(asset.media_type) && /^[a-f0-9]{64}$/.test(asset.content_sha256 ?? "")), [project.assets]);
  const selectedVoice = project.audio.voice_tracks.find(track => track.id === selectedProfile?.voice_track_id);
  const voiceAsset = selectedVoice ? project.assets.find(asset => asset.id === selectedVoice.asset_id) : undefined;
  const selectableSources = sourceAudio.filter(asset => asset.id !== selectedVoice?.asset_id);
  const [attestedScope, setAttestedScope] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [audition, setAudition] = useState<{ scope: string; url: string; wav: Blob } | null>(null);
  // A real decoded PCM is available before WebKit builds media controls.
  // Defer their subtree until the user actually asks to listen.
  const [playbackEnabled, setPlaybackEnabled] = useState(false);
  const auditionButton = useRef<HTMLButtonElement>(null);
  const enablePlaybackButton = useRef<HTMLButtonElement>(null);
  const focusPlayback = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const serial = useRef(0);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const draftBlocksAudition = mixDraft.dirty || mixDraft.awaiting || mixDraft.pending
    || mixDraft.conflicts.length > 0 || mixDraft.recoveryBlocked || mixDraft.sourceBehind;
  const scope = JSON.stringify([project.id, project.generation, project.active_branch, project.revision,
    selectedProfile?.id, selectedVoice?.id, savedMix, recipe?.voice_only_cut_sha256, project.audio.mix,
    mixDraft.values, draftBlocksAudition]);
  const liveScope = useRef(scope);
  liveScope.current = scope;
  const selfAttested = attestedScope === scope;
  const currentAudition = audition?.scope === scope ? audition : null;
  useLayoutEffect(() => {
    if (currentAudition && document.activeElement === auditionButton.current) {
      enablePlaybackButton.current?.focus();
    }
  }, [currentAudition]);
  useLayoutEffect(() => {
    if (playbackEnabled && focusPlayback.current) {
      focusPlayback.current = false;
      player.element.current?.focus();
    }
  }, [playbackEnabled, player.element]);
  const fields = Object.fromEntries([
    ["enabled", "Enable original mix recipe"],
    ["music_asset_id", "Original music asset"],
    ["music_source_start_sample", "Music source start sample"],
    ["voice_cut_sha256", "Reviewed original voice cut binding"],
    ["sfx_asset_id", "Original SFX asset"],
    ["silence_fade_samples", "Fade (samples)"],
    ["silence_hold_samples", "Silence at end (samples)"],
    ...numericFields.map(field => [field.key, field.label]),
    ...envelopeBuses.flatMap(bus => [
      [bus.key + ":muted", "Mute " + bus.label.toLowerCase() + " bus"],
      [bus.key + ":fade_in_samples", bus.label + " fade-in samples"],
      [bus.key + ":fade_out_samples", bus.label + " fade-out samples"],
    ]),
  ].map(([key, label]) => [key, { label, controlId: "mix-" + selectedProfile?.id + "-" + key.replaceAll(":", "-") }]));

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; serial.current++; };
  }, []);
  useEffect(() => () => { if (audition) URL.revokeObjectURL(audition.url); }, [audition]);
  useEffect(() => {
    serial.current++;
    setAudition(null);
    setPlaybackEnabled(false);
    setError(null);
    setAttestedScope(null);
  }, [scope]);

  const linked = audioReview?.active?.kind === "mix" && audioReview.active.sourceId === selectedProfile?.id;
  const invalidateAudition = () => {
    if(selectedProfile) audioReview?.invalidate({kind:"mix",sourceId:selectedProfile.id});
    serial.current++;
    setAudition(null);
    setPlaybackEnabled(false);
    setError(null);
    setAttestedScope(null);
  };
  const setField = (field: string, value: string) => {
    invalidateAudition();
    mixDraft.set(field, value);
  };

  const blockers: string[] = [];
  if (!desktopMode) blockers.push("Local PCM audition requires the desktop native service. Recipe authoring and saving are available here.");
  if (!selectedProfile) blockers.push("Create a delivery profile before saving or auditioning an original mix recipe.");
  if (draftBlocksAudition) blockers.push("Save or resolve the pending original mix recipe before auditioning; playback uses only saved values.");
  if (!savedMix && !voiceOnly) blockers.push("Save an enabled original mix recipe or reviewed voice-only cut for this profile before auditioning.");
  if (selectedProfile && (selectedProfile.audio_sample_rate_hz !== 48_000 || (savedMix && !["en", "es", "de", "en-US", "es-MX", "es-ES", "de-DE"].includes(selectedProfile.language)))) {
    blockers.push("This local audition supports saved 48-kHz delivery profiles with language en, es, de, en-US, es-MX, es-ES or de-DE.");
  }
  if (selectedProfile && recipe) {
    try { validateDeliveryRecipe(project, selectedProfile.id, recipe); }
    catch (failure) { blockers.push("The saved recipe needs correction: " + explain(failure)); }
  }
  if (!selectedProfile?.voice_track_id) blockers.push("Explicitly bind this delivery profile to a measured voice take before auditioning.");
  else if (!selectedVoice) blockers.push("The saved delivery voice is no longer available.");
  else {
    const voiceProblem = measuredVoiceProblem(selectedVoice);
    if (voiceProblem) blockers.push(voiceProblem);
    if (!voiceAsset || !wavTypes.includes(voiceAsset.media_type)
        || !/^[a-f0-9]{64}$/.test(voiceAsset.content_sha256 ?? "")
        || voiceAsset.content_sha256 !== selectedVoice.source_sha256) {
      blockers.push("The delivery's measured voice must still reference its exact imported WAV digest.");
    }
    const voiceSegments = project.audio.transcript.filter(segment => segment.voice_track_id === selectedVoice.id);
    if (savedMix && (voiceSegments.length === 0 || voiceSegments.some(segment => segment.alignment.kind !== "manual"
        && !(segment.alignment.kind === "measured" && segment.alignment.source_sha256 === selectedVoice.source_sha256
          && (segment.alignment.confidence_millis ?? 0) >= 800)))) {
      blockers.push("Music ducking requires every transcript interval for the delivery voice to have manually aligned or high-confidence source-bound measured timing.");
    }
  }
  if (savedMix) {
    if (voiceCut.montage && (!voiceCut.digest || savedMix.voice_cut_sha256 !== voiceCut.digest))
      blockers.push(voiceCut.error ?? "Review and save the exact original voice cut binding before playback.");
    if (voiceCut.cut && selectedProfile) {
      try { validateVoiceCutIntervals(project, selectedProfile, voiceCut.cut); }
      catch (failure) { blockers.push(explain(failure)); }
    }
    if (!voiceCut.montage && savedMix.voice_cut_sha256 !== undefined)
      blockers.push("Saved voice cut binding is stale; clear it before playback.");
    if (!savedMix.music_asset_id) blockers.push("The saved recipe needs an original music source.");
    if (!sourceAudio.some(asset => asset.id === savedMix.music_asset_id)
        || (savedMix.sfx_asset_id !== null && !sourceAudio.some(asset => asset.id === savedMix.sfx_asset_id))) {
      blockers.push("Saved music and any imported SFX base must be current imported WAV assets with content hashes.");
    }
    if (savedMix.music_asset_id === selectedVoice?.asset_id
        || (savedMix.sfx_asset_id !== null && (savedMix.music_asset_id === savedMix.sfx_asset_id
          || savedMix.sfx_asset_id === selectedVoice?.asset_id))) {
      blockers.push("Voice, music and an imported SFX base require distinct original source assets.");
    }
    if (selectedProfile) {
      try { requireOriginalMixSfx(project, selectedProfile.id, savedMix); }
      catch (failure) { blockers.push(explain(failure)); }
    }
  }
  if (voiceOnly && selectedProfile) {
    if (!voiceCut.montage || !voiceCut.digest || recipe?.voice_only_cut_sha256 !== voiceCut.digest)
      blockers.push(voiceCut.error ?? "Review and save the exact voice-only cut binding before playback.");
    if (project.audio.mix.voice_gain_db !== 0 || project.audio.mix.target_lufs !== null
      || project.audio.mix.target_true_peak_dbfs !== null)
      blockers.push("Voice-only cut cannot discard authored voice gain or global mastering targets.");
    try {
      if (selectedOriginalMixCues(project, selectedProfile.id).length)
        blockers.push("Voice-only cut cannot discard selected authored SFX. Save an original mix instead.");
    } catch (failure) { blockers.push(explain(failure)); }
  }
  const auditionBlocked = blockers.length > 0 || !selfAttested;
  const eligible = !auditionBlocked && !working;
  const inputsDisabled = !selectedProfile || mixDraft.locked || mixDraft.sourceBehind;

  const preview = async () => {
    if (!eligible || inFlight.current || !selectedProfile || (!voiceOnly && !savedMix?.music_asset_id)) return;
    const options: OriginalMixPreviewOptions | null = savedMix?.music_asset_id ? {
      deliverable_profile_id: selectedProfile.id,
      music_asset_id: savedMix.music_asset_id,
      sfx_asset_id: savedMix.sfx_asset_id,
      sfx_gain_db: savedMix.sfx_gain_db,
      duck_attenuation_db: savedMix.duck_attenuation_db,
      duck_attack_samples: savedMix.duck_attack_samples,
      duck_release_samples: savedMix.duck_release_samples,
      owner_attests_preview_rights: true,
    } : null;
    const ticket = ++serial.current, originalScope = scope;
    inFlight.current = true;
    setWorking(true);
    setError(null);
    setPlaybackEnabled(false);
    setAudition(null);
    try {
      const wav = voiceOnly
        ? await readOriginalVoiceCutAudition(project, selectedProfile.id, selfAttested)
        : await nativeOriginalMixAudition(project, options!);
      if (!mounted.current || ticket !== serial.current || liveScope.current !== originalScope) return;
      const owned = new Uint8Array(wav.length);
      owned.set(wav);
      const verifiedWav = new Blob([owned.buffer], { type: "audio/wav" });
      setAudition({ scope: originalScope, url: URL.createObjectURL(verifiedWav), wav: verifiedWav });
    } catch (failure) {
      if (mounted.current && ticket === serial.current && liveScope.current === originalScope) setError(explain(failure));
    } finally {
      inFlight.current = false;
      if (mounted.current) setWorking(false);
    }
  };

  let reviewProblem: string | null = null;
  try { buildAudioReviewClock(project,{kind:"mix",sourceId:selectedProfile?.id??""}); }
  catch(reason) { reviewProblem = explain(reason); }

  const draftSourceStatus = `Draft source bindings: music ${mixDraft.values.music_asset_id || "none"}; SFX ${mixDraft.values.sfx_asset_id || "none"}.`;
  return <section className="audio-editor-section" aria-label="Original three-bus native PCM audition" onKeyDown={containRecipeKeyboard}>
    <Button className="button button-secondary" aria-expanded={expanded || Boolean(requestedProfile)}
      aria-controls={panelId} onClick={() => { player.pause(); setPlaybackEnabled(false); setExpanded(value => !value); }}>
      <AudioWaveform size={15} aria-hidden="true" /> Edit original source mix
    </Button>
    <div id={panelId} hidden={!expanded && !requestedProfile}>
    <p className="production-help">Set up voice, music and effects for this output profile. Save the recipe before auditioning.</p>
    <details className="original-mix-source-help">
      <summary><DisclosureChevron />Source requirements</summary>
      <ul className="production-help">
        <li>Use the original stereo 48 kHz voice. A saved voice cut selects the original scene ranges.</li>
        <li>Choose a music start sample to use part of a longer WAV.</li>
        <li>Match any imported effects bed to the cut. Authored effects follow the saved scene timing.</li>
      </ul>
    </details>
    <label className="production-field"><span>Delivery language / profile</span>
      <select aria-label="Delivery language / profile" value={selectedProfile?.id ?? ""} disabled={project.deliverables.length === 0}
        onChange={event => { setProfileId(event.target.value); invalidateAudition(); }}>
        {project.deliverables.length === 0 && <option value="">No delivery profile</option>}
        {project.deliverables.map(profile => <option key={profile.id} value={profile.id}>{profile.name}, {profile.language}</option>)}
      </select>
    </label>
    <label className="production-check">
      <input id={fields.enabled.controlId} type="checkbox" checked={mixDraft.values.enabled === "true"}
        disabled={inputsDisabled} onChange={event => setField("enabled", String(event.target.checked))} />
      Enable original mix recipe
    </label>
    <p className="production-help">Leave the mix disabled to save and audition only the reviewed original narration cut, without music or SFX.</p>
    {(voiceCut.montage || mixDraft.values.voice_cut_sha256) && <section aria-label="Original voice cut review" className="production-notice">
      <strong>Conform original narration to saved cut</strong>
      <p className="production-help">The original WAV is never modified. Review the exact ordered source samples (exclusive ends) and output offsets; no stretch, pad or inferred word cut.</p>
      {voiceCut.error && <p role="status">{voiceCut.error}</p>}
      {voiceCut.cut && <>
        <p>{voiceCut.cut.sourceFrames} source samples to {voiceCut.cut.outputFrames} output samples at 48 kHz.</p>
        <table><thead><tr><th>Scene</th><th>Source samples</th><th>Output start</th></tr></thead>
          <tbody>{voiceCut.cut.spans.map(span => <tr key={span.sceneId}>
            <td>{project.scenes.find(scene => scene.id === span.sceneId)?.name ?? span.sceneId}</td>
            <td>{span.sourceStart} to {span.sourceEnd}</td><td>{span.outputStart}</td>
          </tr>)}</tbody></table>
        <p role="status">{voiceCut.digest && mixDraft.values.voice_cut_sha256 === voiceCut.digest
          ? "Exact cut binding selected." : "Review required; the current cut is not bound."}</p>
        <Button className="button button-secondary" disabled={inputsDisabled || !voiceCut.digest}
          onClick={() => {if (voiceCut.digest) setField("voice_cut_sha256", voiceCut.digest);}}>Bind reviewed original voice cut</Button>
      </>}
      {mixDraft.values.voice_cut_sha256 && <Button className="button button-secondary" disabled={inputsDisabled}
        onClick={() => setField("voice_cut_sha256", "")}>Clear original voice cut binding</Button>}
    </section>}
    {([
      ["music_asset_id", "Original music asset", "Select imported WAV music"],
      ["sfx_asset_id", "Original SFX asset", "No imported base; use authored cues in this cut"],
    ] as const).map(([key, label, placeholder]) => <label key={key} className="production-field">
      <span ref={key === "music_asset_id" ? musicField : undefined} tabIndex={key==="music_asset_id"?-1:undefined}
        data-craft-audio-target={key==="music_asset_id"?"music-source":undefined}>{label}</span>
      <select id={fields[key].controlId} aria-label={label} value={mixDraft.values[key] ?? ""} disabled={inputsDisabled}
        onChange={event => setField(key, event.target.value)}>
        <option value="">{placeholder}</option>
        {mixDraft.values[key] && !selectableSources.some(asset => asset.id === mixDraft.values[key]) && <option value={mixDraft.values[key]}>Unavailable for this audition, {mixDraft.values[key]}</option>}
        {selectableSources.map(asset => <option key={asset.id} value={asset.id}>{asset.name}, sha256:{asset.content_sha256?.slice(0, 10)}</option>)}
      </select>
    </label>)}
    <label className="production-field">
      <span>Music source start sample</span>
      <input id={fields.music_source_start_sample.controlId} aria-label="Music source start sample"
        type="text" inputMode="numeric" maxLength={128} placeholder="Whole original source"
        value={mixDraft.values.music_source_start_sample ?? ""} disabled={inputsDisabled || mixDraft.values.enabled !== "true"}
        aria-invalid={mixDraft.conflicts.includes("music_source_start_sample")}
        aria-describedby={fields.music_source_start_sample.controlId + "-help"}
        onChange={event => setField("music_source_start_sample", event.target.value)} />
      <small id={fields.music_source_start_sample.controlId + "-help"}>Blank uses the complete original music file. Zero or a positive integer selects the exact 48 kHz sample at which the full saved cut begins (48,000 = 1 second). Only 1:1 playback is supported; no repeat, pad or time stretch. Actual source length is checked when preparing PCM. A different music asset needs an explicit new window decision.</small>
    </label>
    {savedMix?.music_source_start_sample !== undefined && <p className="production-help" aria-label="Saved music source window">
      Saved music starts at source sample {savedMix.music_source_start_sample}. Its end is the exclusive start plus the exact full-cut sample count. No source bytes have been changed.
    </p>}
    <p className="production-help" role="status" aria-label={draftSourceStatus}>
      {draftSourceStatus}
    </p>
    {selectedProfile && <p className="production-help">Authored SFX cues in this cut: {(() => {
      try { return selectedOriginalMixCues(project, selectedProfile.id).length; }
      catch { return "unavailable"; }
    })()}. Cues in other cuts are retained.</p>}
    <div className="delivery-field-grid">
      {numericFields.map(field => <label className="production-field" key={field.key}>
        <span>{field.label}</span>
        <input id={fields[field.key].controlId} aria-label={field.label} type="text" inputMode="decimal" maxLength={128}
          aria-describedby={fields[field.key].controlId + "-help"} value={mixDraft.values[field.key] ?? ""}
          disabled={inputsDisabled} onChange={event => setField(field.key, event.target.value)} />
        <small id={fields[field.key].controlId + "-help"} className="production-help">{field.help} Input is retained up to 128 characters.</small>
      </label>)}
    </div>
    <section aria-label="Original mix bus automation">
      <h4>Voice, music and SFX automation</h4>
      <p className="production-help">Set mute and linear fades for each bus in the selected delivery cut.
        Fade lengths use exact 48-kHz samples: 48,000 samples is one second. Zero disables a fade.
        The two fades must fit without overlap. A muted voice does not duck the music.</p>
      {envelopeBuses.map(bus => <section key={bus.key} className="production-notice" aria-label={bus.label + " bus automation"}>
        <strong>{bus.label} bus</strong>
        <label className="production-check">
          <input id={fields[bus.key + ":muted"].controlId} type="checkbox"
            checked={mixDraft.values[bus.key + ":muted"] === "true"}
            disabled={inputsDisabled || mixDraft.values.enabled !== "true"}
            onChange={event => setField(bus.key + ":muted", String(event.target.checked))} />
          {fields[bus.key + ":muted"].label}
        </label>
        <div className="delivery-field-grid">
          {(["fade_in_samples", "fade_out_samples"] as const).map(property => {
            const key = bus.key + ":" + property, field = fields[key];
            return <label key={key} className="production-field">
              <span>{field.label}</span>
              <input id={field.controlId} aria-label={field.label} type="text" inputMode="numeric" maxLength={128}
                aria-invalid={mixDraft.conflicts.includes(key)}
                value={mixDraft.values[key] ?? "0"} disabled={inputsDisabled || mixDraft.values.enabled !== "true"}
                onChange={event => setField(key, event.target.value)} />
            </label>;
          })}
        </div>
      </section>)}
    </section>
    <section aria-label="Original mix silence release">
      <h4 tabIndex={-1} data-craft-audio-target="silence-release">Fade to silence</h4>
      <p id={silenceReleaseHelpId} className="production-help">
        Enter both sample counts (48,000 per second), or clear both to remove the fade and silent tail. Start the fade after the last reviewed narration.
      </p>
      <div className="original-mix-release-fields">
        {silenceReleaseFields.map(key => {
          const field = fields[key];
          const value = mixDraft.values[key] ?? "";
          const duration = approximateSilenceDuration(value);
          const durationId = field.controlId + "-duration";
          return <label className="production-field" key={key}>
            <span>{field.label}</span>
            <input id={field.controlId} aria-label={field.label} type="text" inputMode="numeric" maxLength={128}
              value={value} aria-invalid={mixDraft.conflicts.includes(key)}
              aria-describedby={duration ? silenceReleaseHelpId + " " + durationId : silenceReleaseHelpId}
              disabled={inputsDisabled || mixDraft.values.enabled !== "true"}
              onChange={event => setField(key, event.target.value)} />
            {duration && <small id={durationId} className="production-help">{duration}</small>}
          </label>;
        })}
      </div>
      {savedMix?.silence_release&&<p className="production-help" aria-label="Saved silence release">
        Saved master release: fade {savedMix.silence_release.fade_samples} samples, then {savedMix.silence_release.silence_samples} silent samples at the end of the original cut.
      </p>}
      <details className="original-mix-source-help">
        <summary><DisclosureChevron />How silence is verified</summary>
        <p className="production-help">The fade applies to all three buses within the saved cut and preserves the source timing and cut length.
          PCM verification confirms digital silence in the original mix. Review the encoded output and narration intelligibility separately.</p>
      </details>
    </section>
    {savedMix && originalMixEnvelopeKeys.some(key => savedMix[key]) && <section aria-label="Saved bus envelopes">
      <h4>Saved bus envelopes</h4>
      <p className="production-help">These are the saved decisions used by audition and production. Editing the controls above keeps them pending until Save original mix recipe confirms the complete change.</p>
      <ul className="production-help">{originalMixEnvelopeKeys.map(key => {
        const envelope = savedMix[key];
        return envelope ? <li key={key}>{key.replace("_envelope", "")}: {envelope.muted ? "muted" : "audible"}; fade in {envelope.fade_in_samples} samples; fade out {envelope.fade_out_samples} samples.</li> : null;
      })}</ul>
    </section>}
    {(onOpenOutputTargets && selectedProfile || recipe?.audio_targets) && <div className="original-mix-output-targets">
      {selectedProfile && onOpenOutputTargets && <Button ref={outputTargetsButton}
        className="button" onClick={() => onOpenOutputTargets(selectedProfile.id)}>
        Review output audio targets <ArrowUpRight size={14} aria-hidden="true" />
      </Button>}
      {recipe?.audio_targets && <dl aria-label="Saved delivery audio targets">
        {recipe.audio_targets.target_lufs !== null && <div>
          <dt>Saved loudness target</dt><dd>{recipe.audio_targets.target_lufs} LUFS</dd>
        </div>}
        {recipe.audio_targets.target_true_peak_dbtp !== null && <div>
          <dt>Saved peak ceiling</dt><dd>{recipe.audio_targets.target_true_peak_dbtp} dBTP</dd>
        </div>}
      </dl>}
    </div>}
    {selectedProfile && mixDraft.proposedRecipe && <OriginalMixDependencyReview project={project}
      profileId={selectedProfile.id} saved={recipe} draft={mixDraft.proposedRecipe}/>}
    <RecipeDraftReview controller={mixDraft} title="Original mix" revision={project.revision} fields={fields}
      saveLabel="Save original mix recipe" clearLabel="Clear saved original mix recipe" hasSavedGroup={savedMix !== null || voiceOnly}
      blockedReason={!selectedProfile ? "Create a delivery profile before saving these inputs."
        : working ? "Wait for the current local audition before saving a recipe change." : null} />
    <div className="portable-plan" aria-label="Saved global mix and audition policy"
      style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 150px), 1fr))" }}>
      <div><span>Saved voice gain</span><strong>{project.audio.mix.voice_gain_db} dB</strong></div>
      <div><span>Saved music gain</span><strong>{project.audio.mix.music_gain_db} dB</strong></div>
      <div><span>Sample peak guard policy</span><strong>{voiceOnly ? "Not applied to voice-only source" : ORIGINAL_MIX_SAMPLE_PEAK_GUARD_DBFS + " dBFS (fixed)"}</strong></div>
    </div>
    <p className="production-help">{voiceOnly
      ? "Audition the original PCM16 ranges from the saved voice cut."
      : selectedVoice && <>Audition the output profile with <strong>{selectedVoice.label}</strong> and its saved mix.</>}</p>
    {blockers.length > 0 && <section aria-label="Original mix audition requirements">
      <ul className="production-help">{blockers.map(reason => <li key={reason}>{reason}</li>)}</ul>
    </section>}
    <label className="production-check original-mix-permission">
      <input type="checkbox" checked={selfAttested} disabled={blockers.length > 0 || working}
        onChange={event => {
          if(selectedProfile) audioReview?.invalidate({kind:"mix",sourceId:selectedProfile.id});
          serial.current++;
          setAudition(null);
          setPlaybackEnabled(false);
          setError(null);
          setAttestedScope(event.target.checked ? scope : null);
        }} />
      I have permission to audition these exact sources locally. This is not an independently verified rights grant.
    </label>
    <p className="production-help">Confirm again when the recipe, sources or profile change, or when you reopen the workspace.</p>
    {error && <p className="portable-message error" role="alert">{error}</p>}
    <Button variant="primary" ref={auditionButton} className="button button-primary original-mix-audition-action"
      disabled={auditionBlocked} aria-disabled={working || undefined}
      onClick={() => void preview()}><ShieldCheck size={14} aria-hidden="true" />
      {currentAudition ? "Create local original PCM audition again" : "Create local original PCM audition"}
    </Button>
    <p className={working ? "production-help" : "sr-only"} role="status" aria-label="Original mix audition">
      {working && "Preparing audio from the saved sources…"}
    </p>
    {currentAudition && <div aria-label="Unmastered original PCM preview" className="audio-narration-source-evidence">
      <strong>Local PCM preview at 48 kHz</strong>
      {!linked && (playbackEnabled
        ? <audio controls preload="none" src={currentAudition.url} tabIndex={0}
            aria-label="Original mix playback" ref={player.bind} onPlay={player.claim} />
        : <Button ref={enablePlaybackButton} className="button button-secondary"
            aria-label="Enable local original PCM playback controls"
            onClick={event => {
              focusPlayback.current = document.activeElement === event.currentTarget;
              setPlaybackEnabled(true);
            }}>
            Enable playback controls
          </Button>)}
      {audioReview&&<div>
        <Button className="button button-secondary audio-linked-review-action" disabled={!linked && !!reviewProblem}
          onClick={event => {
            if (linked) { audioReview.focus?.(); return; }
            if (!currentAudition || !selectedProfile || reviewProblem) return;
            player.pause();
            audioReview.open({ kind: "mix", sourceId: selectedProfile.id, scope: audioReviewScope(project),
              label: selectedProfile.name + (voiceOnly ? " voice-only cut" : " original mix"),
              wav: currentAudition.wav }, event.currentTarget);
          }}>
          {linked ? "Go to timeline audio review"
            : voiceOnly ? "Review saved voice cut on project timeline" : "Review saved mix on project timeline"}
        </Button>
        {reviewProblem&&<p role="status" className="production-help">{reviewProblem}</p>}
      </div>}
      <p>{voiceOnly ? "Original voice ranges and sample clock verified." : "Source audio, sample clock and peak guard verified."} Loudness, true peak and editorial approval require separate review.</p>
    </div>}
    </div>
  </section>;
}

function OriginalMixDependencyReview({ project, profileId, saved, draft }: {
  project: Project; profileId: string; saved: DeliveryRecipe | null; draft: DeliveryRecipe;
}) {
  try {
    const { source, before, after } = originalMixDependencyComparison(project, profileId, saved, draft);
    type Side = typeof before;
    const assetLabel = (asset: NonNullable<Side["sfxBase"]>) => <>{asset.name} <code data-studio-tooltip={asset.id} style={{ overflowWrap: "anywhere" }}>{asset.sha256 ?? "Digest unavailable"}</code></>;
    const rows = [
      { label: "Audio route", value: (side: Side) => ({ disabled: "Disabled", voice_only: "Original narration cut", mix: "Original three-bus mix" })[side.mode] },
      { label: "Original voice", value: (side: Side) => side.voice && <>{side.voice.asset ? assetLabel(side.voice.asset) : "Asset unavailable"}
        <br/>Track <code>{side.voice.trackId}</code>{side.voice.cutSha256 && <><br/>Cut <code>{side.voice.cutSha256}</code></>}</> },
      { label: "Original music", value: (side: Side) => side.music && <>{assetLabel(side.music.asset)}<br/>
        {side.music.sourceSamples ? `Source [${side.music.sourceSamples.start}, ${side.music.sourceSamples.endExclusive})` : "Whole original source"}</> },
      { label: "Original SFX base", value: (side: Side) => side.sfxBase && assetLabel(side.sfxBase) },
      { label: "Selected SFX cues", value: (side: Side) => side.sfxCues.length ? <ul>{side.sfxCues.map(cue => <li key={cue.id}>
        {cue.event}, {project.scenes.find(scene => scene.id === cue.sceneId)?.name ?? cue.sceneId}
        <details><summary><DisclosureChevron />Source and cue identity</summary><code>{cue.sourceSha256}</code>
          <div>Asset <code>{cue.assetId}</code></div><div>Cue <code>{cue.id}</code></div>
        </details>
      </li>)}</ul> : null },
      { label: "Output silence release", value: (side: Side) => side.silenceRelease &&
        `Fade [${side.silenceRelease.fadeStart}, ${side.silenceRelease.silenceStart}), silence [${side.silenceRelease.silenceStart}, ${side.silenceRelease.endExclusive})` },
    ];
    return <section aria-label="Original mix dependency comparison">
      <h3>Compare audio dependencies</h3>
      <p className="production-help">Saved revision {source.revision}, {source.sceneIds.length} selected scenes, output [0, {source.outputSamples}) at 48 kHz.
        Ends are exclusive. Native audition verifies the actual source bytes.</p>
      <table>
        <thead><tr><th scope="col">Dependency</th><th scope="col">Saved</th><th scope="col">Proposed</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.label}><th scope="row">{row.label}</th><td>{row.value(before) ?? "None"}</td><td>{row.value(after) ?? "None"}</td></tr>)}</tbody>
      </table>
    </section>;
  } catch (reason) {
    return <p role="status" className="production-help">{explain(reason)}</p>;
  }
}
