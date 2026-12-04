const selector = "[data-studio-tooltip], button[aria-label]";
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

function labelFor(element: HTMLElement) {
  if (element.hasAttribute("data-suppress-studio-tooltip")) return "";
  return element.dataset.studioTooltip?.trim()
    || (!element.textContent?.trim() ? element.getAttribute("aria-label") ?? "" : "");
}

export function installStudioTooltips() {
  const lifetime = new AbortController();
  const events = { signal: lifetime.signal };
  const capture = { capture: true, ...events };
  let anchor: HTMLElement | null = null;
  let tooltip: HTMLSpanElement | null = null;
  let showTimer = 0;
  let hideTimer = 0;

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
  }

  function queue(next: HTMLElement, delay: number) {
    window.clearTimeout(hideTimer);
    if (next === anchor && (tooltip || showTimer)) return;
    dismiss();
    anchor = next;
    showTimer = window.setTimeout(() => {
      showTimer = 0;
      const label = labelFor(next);
      if (next !== anchor || !label || !next.getClientRects().length || next.matches("details[open] > summary")) return;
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
      const host = next.closest("dialog:modal") ?? document.fullscreenElement ?? document.body;
      host.append(tip);
      const size = tip.getBoundingClientRect();
      const fitsBelow = bounds.bottom + gap + size.height + margin <= window.innerHeight;
      const preferredTop = fitsBelow ? bounds.bottom + gap : bounds.top - gap - size.height;
      tip.dataset.placement = fitsBelow ? "below" : "above";
      tip.style.left = Math.max(margin, Math.min(window.innerWidth - size.width - margin,
        bounds.left + (bounds.width - size.width) / 2)) + "px";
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
    if (next) queue(next, hoverDelay);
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
