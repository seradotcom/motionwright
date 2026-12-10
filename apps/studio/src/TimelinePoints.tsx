import { Flag } from "./studioIcons";
import { useMemo } from "react";
import { formatFrameTimecode, validEditorRate, type TimecodeMode } from "./timecode";
import type { TimelineSelection } from "./timelineSelection";
import { seconds, type AudioCue, type RationalTime } from "./types";

export type TimelinePoint = {
  kind: "cue" | "marker";
  id: string;
  label: string;
  at: RationalTime;
  evidence?: AudioCue["evidence"];
};

export function pointTimeLabel(at: RationalTime, rate: RationalTime, mode: TimecodeMode): string {
  if (validEditorRate(rate)) {
    const numerator = BigInt(at.num) * BigInt(rate.num);
    const denominator = BigInt(at.den) * BigInt(rate.den);
    if (denominator > 0n && numerator % denominator === 0n) {
      const frame = Number(numerator / denominator);
      if (Number.isSafeInteger(frame)) return formatFrameTimecode(frame, rate, mode);
    }
  }
  return at.num + (at.den === "1" ? "" : "/" + at.den) + " s";
}

export function TimelinePointGlyph({ kind }: { kind: TimelinePoint["kind"] }) {
  return kind === "marker" ? <Flag size={11} aria-hidden="true" /> : <span className="timeline-cue-glyph" aria-hidden="true" />;
}

const hitWidth = 24;
const hitSpacing = 26;
const pointKey = (point: TimelinePoint) => point.kind + ":" + point.id;

function pointControls(points: { point: TimelinePoint; x: number }[], width: number) {
  if (width < hitWidth) return [];
  const min = hitWidth / 2;
  const max = width - min;
  const slots = Math.floor((max - min) / hitSpacing) + 1;
  if (points.length > slots) {
    const buckets = new Map<number, { x: number; points: TimelinePoint[] }>();
    for (const { point, x } of points) {
      const slot = Math.min(slots - 1, Math.floor(x / width * slots));
      let bucket = buckets.get(slot);
      if (!bucket) {
        bucket = { x: min + slot * hitSpacing, points: [] };
        buckets.set(slot, bucket);
      }
      bucket.points.push(point);
    }
    return [...buckets.values()];
  }

  // Keep chronological order while separating hit targets within the visible lane.
  let previous = min - hitSpacing;
  const controls = points.map(({ point, x }) => {
    previous = Math.max(Math.min(x, max), previous + hitSpacing);
    return { x: previous, points: [point] };
  });
  let next = max + hitSpacing;
  for (let i = controls.length - 1; i >= 0; i--) {
    next = Math.min(controls[i].x, next - hitSpacing);
    controls[i].x = next;
  }
  return controls;
}

export function TimelinePointLane({ points, selection, start, end, span, width, onSelect, onBrowse }: {
  points: TimelinePoint[];
  selection: TimelineSelection | null;
  start: number;
  end: number;
  span: number;
  width: number;
  onSelect: (point: TimelinePoint) => void;
  onBrowse: (point: TimelinePoint) => void;
}) {
  const { visible, controls, anchors } = useMemo(() => {
    const visible = points.flatMap(point => {
      const time = seconds(point.at);
      return time >= start && time <= end ? [{ point, x: (time - start) / span * width }] : [];
    });
    return {
      visible, controls: pointControls(visible, width),
      anchors: new Map(visible.map(entry => [pointKey(entry.point), Math.max(0, Math.min(entry.x, width - 1))])),
    };
  }, [points, start, end, span, width]);
  const selected = (point: TimelinePoint) => selection?.kind === point.kind && selection.id === point.id;
  return <div className="track review-track" data-lane="cues" data-lane-group-start>
    {visible.map(({ point }) => <span key={pointKey(point)}
      className={"timeline-point-anchor " + point.kind + (selected(point) ? " selected" : "")}
      style={{ left: anchors.get(pointKey(point)) }} aria-hidden="true" />)}
    {controls.map(({ x, points: members }, index) => {
      const room = (controls[index + 1]?.x ?? width) - x;
      const point = members[0];
      const key = pointKey(point);
      if (members.length > 1) return (
        <button key={key} type="button" className={"timeline-point-group" + (members.some(selected) ? " selected" : "")}
          style={{ left: x }} aria-label={"Browse " + members.length + " cues and markers"}
          onPointerDown={event => event.stopPropagation()} onClick={() => onBrowse(point)}>
          {members.length}
        </button>
      );

      const anchor = anchors.get(key) ?? x;
      const label = (point.kind === "cue" ? "Cue: " : "Marker: ") + point.label;
      return <div key={key}>
        {Math.abs(x - anchor) >= 2 && <span className={"timeline-point-connector " + point.kind + (selected(point) ? " selected" : "")}
          style={{ left: Math.min(x, anchor), width: Math.abs(x - anchor) }} aria-hidden="true" />}
        <button type="button" className={"timeline-" + point.kind + (selected(point) ? " selected" : "")}
          style={{ left: x }} aria-label={label} data-studio-tooltip={point.evidence ? point.label + " (" + point.evidence + ")" : point.label}
          data-timeline-kind={point.kind} data-source-id={point.id}
          data-marker-id={point.kind === "marker" ? point.id : undefined} aria-pressed={selected(point)}
          onPointerDown={event => event.stopPropagation()} onClick={() => onSelect(point)}>
          <TimelinePointGlyph kind={point.kind} />
          {point.kind === "marker" && room >= 72 && <span className="timeline-marker-label" aria-hidden="true"
            style={{ maxInlineSize: Math.min(room - 34, 120) }}>{point.label}</span>}
        </button>
      </div>;
    })}
  </div>;
}
