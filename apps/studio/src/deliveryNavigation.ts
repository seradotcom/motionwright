import type { MouseEvent } from "react";
import type { CanvasNode, RationalTime, TranscriptSegment } from "./types";

export type DeliveryFramingSelection = {
  sceneId: string;
  sceneTime: number;
  profileId: string;
  comparisonProfileId: string;
};

export type DeliveryFramingResume = {
  selection: DeliveryFramingSelection;
  onResumed: () => void;
};

export type DeliveryCanvasTarget =
  | ({ kind: "comparison" } & DeliveryFramingSelection)
  | { kind: "setup"; sceneId: string; sceneTime: number; profileId: string }
  | { kind: "repair"; sceneId: string; sceneTime: number; profileId: string; nodeId: string; opacityKeyAt?: RationalTime };

export interface FilmOpacityRepair {
  sceneId: string;
  nodeId: string;
  revision: number;
  at: RationalTime;
}

export function formatSceneKeyTime(at: RationalTime): string {
  return (at.den === "1" ? at.num : at.num + "/" + at.den) + " s";
}

export function findPartialOpacityKey(node: CanvasNode | null | undefined, at: RationalTime | null | undefined) {
  return at ? node?.keyframes.find(key => key.property === "opacity" && key.at.num === at.num
    && key.at.den === at.den && key.value > 0 && key.value < 1) : undefined;
}

export interface DeliveryCaptionCue {
  kind: "cue";
  profileId: string;
  takeId: string;
  segmentId: string;
  code: string;
  start: RationalTime;
  end: RationalTime;
  contents: string;
}
export interface DeliveryCaptionTranscript {
  kind: "transcript";
  profileId: string;
  takeId: string | null;
}

export type DeliveryCaptionTarget = DeliveryCaptionCue | DeliveryCaptionTranscript;
export type DeliveryAudioTarget = DeliveryCaptionTarget | { kind: "voice"; profileId: string; takeId: string };

export interface DeliveryAudioTargetsEntry {
  profileId: string;
  onReturn: () => void;
}

export interface OriginalMixTargetsResume {
  profileId: string;
  onResumed: () => void;
}

export interface DeliveryCaptionResume {
  target: DeliveryCaptionTarget;
  firstCue?: DeliveryCaptionCue;
  onResumed: () => void;
}

const captionCueContents = (segment: TranscriptSegment) => JSON.stringify([segment.text, segment.alignment, segment.emphasis ?? []]);

export function deliveryCaptionCue(profileId: string, segment: TranscriptSegment, code: string): DeliveryCaptionCue {
  return { kind: "cue", profileId, takeId: segment.voice_track_id, segmentId: segment.id,
    code, start: segment.start, end: segment.end, contents: captionCueContents(segment) };
}

export function sameDeliveryCaptionCue(segment: TranscriptSegment, source: DeliveryCaptionCue): boolean {
  return segment.id === source.segmentId && segment.voice_track_id === source.takeId
    && segment.start.num === source.start.num && segment.start.den === source.start.den
    && segment.end.num === source.end.num && segment.end.den === source.end.den
    && captionCueContents(segment) === source.contents;
}

export function lastFramingTime(duration: number): number {
  return Math.max(0, Math.floor((duration - .001) * 1000) / 1000);
}

export function deliveryStickyInset(viewport: Element): number {
  const navigation = viewport.querySelector(".delivery-section-nav");
  if (!navigation) return 0;
  const preview = viewport.querySelector(".delivery-preview-host");
  const previewHeight = preview && getComputedStyle(preview).getPropertyValue("--delivery-preview-stacked").trim() === "1"
    ? preview.getBoundingClientRect().height : 0;
  return navigation.getBoundingClientRect().height + previewHeight + 8;
}

export function revealDeliverySection(target: HTMLElement, focusTarget: HTMLElement = target): boolean {
  const viewport = target.closest<HTMLElement>(".workspace-scroll");
  if (!viewport) return false;
  // Open every enclosing disclosure, so a target inside "Other formats" is never left hidden.
  for (let disclosure = focusTarget.closest<HTMLDetailsElement>("details[data-delivery-disclosure]"); disclosure;
    disclosure = disclosure.parentElement?.closest<HTMLDetailsElement>("details[data-delivery-disclosure]") ?? null) {
    disclosure.open = true;
  }
  const inset = Math.max(Number.parseFloat(getComputedStyle(target).scrollMarginTop) || 0, deliveryStickyInset(viewport));
  // Round down so a target on a fractional offset is never clipped under the sticky edge.
  viewport.scrollTo({ top: Math.floor(viewport.scrollTop + target.getBoundingClientRect().top
    - viewport.getBoundingClientRect().top - inset), behavior: "auto" });
  focusTarget.focus({ preventScroll: true });
  return true;
}

export function jumpToDeliverySection(event: MouseEvent<HTMLAnchorElement>) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const hash = event.currentTarget.hash;
  const target = document.getElementById(hash.slice(1));
  if (!target || !revealDeliverySection(target)) return;
  event.preventDefault();
  window.history.replaceState(window.history.state, "", hash);
}
