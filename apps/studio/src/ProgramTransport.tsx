import { useRef, useState, type ReactNode } from "react";
import { Pause, Play, SkipBack, SkipForward, StepBack, StepForward, type StudioIcon } from "./studioIcons";
import { formatEditorTimecode, type TimecodeMode } from "./timecode";
import type { RationalTime } from "./types";
import { Button, IconButton } from "./ui";

/**
 * Program player parts. The dock holds the transport in one capsule with play
 * at its exact centre; the scene scrub draws the project's scenes and markers
 * behind the native range input that does the seeking.
 */

export function TransportButton({ label, icon, onClick, shortcut, disabled, className }: {
  label: string;
  icon: StudioIcon;
  onClick: () => void;
  shortcut?: string;
  disabled?: boolean;
  className?: string;
}) {
  return <IconButton className={"icon-button transport-button" + (className ? " " + className : "")} icon={icon} label={label}
    shape="round" iconSize={16} onClick={onClick} disabled={disabled} data-shortcut={shortcut} />;
}

export function PlayButton({ playing, onToggle }: { playing: boolean; onToggle: () => void }) {
  const label = playing ? "Pause design preview" : "Play design preview";
  return <Button className="button program-play-button" data-playing={playing || undefined}
    aria-label={label} data-studio-tooltip={label} data-shortcut="play-pause" onClick={onToggle}>
    {playing ? <Pause size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}
  </Button>;
}

export type SceneStep = { step: (direction: -1 | 1) => void; canPrevious: boolean; canNext: boolean };

export function TransportDock({ playing, togglePlayback, stepFrame, scenes }: {
  playing: boolean;
  togglePlayback: () => void;
  stepFrame: (direction: -1 | 1) => void;
  scenes?: SceneStep;
}) {
  return <div className="editor-playback-controls program-playback-controls transport-dock" role="group" aria-label="Editorial playback">
    {scenes && <TransportButton className="transport-scene-step" label="Previous scene" icon={SkipBack} shortcut="scene-step"
      disabled={!scenes.canPrevious} onClick={() => scenes.step(-1)} />}
    <TransportButton label="Step back one frame" icon={StepBack} shortcut="step-frame" onClick={() => stepFrame(-1)} />
    <PlayButton playing={playing} onToggle={togglePlayback} />
    <TransportButton label="Step forward one frame" icon={StepForward} shortcut="step-frame" onClick={() => stepFrame(1)} />
    {scenes && <TransportButton className="transport-scene-step" label="Next scene" icon={SkipForward} shortcut="scene-step"
      disabled={!scenes.canNext} onClick={() => scenes.step(1)} />}
  </div>;
}

export function TimeReadout({ current, length, timebase }: { current: ReactNode; length?: ReactNode; timebase?: ReactNode }) {
  return <div className="program-time-readout">
    <div className="timecode" role="timer" aria-label="Program timecode">{current}</div>
    {length !== undefined && <span className="program-total-time"><span className="sr-only">Length </span>{length}</span>}
    {timebase}
  </div>;
}

export type ScrubScene = { start: number; end: number; name: string };

const position = (fraction: number) => "calc(8px + (100% - 16px) * " + Math.max(0, Math.min(1, fraction)) + ")";

/** Draws scenes, markers and a splice-line playhead under the native range input passed as children. */
export function SceneScrub({ scenes, markers, playhead, total, rate, mode, at, disabled, children }: {
  scenes: readonly ScrubScene[];
  markers: readonly number[];
  playhead: number;
  total: number;
  rate: RationalTime;
  mode: TimecodeMode;
  at?: RationalTime | null;
  disabled?: boolean;
  children: ReactNode;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const fraction = (time: number) => total > 0 ? time / total : 0;
  const playheadFraction = fraction(Math.min(playhead, total));
  const hoverScene = hover === null ? null : scenes.find(scene => hover >= scene.start && hover < scene.end) ?? null;
  const markerDots = markers.filter((time, index) => time >= 0 && time <= total &&
    !markers.slice(0, index).some(other => Math.abs(fraction(other) - fraction(time)) < 0.004));
  const timeAt = (clientX: number) => {
    const box = strip.current?.getBoundingClientRect();
    if (!box || box.width <= 16 || total <= 0) return null;
    return Math.max(0, Math.min(1, (clientX - box.left - 8) / (box.width - 16))) * total;
  };
  return <div className="scene-scrub" ref={strip} data-disabled={disabled || undefined} data-dragging={dragging || undefined}
    onPointerMove={event => { if (event.pointerType === "mouse") setHover(timeAt(event.clientX)); }}
    onPointerLeave={() => setHover(null)}
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0 || disabled) return;
      setDragging(true);
      const stop = () => {
        setDragging(false);
        window.removeEventListener("pointerup", stop);
        window.removeEventListener("pointercancel", stop);
      };
      window.addEventListener("pointerup", stop);
      window.addEventListener("pointercancel", stop);
    }}>
    <div className="scene-scrub-drawing" aria-hidden="true">
      <div className="scene-scrub-track">
        {scenes.map(scene => {
          const start = fraction(scene.start), end = fraction(scene.end);
          const played = Math.max(0, Math.min(1, (playheadFraction - start) / Math.max(end - start, 1e-9)));
          return <span key={scene.start + ":" + scene.name} className="scene-scrub-segment"
            data-hovered={hoverScene === scene || undefined}
            style={{ insetInlineStart: position(start), inlineSize: "calc((100% - 16px) * " + Math.max(0, end - start) + " - 2px)" }}>
            <span className="scene-scrub-played" style={{ inlineSize: played * 100 + "%" }} />
          </span>;
        })}
      </div>
      {markerDots.map(time => <span key={time} className="scene-scrub-marker" style={{ insetInlineStart: position(fraction(time)) }} />)}
      {hover !== null && !dragging && <span className="scene-scrub-ghost" style={{ insetInlineStart: position(fraction(hover)) }} />}
      {!disabled && <span className="scene-scrub-playhead" style={{ insetInlineStart: position(playheadFraction) }}>
        {dragging && <span className="scene-scrub-capsule">{formatEditorTimecode(playhead, rate, mode, at)}</span>}
      </span>}
      {hover !== null && !dragging && <span className="scene-scrub-hover" style={{
        insetInlineStart: "clamp(64px, " + position(fraction(hover)) + ", calc(100% - 64px))",
      }}>
        <span className="num">{formatEditorTimecode(hover, rate, mode)}</span>
        {hoverScene && <span>{hoverScene.name}</span>}
      </span>}
    </div>
    {children}
  </div>;
}
