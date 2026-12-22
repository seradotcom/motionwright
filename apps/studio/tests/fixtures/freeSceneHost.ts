/** A stand-in for the desktop app: pages are real scene pages, saving is in memory. */
import "../../src/ui/index.css";
import "../../src/styles.css";
import "../../src/ui/theme/shell.css";
import "../../src/ui/theme/timeline.css";
import "../../src/ui/theme/agent.css";
import "../../src/ui/theme/overlays.css";
import "../../src/ui/theme/transport.css";
import "../../src/ui/theme/lanes.css";
import "../../src/ui/theme/shortcuts.css";
import "../../src/ui/theme/timeline-surface.css";
import "../../src/ui/theme/settings.css";
import "../../src/ui/theme/setup.css";
import "../../src/ui/theme/program-player.css";
import "../../src/ui/theme/states.css";
import "../../src/ui/theme/components.css";
import "../../src/ui/theme/forms.css";
import { fixtureProject } from "../../src/fixture";
import { adjustedWith, controlValue, freeSceneOf, sameTarget, type FreeScene, type FreeSceneChange, type FreeSceneEdit,
  type FreeSceneSource } from "../../src/freeScene/freeScene";
import { peekTimelineRedo, peekTimelineUndo, recordTimelineEdit, settleTimelineUndo, type TimelineEdit } from "../../src/timelineEdits";
import { seconds, type Change, type Project } from "../../src/types";

const markup = `<!doctype html><html><head><style>
  h1 { position: absolute; left: 160px; top: 200px; margin: 0; font-size: 120px; color: rgb(255, 255, 255); }
  #card { position: absolute; left: 960px; top: 540px; width: 400px; height: 300px; background: rgb(30, 144, 255); }
</style></head><body><h1 id="title"></h1><div id="card"></div>
<script>
  document.getElementById("title").textContent = mw.values.title;
  document.getElementById("card").animate([{ transform: "translateX(0)" }, { transform: "translateX(200px)" }], { duration: 4000, fill: "both" });
</script></body></html>`;
const source: FreeSceneSource = {
  engine: "html", entry: "index.html", files: [{ path: "index.html", text: markup }],
  parts: [{ id: "title", label: "Title", target: { kind: "element", selector: "#title" } },
    { id: "card", label: "Card", target: { kind: "element", selector: "#card" } }],
  controls: [{ id: "title", label: "Headline", part: "title", value: { kind: "text" }, default: "Hello" }],
};

const start = (): Project => {
  const project = structuredClone(fixtureProject);
  const scene = project.scenes[0]!;
  scene.renderer = "web";
  project.locks = [];
  scene.duration = { num: "4", den: "1" };
  project.production_design = { ...project.production_design!, free_scenes: [{
    scene_id: scene.id, current: { number: 1, author: "agent", note: "Opening title", source } }] };
  return project;
};
const patched = (from: FreeSceneSource, code: FreeSceneEdit["code"]): FreeSceneSource => ({
  ...from,
  files: [...from.files.filter(file => !code.remove_files?.includes(file.path) && !code.files?.some(next => next.path === file.path)), ...code.files ?? []],
});
const renewed = (free: FreeScene, author: "agent" | "person", note: string, next: FreeSceneSource): FreeScene => ({
  ...free, previous: [...free.previous ?? [], free.current], current: { number: free.current.number + 1, author, note, source: next },
});
/** The part of the project's own rules these screens rely on. */
function saved(project: Project, change: Change): Project {
  const next = structuredClone(project), scenes = next.production_design!.free_scenes!;
  const write = (sceneId: string, edit: (free: FreeScene) => FreeScene) => {
    const index = scenes.findIndex(free => free.scene_id === sceneId);
    scenes[index] = edit(scenes[index]!);
  };
  const free = change as FreeSceneChange;
  if (free.type === "adjust_free_scene") write(free.scene_id, item => ({ ...item, adjustments: adjustedWith(
    (item.adjustments ?? []).filter(own => !free.clear.some(key => sameTarget(key.target, own.target) && (!key.property || key.property === own.property))), free.set) }));
  else if (free.type === "set_free_scene_value") write(free.scene_id, item => {
    const { [free.control_id]: _, ...values } = item.values ?? {};
    const control = item.current.source.controls?.find(own => own.id === free.control_id);
    return { ...item, values: free.value === null || free.value === control?.default ? values : { ...values, [free.control_id]: free.value } };
  });
  else if (free.type === "edit_free_scenes") for (const edit of free.scenes) {
    const id = edit.scene_id ?? crypto.randomUUID(), empty: FreeSceneSource = { engine: "html", entry: "index.html", files: [] };
    if (edit.new) next.scenes.push({ ...structuredClone(next.scenes[0]!), id, name: edit.new.name, nodes: [], beats: [] });
    const scene = next.scenes.find(item => item.id === id)!;
    scene.renderer = "web";
    if (edit.seconds) scene.duration = { num: String(edit.seconds * 1000), den: "1000" };
    if (!scenes.some(item => item.scene_id === id)) {
      scenes.push({ scene_id: id, current: { number: 1, author: free.author, note: edit.note ?? "", source: patched(empty, edit.code) } });
      continue;
    }
    write(id, item => renewed(item, free.author, edit.note ?? "", patched(item.current.source, edit.code)));
  } else if (free.type === "restore_free_scenes") for (const back of free.scenes) {
    if (back.to.kind === "without_scene") {
      next.scenes = next.scenes.filter(scene => scene.id !== back.scene_id);
      next.production_design!.free_scenes = scenes.filter(item => item.scene_id !== back.scene_id);
    } else if (back.to.kind === "without_code") next.production_design!.free_scenes = scenes.filter(item => item.scene_id !== back.scene_id);
    else write(back.scene_id, item => {
    const number = back.to.kind === "version" ? back.to.number : 0, version = item.previous?.find(own => own.number === number);
    const restored = version ? renewed(item, version.author, version.note, version.source) : item;
    return { ...restored, values: back.values ?? restored.values };
    });
  }
  else throw new Error("Unexpected change " + change.type);
  next.revision += 1;
  return next;
}

let project = start();
export const savedProject = () => project;
const changes: Change[] = [];
/** Other commands a screen needs. */
let answer = (command: string, _args: Record<string, unknown>): unknown => { throw new Error("Unexpected command " + command); };
export const answerWith = (next: typeof answer) => { answer = next; };
const pages = new Map<string, { files: Record<string, string>; config: unknown }>();
const addresses = new Map<string, string>();
(window as unknown as Record<string, unknown>).isTauri = true;
(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
  async invoke(command: string, args: { request: { scene_ids: string[]; version: number | null; changes: FreeSceneEdit[] } }) {
    if (command !== "open_scene_preview") return answer(command, args as unknown as Record<string, unknown>);
    const { scene_ids: ids, version, changes: edits } = args.request;
    const now = saved(project, { type: "edit_free_scenes", author: "agent", scenes: edits });
    const added = now.scenes.slice(project.scenes.length).map(scene => scene.id);
    const wanted = [...new Set([...ids, ...edits.flatMap(edit => edit.scene_id ?? []), ...added])];
    return wanted.map(id => {
      const scene = now.scenes.find(item => item.id === id)!, free = freeSceneOf(now, id)!;
      const { source: code } = free.previous?.find(item => item.number === version) ?? free.current;
      const index = edits.findIndex(edit => edit.scene_id === id || edit.new?.name === scene.name);
      const length = seconds(scene.duration);
      const page = {
        files: Object.fromEntries(code.files.map(file => [file.path, file.text])),
        config: {
          composition: "motionwright-scene", width: 1920, height: 1080, fps: 30, duration: length, seed: 1, canvas: null, captions: null,
          values: Object.fromEntries((code.controls ?? []).map(control => [control.id, controlValue(free, control)])),
          adjustments: (free.adjustments ?? []).filter(item => item.property === "text"), parts: code.parts ?? [],
        },
      };
      const content = JSON.stringify(page), address = addresses.get(content) ?? crypto.randomUUID();
      addresses.set(content, address);
      pages.set(address, page);
      return {
        scene_id: id, name: scene.name, start_seconds: 0, seconds: length, width: 1920, height: 1080, fps: 30, problem: null,
        touched: index < 0 ? null : { index, is_new: Boolean(edits[index]!.new), lost_controls: [] },
        url: "http://motionwright-scene.localhost/" + address + "/index.html",
      };
    });
  },
};

let refresh = () => undefined as void;
export const onChange = (next: () => void) => { refresh = next; };
const apply = (change: Change) => { changes.push(structuredClone(change)); project = saved(project, change); refresh(); };
export const commitEdit = async (edit: TimelineEdit) => { apply(edit.redo(project)); recordTimelineEdit(project, edit); };
export const step = (direction: "undo" | "redo") => {
  const edit = direction === "undo" ? peekTimelineUndo(project) : peekTimelineRedo(project);
  if (!edit) return;
  apply(edit[direction](project));
  settleTimelineUndo(project, direction);
};
(window as unknown as Record<string, unknown>).freeScene = {
  page: (address: string) => pages.get(address),
  changes: () => changes,
  scenes: () => project.scenes.map(({ id, name }) => ({ id, name })),
  free: () => freeSceneOf(project, project.scenes[0]!.id),
};
