import type { CanvasKeyframe, CanvasNode, CanvasTransform, MotionInterpolation, MotionProperty, NodeProperty, RationalTime } from "./types";
import { seconds } from "./types";

/** Literal shape orientation; exact motion admission owns channel timing. */
export function nativeShapeRotation(node: CanvasNode): boolean {
  return ["shape","rectangle","circle"].includes(node.kind) &&
    node.coordinate_space==="project_pixels" &&
    node.relations.length===0 && node.style.blend_mode==="normal" && node.opacity===1 &&
    Number.isFinite(node.rotation_deg) && node.rotation_deg!==0 && Math.abs(node.rotation_deg)<=360 &&
    node.width>0 && node.height>0;
}

export function nativeConstantShapeRotation(node: CanvasNode): boolean {
  return nativeShapeRotation(node) && node.keyframes.every(key => key.property !== "rotation_deg");
}
export function nativeStaticShapeRotation(node: CanvasNode): boolean {
  return nativeShapeRotation(node) && node.keyframes.length === 0;
}

export function keyframeFitsSceneDuration(
  key: Pick<CanvasKeyframe, "at" | "property" | "interpolation" | "value">,
  duration: RationalTime,
): boolean {
  const numerator = BigInt(key.at.num);
  const denominator = BigInt(key.at.den);
  if (numerator < 0n || denominator <= 0n) return false;
  const delta = numerator * BigInt(duration.den) - BigInt(duration.num) * denominator;
  return delta < 0n || (delta === 0n && key.interpolation !== "hold"
    && (key.property !== "opacity" || key.value === 0 || key.value === 1));
}

export const motionProperties: MotionProperty[] = ["x", "y", "width", "height", "rotation_deg", "opacity"];
export function easedProgress(progress: number, interpolation: MotionInterpolation): number {
  if (interpolation === "hold") return 0;
  if (interpolation === "ease_in_out") return progress * progress * (3 - 2 * progress);
  if (interpolation === "ease_out_cubic") return 1 - Math.pow(1 - progress, 3);
  return progress;
}
/** Editorial sampling; a native frame is authoritative for font/raster appearance. */
export function previewTransform(node: CanvasNode, playhead: number): CanvasTransform {
  const output: CanvasTransform = { x:node.x,y:node.y,width:node.width,height:node.height,rotation_deg:node.rotation_deg,opacity:node.opacity };
  for (const property of motionProperties) {
    const keys = node.keyframes.filter(key => key.property === property).sort((a,b) => seconds(a.at)-seconds(b.at));
    let fromValue = output[property], fromTime = 0;
    for (const key of keys) {
      const keyTime = seconds(key.at);
      if (playhead < keyTime) {
        const span = keyTime - fromTime;
        if (span <= 0) break;
        const progress = Math.max(0,Math.min(1,(playhead-fromTime)/span));
        output[property] = fromValue + (key.value-fromValue)*easedProgress(progress,key.interpolation);
        break;
      }
      fromValue = key.value; fromTime = keyTime; output[property] = key.value;
    }
  }
  return output;
}

export function motionPropertyLock(property: MotionProperty): NodeProperty {
  if (property === "x" || property === "y") return "position";
  if (property === "width" || property === "height") return "size";
  if (property === "rotation_deg") return "rotation";
  return "opacity";
}
