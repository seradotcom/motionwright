import { useEffect, useMemo, useRef, useState } from "react";
import type { BlenderCameraPath, BlenderCameraVector } from "./blenderSourceApi";

function sampleCameraPath(path: BlenderCameraPath, frame: number) {
  const shotIndex = frame < path.shots[0].end_frame_exclusive ? 0 : 1;
  const shot = path.shots[shotIndex];
  const rightIndex = shot.keys.findIndex(key => key.frame >= frame);
  const right = shot.keys[rightIndex];
  const left = shot.keys[rightIndex - 1];
  if (!left || frame === right.frame) return { shot, shotIndex, position: right.position_m };
  const fraction = (frame - left.frame) / (right.frame - left.frame);
  const position = left.position_m.map((value, axis) =>
    value + (right.position_m[axis] - value) * fraction) as BlenderCameraVector;
  return { shot, shotIndex, position };
}

export default function BlenderCameraPathPreview({ path }: { path: BlenderCameraPath }) {
  const [frame, setFrame] = useState(path.shots[0].start_frame);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { shot, shotIndex, position } = useMemo(() => sampleCameraPath(path, frame), [path, frame]);
  useEffect(() => {
    const view = canvas.current, context = view?.getContext("2d");
    if (!view || !context) return;
    const points = path.shots.flatMap(value => [value.focus_m, ...value.keys.map(key => key.position_m)]);
    const xs = points.map(point => point[0]), ys = points.map(point => point[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const scale = Math.min((view.width - 40) / Math.max(0.01, maxX - minX),
      (view.height - 40) / Math.max(0.01, maxY - minY));
    const toPlot = ([x, y]: BlenderCameraVector): [number, number] => [
      view.width / 2 + (x - (minX + maxX) / 2) * scale,
      view.height / 2 - (y - (minY + maxY) / 2) * scale,
    ];
    context.clearRect(0, 0, view.width, view.height);
    context.strokeStyle = context.fillStyle = getComputedStyle(view).color;
    for (const [index, track] of path.shots.entries()) {
      context.globalAlpha = index === shotIndex ? 1 : 0.35;
      context.lineWidth = index === shotIndex ? 2 : 1;
      context.beginPath();
      context.moveTo(...toPlot(track.keys[0].position_m));
      for (const key of track.keys.slice(1)) context.lineTo(...toPlot(key.position_m));
      context.stroke();
    }
    const [cameraX, cameraY] = toPlot(position), [targetX, targetY] = toPlot(shot.focus_m);
    context.globalAlpha = 1;
    context.setLineDash([4, 4]);
    context.beginPath();
    context.moveTo(cameraX, cameraY);
    context.lineTo(targetX, targetY);
    context.stroke();
    context.setLineDash([]);
    context.strokeRect(targetX - 3, targetY - 3, 6, 6);
    context.beginPath();
    context.arc(cameraX, cameraY, 4, 0, Math.PI * 2);
    context.fill();
  }, [path, position, shot, shotIndex]);

  const coordinates = (point: BlenderCameraVector) => point
    .map((value, axis) => ["X", "Y", "Z"][axis] + " " + value.toFixed(4) + " m").join(" · ");
  return <section className="production-notice" aria-label="Authored camera path">
    <h5>Authored camera path</h5>
    <label className="production-field">
      <span>Camera preview frame</span>
      <input type="range" min={path.shots[0].start_frame} max={path.shots[1].end_frame_exclusive - 1}
        value={frame} onChange={event => setFrame(event.currentTarget.valueAsNumber)}/>
    </label>
    <output>{shotIndex === 0 ? "Form" : "Surface"} · frame {frame} · {(frame / path.frame_rate).toFixed(3)} s · {shot.lens_mm} mm</output>
    <output aria-label="Authored camera position">{coordinates(position)}</output>
    <small>Focus target · {coordinates(shot.focus_m)}</small>
    <canvas ref={canvas} width={288} height={208} aria-hidden="true"
      style={{ display: "block", width: "100%", maxWidth: 288 }}/>
    <small>Top view of the saved camera path. The dot is the camera and the square is its focus. This preview shows planned geometry.</small>
  </section>;
}
