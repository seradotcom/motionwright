import "./ui/index.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import EngineSetup from "./engine/EngineSetup";
import "./styles.css";
import "./ui/theme/shell.css";
import "./ui/theme/timeline.css";
import "./ui/theme/agent.css";
import "./ui/theme/overlays.css";
import "./ui/theme/transport.css";
import "./ui/theme/lanes.css";
import "./ui/theme/shortcuts.css";
import "./ui/theme/timeline-surface.css";
import "./ui/theme/settings.css";
import "./ui/theme/setup.css";
import "./ui/theme/program-player.css";
import "./ui/theme/states.css";
import "./ui/theme/components.css";
import "./ui/theme/forms.css";
import { installStudioTooltips } from "./studioControlTooltips";

let backdropPress: { dialog: HTMLDialogElement; pointer: number; released: boolean } | null = null;

function dialogBackdropAt(event: MouseEvent) {
  const dialog = event.target;
  if (!(dialog instanceof HTMLDialogElement) || !dialog.matches(":modal")) return null;

  const bounds = dialog.getBoundingClientRect();
  const outside = event.clientX < bounds.left || event.clientX >= bounds.right ||
    event.clientY < bounds.top || event.clientY >= bounds.bottom;
  return outside ? dialog : null;
}

document.addEventListener("pointerdown", event => {
  if (!event.isPrimary) return;
  const dialog = event.button === 0 ? dialogBackdropAt(event) : null;
  backdropPress = dialog ? { dialog, pointer: event.pointerId, released: false } : null;
}, true);

document.addEventListener("pointerup", event => {
  if (backdropPress?.pointer !== event.pointerId) return;
  if (backdropPress.dialog === dialogBackdropAt(event)) backdropPress.released = true;
  else backdropPress = null;
}, true);

document.addEventListener("pointercancel", event => {
  if (backdropPress?.pointer === event.pointerId) backdropPress = null;
}, true);

document.addEventListener("click", event => {
  const press = backdropPress;
  backdropPress = null;
  if (!press?.released || event.detail === 0 || press.dialog !== dialogBackdropAt(event)) return;

  const dialog = press.dialog as HTMLDialogElement & { requestClose?: () => void };
  event.stopPropagation();
  if (typeof dialog.requestClose === "function") dialog.requestClose();
  else if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
}, true);

/* Escape inside an open select list closes the list only, never the panel or dialog around it. */
function isOpenSelect(select: Element | null) {
  try { return Boolean(select?.matches(":open")); } catch { return false; }
}
document.addEventListener("keydown", event => {
  if (event.key !== "Escape" || !(event.target instanceof Element)) return;
  if (isOpenSelect(event.target.closest("select"))) event.stopPropagation();
}, true);

const removeStudioTooltips = installStudioTooltips();
import.meta.hot?.dispose(removeStudioTooltips);

createRoot(document.getElementById("root")!).render(
  <StrictMode><EngineSetup><App /></EngineSetup></StrictMode>,
);
