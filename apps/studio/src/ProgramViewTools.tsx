import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { ArrowRight, Maximize, Minimize, SlidersHorizontal } from "./studioIcons";
import type { RationalTime } from "./types";
import { seconds } from "./types";
import { exactFramePosition, formatEditorTimecode, parseEditorSeekTime, projectFrameIndex, type TimecodeMode } from "./timecode";
import type { TimelineClockPosition } from "./timelineNavigation";
import { Button } from "./ui";

export type ProgramGuides = {
  grid: boolean;
  rulers: boolean;
  safeZone: "off" | "action" | "title";
};

const defaultProgramGuides: ProgramGuides = { grid: false, rulers: false, safeZone: "off" };
const programGuidesKey = "motionwright.program-guides.v1";

export function readProgramGuides(): ProgramGuides {
  try {
    const saved = JSON.parse(window.localStorage.getItem(programGuidesKey) ?? "null");
    if (saved && typeof saved.grid === "boolean" && typeof saved.rulers === "boolean" &&
        (saved.safeZone === "off" || saved.safeZone === "action" || saved.safeZone === "title")) {
      return { grid: saved.grid, rulers: saved.rulers, safeZone: saved.safeZone };
    }
  } catch { /* Use the default guides when the preference cannot be read. */ }
  return defaultProgramGuides;
}

export function rememberProgramGuides(guides: ProgramGuides) {
  try { window.localStorage.setItem(programGuidesKey, JSON.stringify(guides)); }
  catch { /* Keep the current guides for this session. */ }
}

export function ProgramGuideOptions({ guides, onChange, quality, windowCaptureNote }: {
  windowCaptureNote?: boolean;
  guides: ProgramGuides;
  onChange: (guides: ProgramGuides) => void;
  quality?: { summary: string; open: (opener: HTMLButtonElement) => void };
}) {
  const options = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (!open) return;
    const align = () => {
      const control = trigger.current, popup = menu.current;
      if (!control || !popup) return;
      const anchor = control.getBoundingClientRect(), bounds = popup.getBoundingClientRect();
      popup.style.left = Math.max(8, Math.min(anchor.right - bounds.width, window.innerWidth - bounds.width - 8)) + "px";
      popup.style.top = Math.max(8, Math.min(anchor.bottom + 5, window.innerHeight - bounds.height - 8)) + "px";
    };
    align();
    window.addEventListener("resize", align);
    window.addEventListener("scroll", align, true);
    return () => {
      window.removeEventListener("resize", align);
      window.removeEventListener("scroll", align, true);
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !options.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside, true);
    return () => document.removeEventListener("pointerdown", closeOutside, true);
  }, [open]);

  return <div className="program-view-options" ref={options} onKeyDown={event => {
    if (event.key !== "Escape" || !open || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }}>
    <Button size="compact" className="button compact icon-button" ref={trigger}
      aria-label="Program view options" data-studio-tooltip="Program view options" aria-expanded={open} aria-controls={menuId}
      onClick={() => setOpen(value => !value)}>
      <SlidersHorizontal size={16} aria-hidden="true" />
    </Button>
    <div ref={menu} id={menuId} className="program-view-menu" hidden={!open}>
      <strong>Picture guides</strong>
      <label><span>Grid</span><input type="checkbox" checked={guides.grid}
        onChange={event => onChange({ ...guides, grid: event.target.checked })} /></label>
      <label><span>Rulers</span><input type="checkbox" checked={guides.rulers}
        onChange={event => onChange({ ...guides, rulers: event.target.checked })} /></label>
      <label><span>Safe zone</span><select value={guides.safeZone} onChange={event => {
        const value = event.target.value;
        if (value === "off" || value === "action" || value === "title") onChange({ ...guides, safeZone: value });
      }}>
        <option value="off">Off</option>
        <option value="action">Action (5%)</option>
        <option value="title">Title (10%)</option>
      </select></label>
      {quality && <Button size="compact" className="button compact program-view-quality" onClick={() => {
        const opener = trigger.current;
        if (!opener) return;
        setOpen(false);
        quality.open(opener);
      }}>
        <span>Native preview quality<small>{quality.summary}</small></span>
        <ArrowRight size={15} aria-hidden="true" />
      </Button>}
      {windowCaptureNote && <p className="program-view-note"><span>Window capture</span><small>Needs the desktop app</small></p>}
    </div>
  </div>;
}

export function ProgramFullscreen({ surface, available, exitRequest }: {
  surface: RefObject<HTMLDivElement | null>;
  available: boolean;
  exitRequest?: RefObject<(() => Promise<boolean>) | null>;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState("");
  const restoreFocus = useRef(false);
  const handoff = useRef(false);

  useEffect(() => {
    const update = () => {
      const next = surface.current !== null && document.fullscreenElement === surface.current;
      if (next === active) return;
      restoreFocus.current = !handoff.current;
      handoff.current = false;
      setActive(next);
    };
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, [active, surface]);

  useLayoutEffect(() => {
    if (!restoreFocus.current) return;
    restoreFocus.current = false;
    (button.current ?? surface.current?.closest("section"))?.focus({ preventScroll: true });
  }, [active, surface]);

  async function toggle() {
    const target = surface.current;
    if (!target) return;
    const exiting = document.fullscreenElement === target;
    setError("");
    try {
      if (exiting) await document.exitFullscreen();
      else await target.requestFullscreen();
    } catch {
      setError(exiting ? "Program could not exit full screen." : "Program could not enter full screen.");
    }
  }

  useLayoutEffect(() => {
    if (!exitRequest) return;
    exitRequest.current = async () => {
      if (!surface.current || document.fullscreenElement !== surface.current) return true;
      handoff.current = true;
      try {
        await document.exitFullscreen();
        return true;
      } catch {
        handoff.current = false;
        return false;
      }
    };
    return () => { exitRequest.current = null; };
  }, [exitRequest, surface]);
  const label = active ? "Exit full screen" : "Full screen Program";
  return <>
    {(active || available && document.fullscreenEnabled) && <Button size="compact" ref={button}
      className="button compact icon-button program-fullscreen-button"
      aria-label={label} data-studio-tooltip={label} onClick={() => void toggle()}>
      {active ? <Minimize size={16} aria-hidden="true" /> : <Maximize size={16} aria-hidden="true" />}
    </Button>}
    {error && <span className="sr-only" role="status">{error}</span>}
  </>;
}

function pictureSize(element: Element) {
  if (element instanceof HTMLImageElement) return [element.naturalWidth, element.naturalHeight];
  if (element instanceof HTMLVideoElement) return [element.videoWidth, element.videoHeight];
  if (element instanceof SVGSVGElement) return [element.viewBox.baseVal.width, element.viewBox.baseVal.height];
  return [0, 0];
}

const rulerMarks = [0, 25, 50, 75, 100];

export function useProgramPictureOverlay(
  picture: RefObject<HTMLDivElement | null>, stage: RefObject<HTMLDivElement | null>,
  overlay: RefObject<HTMLDivElement | null>, enabled: boolean, layoutKey?: boolean,
) {
  useLayoutEffect(() => {
    const frame = picture.current, desk = stage.current, element = overlay.current;
    if (!frame || !desk || !element) return;
    if (!enabled) { element.hidden = true; return; }
    let image: Element | null = null;
    let animation = 0;
    const update = () => {
      const current = frame.querySelector("video, .native-frame-image, .program-design-study svg.production-study");
      if (current !== image) {
        if (image) {
          resize.unobserve(image);
          image.removeEventListener("resize", queue);
          image.removeEventListener("loadedmetadata", queue);
        }
        image = current;
        if (image) {
          resize.observe(image);
          image.addEventListener("resize", queue);
          image.addEventListener("loadedmetadata", queue);
        }
      }
      const [width, height] = image ? pictureSize(image) : [0, 0];
      if (!image || width <= 0 || height <= 0) { element.hidden = true; return; }
      const bounds = image.getBoundingClientRect(), border = desk.getBoundingClientRect();
      const scale = Math.min(bounds.width / width, bounds.height / height);
      if (scale <= 0) { element.hidden = true; return; }
      const left = bounds.left - border.left - desk.clientLeft + (bounds.width - width * scale) / 2;
      const top = bounds.top - border.top - desk.clientTop + (bounds.height - height * scale) / 2;
      element.style.cssText = "left:" + left + "px;top:" + top + "px;width:" + width * scale + "px;height:" + height * scale + "px";
      element.hidden = false;
    };
    const queue = () => {
      cancelAnimationFrame(animation);
      animation = requestAnimationFrame(update);
    };
    const resize = new ResizeObserver(queue);
    resize.observe(frame);
    resize.observe(desk);
    const changes = new MutationObserver(queue);
    changes.observe(frame, { childList: true, subtree: true });
    frame.addEventListener("load", queue, true);
    update();
    return () => {
      cancelAnimationFrame(animation);
      resize.disconnect();
      changes.disconnect();
      frame.removeEventListener("load", queue, true);
      image?.removeEventListener("resize", queue);
      image?.removeEventListener("loadedmetadata", queue);
    };
  }, [picture, stage, overlay, enabled, layoutKey]);
}

export function ProgramPictureGuides({ picture, stage, guide }: {
  picture: RefObject<HTMLDivElement | null>;
  stage: RefObject<HTMLDivElement | null>;
  guide: ProgramGuides;
}) {
  const overlay = useRef<HTMLDivElement>(null);

  useProgramPictureOverlay(picture, stage, overlay, true, guide.rulers);

  return <div ref={overlay} className="program-picture-guides" aria-hidden="true"
    data-grid={guide.grid || undefined} data-safe-zone={guide.safeZone} hidden>
    {guide.rulers && <>
      <div className="program-guide-ruler-corner">%</div>
      <div className="program-guide-ruler-x">{rulerMarks.map(mark => <span key={mark}>{mark}</span>)}</div>
      <div className="program-guide-ruler-y">{rulerMarks.map(mark => <span key={mark}>{mark}</span>)}</div>
    </>}
  </div>;
}

export function ProgramScrub({ at, playhead, rate, mode, end, onSeek, onPreview }: {
  at?: RationalTime | null;
  playhead: number;
  rate: RationalTime;
  mode: TimecodeMode;
  end: TimelineClockPosition;
  onSeek: (value: number, at: RationalTime | null) => void;
  onPreview: (value: number, at: RationalTime | null) => void;
}) {
  const gesture = useRef<{ pointer: number; source: TimelineClockPosition; latest?: TimelineClockPosition; canceled?: boolean } | null>(null);
  const endFrame = end.at ? exactFramePosition(end.at, rate) : null;
  const last = endFrame ? Number(endFrame.index) + Number(endFrame.partial)
    : Math.ceil(end.value * Number(rate.num) / Number(rate.den));
  const current = playhead >= end.value ? last
    : at ? Number(exactFramePosition(at, rate).index) : projectFrameIndex(playhead, rate);

  useEffect(() => {
    const finish = (event: PointerEvent) => {
      const active = gesture.current;
      if (!active || event.pointerId !== active.pointer) return;
      gesture.current = null;
      if (active.canceled || !active.latest) return;
      const position = event.type === "pointercancel" ? active.source : active.latest;
      onSeek(position.value, position.at);
    };
    const cancel = () => {
      const active = gesture.current;
      gesture.current = null;
      if (active?.latest && !active.canceled) onSeek(active.source.value, active.source.at);
    };
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      window.removeEventListener("blur", cancel);
    };
  }, [onSeek]);

  const seek = (frame: number) => {
    let position = end;
    if (frame < last) {
      const exact = parseEditorSeekTime(frame + "f", rate, mode);
      position = { value: seconds(exact), at: exact };
    }
    const active = gesture.current;
    if (!active) {
      onSeek(position.value, position.at);
    } else if (!active.canceled) {
      active.latest = position;
      onPreview(position.value, position.at);
    }
  };
  return <input className="program-scrub" type="range" min="0" max={last} step="1" disabled={last <= 0}
    value={Math.min(last, current)} aria-label="Seek in Program"
    style={{ "--scrub-progress": (last > 0 ? Math.min(100, Math.max(0, Math.min(last, current) / last * 100)) : 0) + "%" } as CSSProperties}
    aria-valuetext={formatEditorTimecode(playhead, rate, mode, at)}
    onPointerDown={event => {
      if (event.isPrimary && event.button === 0) {
        gesture.current = { pointer: event.pointerId, source: { value: playhead, at: at ?? null } };
      }
    }} onKeyDown={event => {
      const active = gesture.current;
      if (event.key !== "Escape" || !active?.latest || active.canceled) return;
      event.preventDefault();
      event.stopPropagation();
      active.canceled = true;
      onSeek(active.source.value, active.source.at);
    }} onChange={event => seek(event.target.valueAsNumber)} />;
}
