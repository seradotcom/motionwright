import { ariaKeyShortcuts, comboKeys, shortcutEntry } from "./shortcuts/registry";

const selector = "[data-studio-tooltip], [data-shortcut], button[aria-label]";
const hoverDelay = 420;
const focusDelay = 130;
const exitDelay = 150;
const margin = 8;
const gap = 6;
const descriptionId = "studio-control-help";

function controlAt(target: EventTarget | null) {
  const element = target instanceof Element ? target.closest(selector) : null;
  if (!(element instanceof HTMLElement)) return null;
  return labelFor(element) ? element : null;
}

function isIconOnlyWorkspaceControl(element: HTMLElement) {
  const label = element.querySelector(".workspace-tool-label");
  return (label !== null && label.getClientRects().length === 0)
    || (element.classList.contains("workspace-navigation-toggle") && element.getAttribute("aria-expanded") === "false");
}

function visibleText(element: HTMLElement) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const parts: string[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || !node.textContent?.trim()) continue;
    const box = parent.getBoundingClientRect();
    if (box.width > 1 && box.height > 1) parts.push(node.textContent);
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

function isTruncated(element: HTMLElement) {
  return [element, ...element.querySelectorAll<HTMLElement>("*")]
    .some(node => node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).textOverflow === "ellipsis");
}

/** A tooltip that repeats text the person can already read in full adds noise. */
function repeatsVisibleText(element: HTMLElement, label: string) {
  return visibleText(element) === label.replace(/\s+/g, " ").trim() && !isTruncated(element);
}

function labelFor(element: HTMLElement) {
  if (element.hasAttribute("data-suppress-studio-tooltip")) return "";
  return element.dataset.studioTooltip?.trim()
    || (!element.textContent?.trim() || element.dataset.shortcut ? element.getAttribute("aria-label") ?? visibleText(element) : "");
}

export function installStudioTooltips() {
  const lifetime = new AbortController();
  const events = { signal: lifetime.signal };
  const capture = { capture: true, ...events };
  let anchor: HTMLElement | null = null;
  let tooltip: HTMLSpanElement | null = null;
  let showTimer = 0;
  let hideTimer = 0;
  let hoverPoint: { x: number; y: number } | null = null;

  function dismiss() {
    window.clearTimeout(showTimer);
    window.clearTimeout(hideTimer);
    showTimer = hideTimer = 0;
    if (anchor && tooltip?.id === descriptionId) {
      const descriptions = (anchor.getAttribute("aria-describedby") ?? "").split(/\s+/);
      const remaining = descriptions.filter(id => id && id !== descriptionId);
      if (remaining.length) anchor.setAttribute("aria-describedby", remaining.join(" "));
      else anchor.removeAttribute("aria-describedby");
    }
    tooltip?.remove();
    tooltip = null;
    anchor = null;
    hoverPoint = null;
  }

  function queue(next: HTMLElement, delay: number, pointer?: PointerEvent) {
    window.clearTimeout(hideTimer);
    if (next === anchor && (tooltip || showTimer) && (pointer || !hoverPoint)) return;
    dismiss();
    anchor = next;
    if (pointer && isIconOnlyWorkspaceControl(next)) hoverPoint = { x: pointer.clientX, y: pointer.clientY };
    showTimer = window.setTimeout(() => {
      showTimer = 0;
      const label = labelFor(next);
      if (next !== anchor || !label || !next.getClientRects().length || next.matches("details[open] > summary")) return;
      const shortcut = next.dataset.shortcut ? shortcutEntry(next.dataset.shortcut) : undefined;
      if (!shortcut && repeatsVisibleText(next, label)) return;
      const bounds = next.getBoundingClientRect();
      if (bounds.bottom <= 0 || bounds.top >= window.innerHeight || bounds.right <= 0 || bounds.left >= window.innerWidth) return;

      const tip = document.createElement("span");
      tip.className = "studio-control-tooltip";
      const name = next.getAttribute("aria-label") ?? next.textContent?.trim();
      if (label === name) {
        tip.setAttribute("aria-hidden", "true");
      } else {
        tip.id = descriptionId;
        tip.setAttribute("role", "tooltip");
        const existing = next.getAttribute("aria-describedby");
        next.setAttribute("aria-describedby", existing ? existing + " " + descriptionId : descriptionId);
      }
      tip.textContent = label;
      /* Longer text explains something; it reads as a sentence, not as a control's name. */
      if (label.length > 40) tip.dataset.kind = "explain";
      if (shortcut) {
        const keys = document.createElement("span");
        keys.className = "shortcut-keys";
        keys.setAttribute("aria-hidden", "true");
        for (const key of comboKeys(shortcut.combos[0])) {
          const cap = document.createElement("kbd");
          cap.textContent = key;
          keys.append(cap);
        }
        tip.append(keys);
        if (!next.hasAttribute("aria-keyshortcuts")) next.setAttribute("aria-keyshortcuts", ariaKeyShortcuts(shortcut.id) ?? "");
      }
      const host = next.closest("dialog:modal") ?? document.fullscreenElement ?? document.body;
      host.append(tip);
      const size = tip.getBoundingClientRect();
      const point = hoverPoint;
      const fitsBelow = point ? point.y < size.height + margin + 8
        : bounds.bottom + gap + size.height + margin <= window.innerHeight;
      const preferredTop = point ? (fitsBelow ? point.y + 10 : point.y - size.height - 8)
        : (fitsBelow ? bounds.bottom + gap : bounds.top - gap - size.height);
      const preferredLeft = point
        ? (point.x + 12 + size.width + margin <= window.innerWidth ? point.x + 12 : point.x - 12 - size.width)
        : bounds.left + (bounds.width - size.width) / 2;
      tip.dataset.placement = fitsBelow ? "below" : "above";
      tip.style.left = Math.max(margin, Math.min(window.innerWidth - size.width - margin, preferredLeft)) + "px";
      tip.style.top = Math.max(margin, Math.min(window.innerHeight - size.height - margin, preferredTop)) + "px";
      tooltip = tip;
    }, delay);
  }

  function isOnTip(target: EventTarget | null) {
    return target instanceof Node && Boolean(tooltip?.contains(target));
  }

  document.addEventListener("pointerover", event => {
    if (event.pointerType !== "mouse") return;
    if (isOnTip(event.target)) window.clearTimeout(hideTimer);
    const next = controlAt(event.target);
    if (next) queue(next, hoverDelay, event);
  }, events);
  document.addEventListener("pointermove", event => {
    if (event.pointerType === "mouse" && showTimer && hoverPoint && event.target instanceof Node && anchor?.contains(event.target))
      hoverPoint = { x: event.clientX, y: event.clientY };
  }, events);
  document.addEventListener("pointerout", event => {
    if (!anchor || event.pointerType !== "mouse") return;
    const fromAnchor = event.target instanceof Node && anchor.contains(event.target);
    const remainsInside = event.relatedTarget instanceof Node && anchor.contains(event.relatedTarget);
    if ((!fromAnchor && !isOnTip(event.target)) || remainsInside || isOnTip(event.relatedTarget) ||
        anchor === document.activeElement && anchor.matches(":focus-visible")) return;
    window.clearTimeout(showTimer);
    showTimer = 0;
    window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(dismiss, exitDelay);
  }, events);
  document.addEventListener("focusin", event => {
    if (!(event.target instanceof HTMLElement) || !event.target.matches(":focus-visible")) return;
    const next = controlAt(event.target);
    if (next) queue(next, focusDelay);
  }, events);
  document.addEventListener("focusout", event => {
    if (event.target === anchor && !anchor?.matches(":hover") && !tooltip?.matches(":hover")) dismiss();
  }, events);
  document.addEventListener("pointerdown", dismiss, capture);
  document.addEventListener("click", dismiss, capture);
  document.addEventListener("scroll", dismiss, capture);
  document.addEventListener("fullscreenchange", dismiss, events);
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    if (tooltip && anchor && anchor === document.activeElement && labelFor(anchor)
        && anchor.matches(":focus-visible") && !anchor.matches("[role=separator]")) {
      event.preventDefault();
      event.stopPropagation();
    }
    dismiss();
  }, capture);
  window.addEventListener("resize", dismiss, events);
  window.addEventListener("blur", dismiss, events);
  return () => {
    lifetime.abort();
    dismiss();
  };
}
