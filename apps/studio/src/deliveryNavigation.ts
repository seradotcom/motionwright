import type { MouseEvent } from "react";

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
  | { kind: "repair"; sceneId: string; sceneTime: number; profileId: string; nodeId: string };

export function lastFramingTime(duration: number): number {
  return Math.max(0, Math.floor((duration - .001) * 1000) / 1000);
}

export function revealDeliverySection(target: HTMLElement): boolean {
  const viewport = target.closest<HTMLElement>(".workspace-scroll");
  if (!viewport) return false;
  const stickyNav = viewport.querySelector(".delivery-section-nav");
  const inset = Math.max(Number.parseFloat(getComputedStyle(target).scrollMarginTop) || 0,
    stickyNav ? stickyNav.getBoundingClientRect().height + 8 : 0);
  viewport.scrollTo({ top: viewport.scrollTop + target.getBoundingClientRect().top
    - viewport.getBoundingClientRect().top - inset, behavior: "auto" });
  target.focus({ preventScroll: true });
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
