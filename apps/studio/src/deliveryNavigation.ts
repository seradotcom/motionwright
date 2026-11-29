import type { MouseEvent } from "react";

export function revealDeliverySection(target: HTMLElement): boolean {
  const viewport = target.closest<HTMLElement>(".workspace-scroll");
  if (!viewport) return false;
  const inset = Number.parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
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
