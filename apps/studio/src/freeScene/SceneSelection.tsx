import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { TimelineEdit } from "../timelineEdits";
import type { Project } from "../types";
import { classNames } from "../ui/primitives/classNames";
import { adjustmentOf, adjustedWith, sameTarget, type FreeSceneAdjustment } from "./freeScene";
import { adjustEdit } from "./freeSceneEdits";
import type { SceneBox, SceneSubject } from "./scenePreview";
import { scenePort, sceneSession, selectInScene, updateSceneSession, useSceneSession } from "./sceneSession";

type Gesture = {
  kind: "move" | "scale" | "turn";
  subject: SceneSubject;
  from: { x: number; y: number };
  center: { x: number; y: number };
  base: { x: number; y: number; scale: number; turn: number };
  moved: boolean;
  /** Chosen on release when the pointer never moved. */
  click: SceneSubject | null | undefined;
};
const inside = (box: SceneBox | null, x: number, y: number) =>
  Boolean(box && x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height);
const turnOf = (subject: SceneSubject) => subject.target.kind === "object3d" ? "rotation_z" : "rotation";
/** Page units move in whole pixels and 3D units in hundredths. */
const tidy = (subject: SceneSubject, value: number) => subject.target.kind === "object3d"
  ? Math.round(value * 100) / 100 : Math.round(value);

/** Points, moves, sizes and turns what the scene draws, on the picture itself. */
export default function SceneSelection({ scale, box, saved, playing, onPause, onAdjust }: {
  scale: number;
  width: number;
  height: number;
  /** Where the selection is in the frame on screen, in page units. */
  box: SceneBox | null;
  saved: readonly FreeSceneAdjustment[];
  playing: boolean;
  onPause: () => void;
  onAdjust?: (edit: (project: Project, sceneId: string) => TimelineEdit) => Promise<void>;
}) {
  const { subject, draft } = useSceneSession();
  const surface = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const [active, setActive] = useState<Gesture["kind"] | null>(null);
  const [hover, setHover] = useState<SceneSubject | null>(null);
  const pointing = useRef(false);
  const nudge = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(nudge.current), []);

  const at = (event: { clientX: number; clientY: number }) => {
    const edge = surface.current!.getBoundingClientRect();
    return { x: (event.clientX - edge.left) / scale, y: (event.clientY - edge.top) / scale };
  };
  const amount = (item: SceneSubject, property: string, otherwise: number) => {
    const value = adjustmentOf(adjustedWith(saved, sceneSession().draft), item.target, property)?.value;
    return typeof value === "number" ? value : otherwise;
  };
  const change = (item: SceneSubject, values: Record<string, number | boolean>): FreeSceneAdjustment[] =>
    Object.entries(values).map(([property, value]) => ({ target: item.target, label: item.label, property, value }));
  const save = async (label: string, set: FreeSceneAdjustment[]) => {
    try { await onAdjust?.((project, sceneId) => adjustEdit(project, sceneId, label, set)); }
    catch { /* the app already says why it was not saved */ }
    finally { if (sceneSession().draft === latest.current) updateSceneSession({ draft: [] }); }
  };
  const latest = useRef<readonly FreeSceneAdjustment[]>([]);
  const show = (set: FreeSceneAdjustment[]) => { latest.current = set; updateSceneSession({ draft: set }); };

  const begin = (kind: Gesture["kind"], item: SceneSubject, where: { x: number; y: number }): Gesture => {
    const area = (sameTarget(item.target, subject?.target) ? box : null) ?? item.box ?? { ...where, width: 0, height: 0 };
    return {
      kind, subject: item, from: where, moved: false, click: undefined,
      center: { x: area.x + area.width / 2, y: area.y + area.height / 2 },
      base: { x: amount(item, "x", 0), y: amount(item, "y", 0), scale: amount(item, "scale", 1), turn: amount(item, turnOf(item), 0) },
    };
  };

  const down = async (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const where = at(event), handle = (event.target as HTMLElement).dataset.sceneHandle as Gesture["kind"] | undefined;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (playing) onPause();
    setHover(null);
    if (handle && subject) { gesture.current = begin(handle, subject, where); setActive(handle); return; }
    const chosen = subject && inside(box, where.x, where.y) ? begin("move", subject, where) : null;
    gesture.current = chosen;
    const found = await scenePort()?.point(where.x, where.y) ?? null;
    if (chosen) { chosen.click = found; if (gesture.current !== chosen && !chosen.moved) void selectInScene(found?.target ?? null); return; }
    void selectInScene(found?.target ?? null);
    if (found) updateSceneSession({ subject: found, draft: [] });
    // Still held: the same press already moves what it chose.
    if (found && !gesture.current && surface.current?.hasPointerCapture(event.pointerId)) gesture.current = begin("move", found, where);
  };

  const move = async (event: PointerEvent<HTMLDivElement>) => {
    const where = at(event), current = gesture.current;
    if (!current) {
      if (event.buttons || playing || pointing.current) return;
      pointing.current = true;
      const found = await scenePort()?.point(where.x, where.y) ?? null;
      pointing.current = false;
      if (!gesture.current) setHover(found);
      return;
    }
    if (!onAdjust) return;
    const { subject: item, from, center, base } = current;
    let dx = where.x - from.x, dy = where.y - from.y;
    if (!current.moved && Math.hypot(dx, dy) * scale < 3) return;
    current.moved = true;
    setActive(current.kind);
    if (current.kind === "move") {
      if (event.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const [a, b, c, d] = item.axes, area = a * d - b * c;
      if (Math.abs(area) < 1e-9) return;
      show(change(item, { x: tidy(item, base.x + (dx * d - dy * c) / area), y: tidy(item, base.y + (dy * a - dx * b) / area) }));
    } else if (current.kind === "scale") {
      const start = Math.hypot(from.x - center.x, from.y - center.y);
      const factor = Math.hypot(where.x - center.x, where.y - center.y) / Math.max(start, 1);
      show(change(item, { scale: Math.max(0.01, Math.round(base.scale * factor * 100) / 100) }));
    } else {
      const angle = (point: { x: number; y: number }) => Math.atan2(point.y - center.y, point.x - center.x) * 180 / Math.PI;
      // Depth turns the other way: up is up there.
      const turned = (angle(where) - angle(from)) * (item.target.kind === "object3d" ? -1 : 1);
      const next = base.turn + ((turned + 540) % 360) - 180;
      show(change(item, { [turnOf(item)]: event.shiftKey ? Math.round(next / 15) * 15 : Math.round(next) }));
    }
  };

  const up = () => {
    const current = gesture.current;
    gesture.current = null;
    setActive(null);
    if (!current) return;
    if (current.moved) {
      const label = { move: "Move ", scale: "Resize ", turn: "Turn " }[current.kind] + current.subject.label;
      if (latest.current.length) void save(label, [...latest.current]);
    } else if (current.click !== undefined && current.kind === "move") void selectInScene(current.click?.target ?? null);
  };
  const cancel = () => { gesture.current = null; setActive(null); updateSceneSession({ draft: [] }); };

  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!subject || event.metaKey || event.ctrlKey || event.altKey) return;
    const steps: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const step = steps[event.key];
    if (event.key === "Escape") { if (gesture.current) cancel(); else void selectInScene(null); }
    else if ((event.key === "Delete" || event.key === "Backspace") && onAdjust) void save("Hide " + subject.label, change(subject, { hidden: true }));
    else if (step && onAdjust) {
      const depth = subject.target.kind === "object3d", size = (event.shiftKey ? 10 : 1) * (depth ? 0.05 : 1);
      const set = change(subject, {
        x: tidy(subject, amount(subject, "x", 0) + step[0] * size), y: tidy(subject, amount(subject, "y", 0) + step[1] * size * (depth ? -1 : 1)),
      });
      show(set);
      // A run of key presses is one change.
      window.clearTimeout(nudge.current);
      nudge.current = window.setTimeout(() => { void save("Move " + subject.label, set); }, 500);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const place = (area: SceneBox) => ({
    insetInlineStart: area.x * scale, insetBlockStart: area.y * scale, inlineSize: area.width * scale, blockSize: area.height * scale,
  });
  const frame = subject ? box ?? subject.box : null;
  return <div ref={surface} className={classNames("scene-selection", active && "is-" + active)} role="group" tabIndex={0}
    aria-label={subject ? "Selected: " + subject.label + ". Arrow keys move it." : "Click anything in the picture to change it"}
    onPointerDown={event => void down(event)} onPointerMove={event => void move(event)} onPointerUp={up} onPointerCancel={cancel}
    onPointerLeave={() => setHover(null)} onKeyDown={key}>
    {hover?.box && !active && !sameTarget(hover.target, subject?.target) && <div className="scene-hover" style={place(hover.box)}>
      <span>{hover.label}</span></div>}
    {frame && subject && <div className="scene-chosen" style={place(frame)} data-draft={draft.length > 0 || undefined}>
      {onAdjust && !playing && <>
        <i data-scene-handle="turn" className="scene-turn" />
        {(["nw", "ne", "se", "sw"] as const).map(corner => <i key={corner} data-scene-handle="scale" data-corner={corner} />)}
      </>}
    </div>}
  </div>;
}
