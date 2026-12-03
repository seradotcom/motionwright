import { useId } from "react";
import type { CameraState, CanvasNode, CanvasTextRun, RationalTime } from "./types";
import { cameraSvgTransform } from "./canvasCamera";
import { isStaticNativeGroup, nativeGroupOrderIssue, staticNativeGroupAncestors } from "./nativeGroupHierarchy";
import { intersectRectangularClips } from "./canvasClip";
import { previewTransform } from "./canvasMotion";
import { canvasBlendStyle } from "./canvasBlend";
import { canvasInlineTextIssue } from "./canvasInlineText";
import { resolveCanvasRelations, type FollowClock } from "./canvasFollow";
function safePaint(value: string | null, fallback: string): string { return value && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value) ? value : fallback; }

function inlineLines(runs: CanvasTextRun[]): CanvasTextRun[][] {
  const lines: CanvasTextRun[][] = [];
  let line: CanvasTextRun[] = [];
  for (const run of runs) {
    run.text.split("\n").forEach((text, index) => {
      if (index > 0) { lines.push(line); line = []; }
      if (text) line.push({ ...run, text });
    });
  }
  return [...lines, line];
}

function inlineLine(runs: CanvasTextRun[]) {
  return runs.map((run, index) =>
    <tspan key={index} fontWeight={run.weight ?? undefined} fill={run.color ?? undefined}>{run.text}</tspan>);
}

/** A DOM/SVG editorial study. Raster/native evidence is shown by the existing native frame stage. */
export default function CompositionStudy({ nodes, width=1920, height=1080, time, exactTime, background, label, ink=null, textOverrides, textRunOverrides, responsiveTextLayout=false, imageSources, camera, relationClock }: {
  nodes: CanvasNode[]; width?:number; height?:number; time:number; exactTime?:RationalTime|null; background:string; label:string; ink?:string|null;
  textOverrides?: Readonly<Record<string,string>>;
  textRunOverrides?: Readonly<Record<string, CanvasTextRun[]>>;
  responsiveTextLayout?: boolean;
  camera?: CameraState; relationClock?: FollowClock;
  imageSources?: Readonly<Record<string,{url:string;sha256:string}>>;
}) {
  const prefix = "study-clip-" + useId().replace(/[^a-zA-Z0-9_-]/g, "_");
  const clipGroups = nodes.filter(node => node.kind === "clip_group" && isStaticNativeGroup(node));
  const clipIds = new Map(clipGroups.map((group, index) => [group.id, prefix + "-" + index]));
  const hierarchyIssue = nativeGroupOrderIssue({nodes});
  const alignment = resolveCanvasRelations(nodes, undefined, false, relationClock);
  if (hierarchyIssue) return <p className="production-error" role="alert" aria-label={label + " hierarchy unavailable"}>
    The saved hierarchy cannot be displayed: {hierarchyIssue} No flattened fallback was drawn.</p>;
  const unknownBlend = nodes.find(node => canvasBlendStyle(node.style.blend_mode) === null);
  if (unknownBlend) return <p className="production-error" role="alert" aria-label={label + " blend unavailable"}>
    The saved blend mode for {unknownBlend.name} cannot be displayed. No normal-blend fallback was drawn.</p>;
  if (alignment.issue) return <p className="production-error" role="alert" aria-label={label + " relation unavailable"}>The saved relation cannot be displayed: {alignment.issue}</p>;
  const runsFor = (node: CanvasNode) => textRunOverrides?.[node.id] ?? node.style.text_runs;
  const inlineIssue = nodes.find(node => {
    const runs = runsFor(node);
    return runs?.length && canvasInlineTextIssue(
      node.kind, Object.hasOwn(textOverrides ?? {}, node.id) ? textOverrides![node.id] : node.text, runs, responsiveTextLayout,
    );
  });
  if (inlineIssue) return <p className="production-error" role="alert">
    Canvas inline formatting needs review for {inlineIssue.name} because its exact text differs from the saved runs.</p>;
  const cameraTransform = camera ? cameraSvgTransform(camera, width, height) : null;
  if (camera && cameraTransform === null) return <p className="production-error" role="alert" aria-label={label + " camera unavailable"}>The saved camera cannot be displayed. No terminal-pose fallback was drawn.</p>;
  return <svg className="production-study" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} style={{isolation:"isolate"}}
    data-camera-center-x={camera?.center_x} data-camera-center-y={camera?.center_y}
    data-camera-zoom={camera?.zoom} data-camera-rotation={camera?.rotation_deg}>
    {nodes.some(node => node.parent_id !== null) && <desc>Static Group descendants retain saved world coordinates and every ancestor's rectangular Clip plane. Native Film defines authoritative transforms and relations.</desc>}
    {alignment.participants.size > 0 && <desc>{alignment.issue ? "Authored relation unresolved: " + alignment.issue : "Authored static alignment or Follow resolved for this editorial study, not native glyph or pixel evidence."}</desc>}
    <defs>{clipGroups.map(group => {
      const ancestors = staticNativeGroupAncestors(group, {nodes});
      const bounds = ancestors && intersectRectangularClips([group, ...ancestors.filter(parent => parent.kind === "clip_group")]);
      return bounds ? <clipPath key={group.id} id={clipIds.get(group.id)} clipPathUnits="userSpaceOnUse">
        <rect x={bounds.x} y={bounds.y} width={bounds.width} height={bounds.height}/>
      </clipPath> : null;
    })}</defs>
    <rect width={width} height={height} fill={safePaint(background, "#0F1216")}/>
    <g data-camera-layer={camera ? "scene" : undefined} transform={cameraTransform ?? undefined}>
    {nodes.filter(node => !["group","clip_group"].includes(node.kind)).sort((a,b) => a.z_index-b.z_index).map(node => {
      const followTrack = alignment.tracks.get(node.id);
      const t = {...previewTransform(followTrack ? {...node,keyframes:followTrack} : node,time,exactTime),
        ...alignment.positions.get(node.id)}, size = node.style.font_size ?? 30;
      // A selected DeliverableProfile override has the same precedence as
      // native Film's text_overrides. Even an explicitly empty override must
      // never be interpreted as "no override" and reveal the source copy.
      const fromProfile = Object.prototype.hasOwnProperty.call(textOverrides ?? {}, node.id);
      const textValue = fromProfile ? textOverrides![node.id] : node.text ?? "";
      const runs = runsFor(node);
      const styledLines = runs?.length && textValue.includes("\n") ? inlineLines(runs) : null;
      const advance = size * (node.style.line_height ?? 1.12);
      const rotation = `rotate(${t.rotation_deg} ${t.x+t.width/2} ${t.y+t.height/2})`;
      const clipParent = staticNativeGroupAncestors(node, {nodes})?.find(parent => parent.kind === "clip_group");
      const clipId = clipParent ? clipIds.get(clipParent.id) : undefined;
      // Apply the world-space rectangular clipping plane outside the local
      // rotation, so a rotated child is clipped by its actual parent plane.
      // Blend the complete clipped object against earlier layers and the saved
      // composition surface. Local fill/stroke opacity is resolved before blend.
      const blend = canvasBlendStyle(node.style.blend_mode)!;
      const image = imageSources?.[node.id];
      const original = image?.url.startsWith("blob:") && /^[0-9a-f]{64}$/.test(image.sha256) ? image : null;
      return <g key={node.id} clipPath={clipId ? "url(#" + clipId + ")" : undefined}
        style={blend === "normal" ? undefined : {mixBlendMode:blend}}><g data-canvas-node-id={node.id} data-parent-id={node.parent_id ?? undefined} opacity={t.opacity} transform={rotation}>
        {original ? <image href={original.url} data-source-sha256={original.sha256}
          x={t.x} y={t.y} width={t.width} height={t.height} preserveAspectRatio="xMidYMid meet"/>
        : node.kind === "text" ? <text data-authored-width={t.width} data-text-origin={fromProfile ? "profile" : "source"} x={t.x} y={t.y+size*.88} fill={node.style.fill == null ? safePaint(ink, "#F2F4F3") : safePaint(node.style.fill, "#F2F4F3")}
          fontFamily={node.style.font_family === "IBM Plex Mono" ? '"IBM Plex Mono", ui-monospace, monospace' : '"Instrument Sans Variable", ui-sans-serif, system-ui, sans-serif'} fontSize={size} fontWeight={node.style.font_weight ?? 400}
          xmlSpace={runs?.length ? "preserve" : undefined}>
          {runs?.length
            ? styledLines?.map((line, index) => <tspan key={index} x={t.x} dy={index === 0 ? 0 : advance}>{inlineLine(line)}</tspan>)
              ?? inlineLine(runs)
            : textValue.split("\n").map((line,i) => <tspan key={i} x={t.x} dy={i===0?0:advance}>{line}</tspan>)}
        </text> : node.kind === "circle" ? <ellipse cx={t.x+t.width/2} cy={t.y+t.height/2} rx={t.width/2} ry={t.height/2} fill={safePaint(node.style.fill, "none")} stroke={safePaint(node.style.stroke, "none")} strokeWidth={node.style.stroke_width}/>
          : ["shape","rectangle"].includes(node.kind) ? <rect x={t.x} y={t.y} width={t.width} height={t.height} fill={safePaint(node.style.fill, "none")} stroke={safePaint(node.style.stroke, "none")} strokeWidth={node.style.stroke_width}/>
          : null}
      </g></g>;
    })}</g>
  </svg>;
}
