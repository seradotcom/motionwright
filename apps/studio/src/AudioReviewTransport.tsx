import { useEffect, useMemo, useRef, useState } from "react";
import { seconds, type Project, type RationalTime } from "./types";
import { audioMediaToProject, audioReviewScope, buildAudioReviewClock, projectToAudioMedia,
  type AudioReviewClock, type AudioReviewRequest } from "./audioReviewClock";
import { useLocalAudioElement } from "./audioReviewPlayback";
import { sliceVoiceReviewWav } from "./voiceAudition";
import "./audio-review.css";

type Props = { project: Project; request: AudioReviewRequest; playhead: number;
  exactPlayhead: RationalTime | null; editorialPlaying: boolean;
  editorialSeekSequence: number;
  onSeek: (seconds: number, origin: "editorial" | "native-audio", at: RationalTime) => void;
  onClose: () => void };
export default function AudioReviewTransport(props: Props) {
  const inspection = useMemo(() => {
    try {
      if (props.request.scope !== audioReviewScope(props.project))
        throw new Error("Audio review stopped because the saved project or source revision changed. Load the current source again.");
      if (!(props.request.wav instanceof Blob) || !props.request.wav.size || props.request.wav.size > 16 * 1024 * 1024
          || props.request.wav.type !== "audio/wav") throw new Error("The verified local WAV is unavailable.");
      return { clock: buildAudioReviewClock(props.project, props.request), error: null };
    } catch (reason) { return { clock: null, error: reason instanceof Error ? reason.message : String(reason) }; }
  }, [props.project, props.request]);
  return inspection.clock ? <MappedAudioReview {...props} clock={inspection.clock}/>
    : <section className="audio-review-transport" aria-label="Timeline audio review">
        <p className="production-error" role="alert">{inspection.error}</p>
        <button className="button compact" onClick={props.onClose}>Close timeline audio review</button>
      </section>;
}

function MappedAudioReview({
  project, request, clock, playhead, exactPlayhead, editorialPlaying, editorialSeekSequence, onSeek, onClose,
}: Props & { clock: AudioReviewClock }) {
  const [url, setUrl] = useState<string | undefined>();
  const player = useLocalAudioElement();
  const { ownsPlayback, pause: releasePlayback } = player;
  const handledEditorialSeek = useRef(editorialSeekSequence);
  const [ready, setReady] = useState(false), readyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const frame = useRef<number | null>(null), lastEmitted = useRef<RationalTime | null>(null);
  const suppressPauseSample = useRef(false), editorSeek = useRef<number | null>(null);
  const live = useRef({ playhead, exactPlayhead, onSeek, clock });
  live.current = { playhead, exactPlayhead, onSeek, clock };
  const inside = projectToAudioMedia(clock, playhead, exactPlayhead) !== null;
  const stopFrame = () => { if (frame.current !== null) cancelAnimationFrame(frame.current); frame.current = null; };
  const publish = () => {
    const element = player.element.current;
    if (!element || !readyRef.current) return;
    const mapped = audioMediaToProject(live.current.clock, element.currentTime);
    if (mapped === null) {
      element.pause(); stopFrame(); setError("The media clock is outside the saved audio range. Playback stopped.");
      return;
    }
    const last = lastEmitted.current;
    if (last?.num !== mapped.num || last.den !== mapped.den) {
      lastEmitted.current = mapped;
      live.current.onSeek(seconds(mapped), "native-audio", mapped);
    }
  };
  const tick = () => {
    const element = player.element.current;
    // A frame queued before ownership changes can run before the pause event.
    if (!element || element.paused || element.ended || !ownsPlayback()) {
      frame.current = null;
      return;
    }
    publish();
    if (!element.paused && !element.ended) frame.current = requestAnimationFrame(tick);
    else frame.current = null;
  };
  useEffect(() => {
    if (!clock.wavSlice) {
      const next = URL.createObjectURL(request.wav); setUrl(next);
      return () => { stopFrame(); URL.revokeObjectURL(next); };
    }
    let active = true, next: string | undefined;
    setUrl(undefined);
    void sliceVoiceReviewWav(request.wav, clock).then(blob => {
      if (active) { next = URL.createObjectURL(blob); setUrl(next); }
    }).catch(reason => {
      if (active) setError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => { active = false; stopFrame(); if (next) URL.revokeObjectURL(next); };
  }, [request.wav, clock]); // media ref cleanup pauses before the verified bytes are released
  useEffect(() => {
    const element = player.element.current;
    if (!element) return;
    const editorialSeek = handledEditorialSeek.current !== editorialSeekSequence;
    handledEditorialSeek.current = editorialSeekSequence;
    if (editorialPlaying) {
      suppressPauseSample.current = true; releasePlayback(); stopFrame();
      setNotice("Audio paused while the design preview is playing.");
      return;
    }
    // A queued playhead sample is passive while this decoder owns playback.
    if (!editorialSeek && (ownsPlayback() || (element.seeking
      && (editorSeek.current === null || Math.abs(element.currentTime - editorSeek.current) >= .5 / clock.sampleRate)))) return;
    suppressPauseSample.current = true; releasePlayback(); stopFrame();
    if (!readyRef.current) return;
    const next = projectToAudioMedia(clock, playhead, exactPlayhead);
    if (next === null) {
      setNotice("The project playhead is outside this reviewed audio range. Seek to an included scene or the audio start.");
      return;
    }
    if (Math.abs(element.currentTime - next) > .5 / clock.sampleRate) {
      editorSeek.current = next; element.currentTime = next;
    }
    lastEmitted.current = null; setNotice(null);
  }, [playhead, exactPlayhead, editorialPlaying, editorialSeekSequence, clock, ownsPlayback, releasePlayback]);
  const metadata = () => {
    const element = player.element.current;
    if (!element) return;
    const duration = clock.sampleCount / clock.sampleRate;
    if (!Number.isFinite(element.duration) || Math.abs(element.duration - duration) > 1 / clock.sampleRate + 1e-9) {
      readyRef.current = false; setReady(false); element.pause(); stopFrame();
      setError("The decoded WAV duration differs from the saved source clock. Timeline playback is unavailable.");
      return;
    }
    readyRef.current = true; setReady(true); setError(null);
    const next = projectToAudioMedia(clock, live.current.playhead, live.current.exactPlayhead);
    if (next !== null) { editorSeek.current = next; element.currentTime = next; lastEmitted.current = null; }
  };
  return <section className="audio-review-transport" aria-label="Timeline audio review">
    <div className="audio-review-heading">
      <div><strong>Timeline audio review</strong><span>{request.label} · saved r{project.revision}</span></div>
      <button type="button" className="button compact" onClick={onClose}>Close timeline audio review</button>
    </div>
    <div className="audio-review-controls">
      <audio aria-label="Timeline audio playback" ref={player.bind} controls preload="metadata" src={url}
        onLoadedMetadata={metadata}
        onPlay={() => {
          if (!readyRef.current || !inside || error) { player.pause(); return; }
          suppressPauseSample.current = false; player.claim(); setNotice(null); stopFrame(); tick();
        }}
        onPause={() => { stopFrame(); if (!suppressPauseSample.current && player.ownsPlayback()) publish(); suppressPauseSample.current = false; }}
        onSeeking={(event) => {
          if (!readyRef.current) return;
          if (editorSeek.current !== null && Math.abs(event.currentTarget.currentTime - editorSeek.current) < .5 / clock.sampleRate) return;
          editorSeek.current = null; player.claim(); publish();
        }}
        onSeeked={(event) => {
          if (editorSeek.current !== null && Math.abs(event.currentTarget.currentTime - editorSeek.current) < .5 / clock.sampleRate)
            editorSeek.current = null;
        }}
        onTimeUpdate={() => { if (readyRef.current && player.ownsPlayback() && !player.element.current?.paused) publish(); }}
        onEnded={() => { stopFrame(); if (player.ownsPlayback()) publish(); }}
        onError={() => { readyRef.current = false; setReady(false); stopFrame(); setError("The local decoder could not read this verified WAV."); }}/>
      <button type="button" className="button compact" disabled={!ready || !!error}
        onClick={() => { const first = audioMediaToProject(clock, 0); if (first !== null) onSeek(seconds(first), "editorial", first); }}>
        Seek reviewed audio start
      </button>
    </div>
    <p className="production-help">Audio drives the shared project playhead. Seeking from another view pauses audio.
      {request.comparison ? " Both studies hear one exact window from the verified active take."
        : request.kind === "mix" ? " The complete saved delivery cut retains its original scene times." : " This active take uses its measured source clock."}
      {" "}Local review is not final audiovisual synchronization or listening approval.</p>
    {(!inside || notice) && <p role="status" className="production-help">{notice ?? "The project playhead is outside this reviewed audio range."}</p>}
    {error && <p role="alert" className="production-error">{error}</p>}
  </section>;
}
