import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { MessageSquarePlus, MousePointer2, Pencil, ScanLine, Trash2, X } from "lucide-react";
import { useProgramPictureOverlay } from "./ProgramViewTools";
import { frameAnnotationAnchorKey, frameAnnotationLabel, MAX_FRAME_ANNOTATION_POINTS, type FrameAnnotation,
  type FrameAnnotationAnchor, type FrameAnnotationKind, type FramePoint } from "./programFrameAnnotation";

const tools = [
  { kind: "selection", name: "Select frame area", Icon: MousePointer2 },
  { kind: "drawing", name: "Draw on frame", Icon: Pencil },
  { kind: "comment", name: "Comment on frame", Icon: MessageSquarePlus },
] as const;
const missingComment = "Write a comment first.";
const center: FramePoint = [.5, .5];
const emptyPath: readonly FramePoint[] = [];
const clamp = (coordinate: number) => Math.max(0, Math.min(1, coordinate));
const length = (from: FramePoint, to: FramePoint) => Math.hypot(from[0] - to[0], from[1] - to[1]);
const arrows: Record<string, FramePoint> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

type Gesture = { anchor: FrameAnnotationAnchor; kind: FrameAnnotationKind; points: FramePoint[];
  pointer?: number; bounds?: DOMRect };

function moveGesture(gesture: Gesture, point: FramePoint) {
  if (gesture.kind === "selection") return [gesture.points[0], point];
  if (length(gesture.points.at(-1)!, point) < .004) return gesture.points;
  const points = gesture.points.length >= MAX_FRAME_ANNOTATION_POINTS
    ? gesture.points.filter((_, index) => index % 2 === 0) : gesture.points;
  return [...points, point];
}

function Geometry({ kind, points }: { kind: FrameAnnotationKind; points: readonly FramePoint[] }) {
  if (!points.length) return null;
  const [x, y] = points[0].map(value => value * 100);
  const [u, v] = (points[1] ?? points[0]).map(value => value * 100);
  if (kind === "comment") return null;
  return kind === "selection"
    ? <rect x={Math.min(x, u)} y={Math.min(y, v)} width={Math.abs(x - u)} height={Math.abs(y - v)}
        vectorEffect="non-scaling-stroke" className="program-annotation-selection" />
    : <polyline points={points.map(point => point.map(value => value * 100).join(",")).join(" ")}
        vectorEffect="non-scaling-stroke" fill="none" />;
}

export function ProgramAnnotations({ picture, stage, controls, anchor, saved, onSaveMarks, onRemove, onUpdate, onPause, onAttach }: {
  picture: RefObject<HTMLDivElement | null>;
  stage: RefObject<HTMLDivElement | null>;
  controls: HTMLDivElement | null;
  anchor: FrameAnnotationAnchor | null;
  saved: readonly FrameAnnotation[];
  onSaveMarks: (update: (marks: FrameAnnotation[]) => FrameAnnotation[]) => void;
  onRemove: (annotation: FrameAnnotation) => string | null;
  onUpdate: (annotation: FrameAnnotation) => string | null;
  onPause: () => void;
  onAttach: (annotation: FrameAnnotation) => Promise<string | null>;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const toolMenu = useRef<HTMLDivElement>(null);
  const compactToggle = useRef<HTMLButtonElement>(null);
  const noteInput = useRef<HTMLTextAreaElement>(null);
  const buttons = useRef<Partial<Record<FrameAnnotationKind, HTMLButtonElement | null>>>({});
  const gesture = useRef<Gesture | null>(null);
  const [mode, setMode] = useState<FrameAnnotationKind | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [path, setPath] = useState<readonly FramePoint[]>(emptyPath);
  const [cursor, setCursor] = useState<FramePoint>(center);
  const [draft, setDraft] = useState<FrameAnnotation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const hint = useId();
  const errorId = useId();
  const toolsetId = useId();
  const currentKey = anchor ? frameAnnotationAnchorKey(anchor) : "";
  const active = draft && frameAnnotationAnchorKey(draft) === currentKey ? draft : null;
  const existing = active && saved.some(mark => mark.id === active.id);
  const visibleMarks = saved.filter(mark => mark.id !== active?.id && frameAnnotationAnchorKey(mark) === currentKey);
  useProgramPictureOverlay(picture, stage, layer, Boolean(anchor && controls));

  useLayoutEffect(() => {
    if (!active) return;
    const input = noteInput.current;
    input?.form?.scrollIntoView({ block: "nearest", inline: "nearest" });
    input?.focus({ preventScroll: true });
  }, [active?.id]);
  useLayoutEffect(() => {
    gesture.current = null;
    setPath(emptyPath);
    setDraft(null);
    setMode(null);
    setError("");
  }, [currentKey]);

  useEffect(() => {
    if (!menuOpen) return;
    const closeOutside = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Node && !toolMenu.current?.contains(event.target)) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside, true);
    return () => document.removeEventListener("pointerdown", closeOutside, true);
  }, [menuOpen]);

  const returnFocus = (kind: FrameAnnotationKind | null) => {
    const button = kind ? buttons.current[kind] : null;
    if (button?.getClientRects().length) button.focus({ preventScroll: true });
    else compactToggle.current?.focus({ preventScroll: true });
  };
  const cancel = () => {
    setDraft(null); setMode(null); setPath([]); setError(""); gesture.current = null;
    returnFocus(mode ?? active?.kind ?? null);
  };
  const choose = (kind: FrameAnnotationKind) => {
    if (!anchor) return;
    if (mode === kind && !active) { cancel(); return; }
    onPause();
    setMode(kind); setMenuOpen(false); setDraft(null); setError(""); setPath(emptyPath); setCursor(center);
    gesture.current = null;
    const target = layer.current;
    if (target && !target.hidden) target.focus({ preventScroll: true });
  };
  const finish = (drawn: Gesture) => {
    if (frameAnnotationAnchorKey(drawn.anchor) !== currentKey) return;
    const first = drawn.points[0], last = drawn.points.at(-1)!;
    if (drawn.kind === "selection" && (Math.abs(first[0] - last[0]) < .008 || Math.abs(first[1] - last[1]) < .008)) return;
    if (drawn.kind === "drawing" && drawn.points.length < 2) return;
    setDraft({ ...drawn.anchor, id: crypto.randomUUID(), kind: drawn.kind, points: drawn.points, note: "" });
    setError("");
  };
  const pointerPoint = (event: PointerEvent<HTMLDivElement>, bounds: DOMRect): FramePoint => [
    clamp((event.clientX - bounds.left) / bounds.width), clamp((event.clientY - bounds.top) / bounds.height),
  ];
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest("button")) return;
    if (!anchor || !mode || active || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    onPause();
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const point = pointerPoint(event, bounds);
    if (mode === "comment") { finish({ anchor, kind: mode, points: [point] }); return; }
    gesture.current = { anchor, kind: mode, points: [point], pointer: event.pointerId, bounds };
    setPath([point]);
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = gesture.current;
    if (!current?.bounds || current.pointer !== event.pointerId) return;
    current.points = moveGesture(current, pointerPoint(event, current.bounds));
    setPath(current.points);
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const current = gesture.current;
    if (!current?.bounds || current.pointer !== event.pointerId) return;
    current.points = moveGesture(current, pointerPoint(event, current.bounds));
    gesture.current = null; setPath([]);
    finish(current);
  };
  const onLostPointer = (event: PointerEvent<HTMLDivElement>) => {
    if (gesture.current?.pointer !== event.pointerId) return;
    gesture.current = null; setPath([]);
  };
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || !anchor || !mode || active) return;
    const direction = arrows[event.key];
    if (!direction && !["Escape", "Enter", " "].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === "Escape") { cancel(); return; }
    if (direction) {
      const step = event.shiftKey ? .1 : .025;
      const next: FramePoint = [clamp(cursor[0] + step * direction[0]), clamp(cursor[1] + step * direction[1])];
      setCursor(next);
      if (gesture.current?.pointer === undefined && gesture.current) {
        gesture.current.points = moveGesture(gesture.current, next);
        setPath(gesture.current.points);
      }
      return;
    }
    if (mode === "comment") { finish({ anchor, kind: mode, points: [cursor] }); return; }
    if (!gesture.current) { gesture.current = { anchor, kind: mode, points: [cursor] }; setPath([cursor]); return; }
    const current = gesture.current;
    gesture.current = null; setPath([]);
    finish(current);
  };
  const submit = async (saveOnly: boolean) => {
    if (!active || busy) return;
    if (active.kind === "comment" && !active.note.trim()) {
      setError(missingComment);
      noteInput.current?.focus({ preventScroll: true });
      return;
    }
    setBusy(true); setError("");
    try {
      const problem = saveOnly ? onUpdate(active) : await onAttach(active);
      if (problem) { setError(problem); return; }
      onSaveMarks(marks => marks.some(mark => mark.id === active.id)
        ? marks.map(mark => mark.id === active.id ? active : mark) : [...marks, active]);
      setDraft(null); setMode(null); setMenuOpen(false);
      if (saveOnly) returnFocus(active.kind);
    } catch {
      setError("Could not save this mark. Try again.");
    } finally { setBusy(false); }
  };

  return <>
    {controls && anchor && createPortal(<div ref={toolMenu} className="program-annotation-tools" data-menu-open={menuOpen || undefined}
      onKeyDown={event => {
        if (event.key !== "Escape" || !menuOpen) return;
        event.preventDefault();
        event.stopPropagation();
        setMenuOpen(false);
        compactToggle.current?.focus();
      }}>
      <button ref={compactToggle} type="button" className="icon-button program-annotation-menu"
        aria-label="Frame annotation tools" aria-expanded={menuOpen} aria-controls={toolsetId} data-active={mode !== null || undefined}
        data-studio-tooltip="Frame annotation tools"
        onClick={() => setMenuOpen(value => !value)}><ScanLine size={16} aria-hidden="true" /></button>
      <div id={toolsetId} className="program-annotation-toolset" role="group" aria-label="Frame annotations">
        {tools.map(({ kind, name, Icon }) => <button key={kind} type="button"
          ref={button => { buttons.current[kind] = button; }} className="icon-button"
          aria-label={name} aria-pressed={mode === kind} data-studio-tooltip={name} onClick={() => choose(kind)}>
          <Icon size={16} aria-hidden="true" />
        </button>)}
      </div>
    </div>, controls)}
    <div ref={layer} hidden className="program-frame-annotation-layer" data-annotating={mode && !active || undefined}
      tabIndex={-1} role={mode ? "application" : undefined} aria-label={mode ? "Annotate displayed frame" : undefined}
      aria-describedby={mode ? hint : undefined} onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={onPointerUp} onPointerCancel={onLostPointer} onLostPointerCapture={onLostPointer}
      onKeyDown={onKey}>
      <span id={hint} className="sr-only">Arrow keys move the point. Enter starts or completes the mark. Escape cancels.</span>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {visibleMarks.map(mark => <Geometry key={mark.id} kind={mark.kind} points={mark.points} />)}
        {active && <Geometry kind={active.kind} points={active.points} />}
        {!active && mode && <Geometry kind={mode} points={path} />}
      </svg>
      {mode && !active && <span className="program-annotation-crosshair" aria-hidden="true"
        style={{ left: cursor[0] * 100 + "%", top: cursor[1] * 100 + "%" }} />}
      {visibleMarks.map(mark => <button key={mark.id} type="button" className="program-annotation-pin"
        data-studio-tooltip={frameAnnotationLabel(mark)} aria-label={"Open " + frameAnnotationLabel(mark)}
        style={{ left: mark.points[0][0] * 100 + "%", top: mark.points[0][1] * 100 + "%" }}
        onClick={() => { onPause(); setMode(mark.kind); setDraft(mark); setError(""); }} />)}
      {active?.kind === "comment" && <span aria-hidden="true" className="program-annotation-pin program-annotation-pin-active"
        style={{ left: active.points[0][0] * 100 + "%", top: active.points[0][1] * 100 + "%" }} />}
    </div>

    {active && <form className="program-annotation-form" aria-label="Frame annotation" noValidate
      onKeyDown={event => {
        if (event.key === "Escape" && !busy && !event.nativeEvent.isComposing) {
          event.preventDefault(); event.stopPropagation(); cancel();
        }
      }}
      onSubmit={event => {
        event.preventDefault();
        const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        void submit(submitter?.value === "save");
      }}>
      <div className="program-annotation-form-title">
        <div className="program-annotation-kind"><ScanLine size={15} aria-hidden="true" /><strong>{frameAnnotationLabel(active)}</strong></div>
        <button type="button" className="icon-button program-annotation-close" aria-label="Close annotation"
          data-studio-tooltip="Close annotation" disabled={busy} onClick={cancel}><X size={15} aria-hidden="true" /></button>
      </div>
      <textarea ref={noteInput} rows={2} aria-label="Annotation note" placeholder={active.kind === "comment" ? "Write a comment" : "Add a note (optional)"}
        aria-required={active.kind === "comment" || undefined} aria-invalid={error === missingComment || undefined}
        aria-describedby={error ? errorId : undefined} value={active.note} readOnly={busy}
        onChange={event => { setDraft({ ...active, note: event.target.value }); setError(""); }} />
      {error && <p className="program-annotation-error" id={errorId} role="alert">{error}</p>}
      <div className="program-annotation-form-actions">
        {existing && <>
          <button type="button" className="icon-button program-annotation-remove" aria-label="Remove mark"
            data-studio-tooltip="Remove mark" disabled={busy} onClick={() => {
              const problem = onRemove(active);
              if (problem) { setError(problem); return; }
              onSaveMarks(marks => marks.filter(mark => mark.id !== active.id)); cancel();
            }}><Trash2 size={15} aria-hidden="true" /></button>
          <button type="submit" className="button compact" value="save" disabled={busy}>Save changes</button>
        </>}
        <button type="submit" className="button button-primary compact" value="attach" disabled={busy}>Attach to Assistant</button>
      </div>
    </form>}
  </>;
}
