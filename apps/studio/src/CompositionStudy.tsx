import { useId } from "react";
import type { CameraState, CanvasNode } from "./types";
import { cameraSvgTransform } from "./canvasCamera";
import { isStaticNativeGroup, nativeGroupOrderIssue, staticNativeGroupAncestors } from "./nativeGroupHierarchy";
import { intersectRectangularClips } from "./canvasClip";
import { previewTransform } from "./canvasMotion";
import { canvasBlendStyle } from "./canvasBlend";
import { resolveCanvasRelations, type FollowClock } from "./canvasFollow";
function safePaint(value: string | null, fallback: string): string { return value && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value) ? value : fallback; }

function editorialWorldParentLinks(nodes: CanvasNode[]): Set<string> {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const links = new Set<string>();
  if (byId.size !== nodes.length) return links;

  // A link between drawable objects organizes the editor. Its saved project
  // geometry paints in scene order. Only skip that link in the study's group
  // check when the complete chain stays in drawable project coordinates.
  const isWorldDrawable = (node: CanvasNode) => node.coordinate_space === "project_pixels" &&
    ["circle", "rectangle", "shape", "text"].includes(node.kind);
  for (const node of nodes) {
    if (node.parent_id === null || !isWorldDrawable(node)) continue;
    const seen = new Set([node.id]);
    let parentId: string | null = node.parent_id;
    while (parentId !== null) {
      const parent = byId.get(parentId);
      if (!parent || !isWorldDrawable(parent) || seen.has(parent.id)) break;
      seen.add(parent.id);
      parentId = parent.parent_id;
    }
    if (parentId === null) links.add(node.id);
  }
  return links;
}

/** A DOM/SVG editorial study. Raster/native evidence is shown by the existing native frame stage. */
export default function CompositionStudy({ nodes, width=1920, height=1080, time, background, label, ink=null, textOverrides, imageSources, camera, relationClock, titleSpecimen, viewBox, thumbnail = false }: {
  nodes: CanvasNode[]; width?:number; height?:number; time:number; background:string; label:string; ink?:string|null;
  textOverrides?: Readonly<Record<string,string>>; camera?: CameraState; relationClock?: FollowClock;
  imageSources?: Readonly<Record<string,{url:string;sha256:string}>>;
  titleSpecimen?: { nodeId: string; fontFamily: string };
  viewBox?: readonly [number, number, number, number];
  thumbnail?: boolean;
}) {
  const prefix = "study-clip-" + useId().replace(/[^a-zA-Z0-9_-]/g, "_");
  const clipGroups = nodes.filter(node => node.kind === "clip_group" && isStaticNativeGroup(node));
  const clipIds = new Map(clipGroups.map((group, index) => [group.id, prefix + "-" + index]));
  const nativeHierarchyIssue = nativeGroupOrderIssue({ nodes });
  const worldParentLinks = nativeHierarchyIssue ? editorialWorldParentLinks(nodes) : new Set<string>();
  const hierarchyIssue = worldParentLinks.size
    ? nativeGroupOrderIssue({ nodes: nodes.map(node => worldParentLinks.has(node.id) ? { ...node, parent_id: null } : node) })
    : nativeHierarchyIssue;
  const alignment = resolveCanvasRelations(nodes, undefined, false, relationClock);
  if (hierarchyIssue) return !thumbnail ? <p className="production-error" role="alert" aria-label={label + " hierarchy unavailable"}>
    The saved hierarchy cannot be displayed: {hierarchyIssue} No flattened fallback was drawn.</p> : null;
  const unknownBlend = nodes.find(node => canvasBlendStyle(node.style.blend_mode) === null);
  if (unknownBlend) return !thumbnail ? <p className="production-error" role="alert" aria-label={label + " blend unavailable"}>
    The saved blend mode for {unknownBlend.name} cannot be displayed. No normal-blend fallback was drawn.</p> : null;
  if (alignment.issue) return !thumbnail ? <p className="production-error" role="alert" aria-label={label + " relation unavailable"}>The saved relation cannot be displayed: {alignment.issue}</p> : null;
  const cameraTransform = camera ? cameraSvgTransform(camera, width, height) : null;
  if (camera && cameraTransform === null) return !thumbnail ? <p className="production-error" role="alert" aria-label={label + " camera unavailable"}>The saved camera cannot be displayed. No terminal-pose fallback was drawn.</p> : null;
  return <svg className={thumbnail ? "scene-thumbnail-image" : "production-study"} viewBox={(viewBox ?? [0, 0, width, height]).join(" ")}
    role={thumbnail ? undefined : "img"} aria-label={thumbnail ? undefined : label} style={{isolation:"isolate"}}
    data-camera-center-x={camera?.center_x} data-camera-center-y={camera?.center_y}
    data-camera-zoom={camera?.zoom} data-camera-rotation={camera?.rotation_deg}>
    {worldParentLinks.size > 0 && <desc>Links between drawable objects preserve their saved project coordinates and layer order. Native Film requires Group or Clip ancestors.</desc>}
    {nodes.some(node => node.parent_id !== null && !worldParentLinks.has(node.id)) &&
      <desc>Static Group descendants retain saved world coordinates and every ancestor's rectangular Clip plane. Native Film defines authoritative transforms and relations.</desc>}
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
      const t = {...previewTransform(followTrack ? {...node,keyframes:followTrack} : node,time),
        ...alignment.positions.get(node.id)}, size = node.style.font_size ?? 30;
      // A selected DeliverableProfile override has the same precedence as
      // native Film's text_overrides. Even an explicitly empty override must
      // never be interpreted as "no override" and reveal the source copy.
      const fromProfile = Object.prototype.hasOwnProperty.call(textOverrides ?? {}, node.id);
      const textValue = fromProfile ? textOverrides![node.id] : node.text ?? "";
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
          fontFamily={titleSpecimen?.nodeId === node.id ? titleSpecimen.fontFamily : node.style.font_family === "IBM Plex Mono" ? '"IBM Plex Mono", ui-monospace, monospace' : '"Instrument Sans Variable", ui-sans-serif, system-ui, sans-serif'} fontSize={size} fontWeight={node.style.font_weight ?? 400}>
          {textValue.split("\n").map((line,i) => <tspan key={i} x={t.x} dy={i===0?0:size*(node.style.line_height ?? 1.12)}>{line}</tspan>)}
        </text> : node.kind === "circle" ? <ellipse cx={t.x+t.width/2} cy={t.y+t.height/2} rx={t.width/2} ry={t.height/2} fill={safePaint(node.style.fill, "none")} stroke={safePaint(node.style.stroke, "none")} strokeWidth={node.style.stroke_width}/>
          : ["shape","rectangle"].includes(node.kind) ? <rect x={t.x} y={t.y} width={t.width} height={t.height} fill={safePaint(node.style.fill, "none")} stroke={safePaint(node.style.stroke, "none")} strokeWidth={node.style.stroke_width}/>
          : null}
      </g></g>;
    })}</g>
  </svg>;
}
