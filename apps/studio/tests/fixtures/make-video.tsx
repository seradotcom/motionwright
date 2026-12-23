/** A stand-in for the desktop app: no real permission, file or recording. */
import { StrictMode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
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
import MakeVideo from "../../src/video/MakeVideo";
import type { WebVideo } from "../../src/video/webVideo";

let project = structuredClone(fixtureProject);
project.revision = 4;
const deliverableId = project.deliverables[0].id;
const stream = "33333333-3333-4333-8333-333333333333";
const calls: { command: string; args: Record<string, unknown> }[] = [];
let video: WebVideo | null = null;
let destination: string | null = "/videos/Launch.mp4";
const root = createRoot(document.getElementById("render-root")!);
const render = () => flushSync(() => root.render(<StrictMode>
  <div style={{ maxInlineSize: 640, margin: "24px auto" }}>
    <MakeVideo project={project} deliverableId={deliverableId} desktopMode blocked={null}
      onOpenScene={sceneId => calls.push({ command: "open-scene", args: { sceneId } })} onConfigureRuntime={() => undefined} />
  </div>
</StrictMode>));

const clips = (done: number[]) => project.scenes.map((scene, index) => ({
  scene_id: scene.id, total: 100, done: done[index] ?? 0,
  state: (done[index] ?? 0) >= 100 ? "ready" as const : done[index] ? "recording" as const : "waiting" as const,
}));
const base = (phase: WebVideo["phase"]): WebVideo => ({
  request_id: "11111111-1111-4111-8111-111111111111", deliverable_id: deliverableId, revision: project.revision,
  phase, clips: clips([]), joined: 0, total: 1080, problem: null, video: null,
});
let copy: number[] | null = null;
const token = () => "2222222" + project.revision + "-2222-4222-8222-222222222222";

(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
  async invoke(command: string, args: Record<string, unknown>) {
    calls.push({ command, args: structuredClone(args) });
    if (command === "read_web_video") return structuredClone(video);
    if (command === "issue_effect_grant") return { token: "44444444-4444-4444-8444-444444444444" };
    if (command === "start_web_video") return structuredClone(video = base("working"));
    if (command === "stop_web_video") return structuredClone(video = { ...video!, phase: "stopping" });
    if (command === "choose_video_destination") return destination;
    if (command === "export_native_av_master") return { destination: (args.request as { destination: string }).destination };
    if (command === "review_native_av_master" && !(args.request as { stream?: boolean }).stream)
      return copy ?? new Promise(() => undefined);
    if (command === "review_native_av_master") return {
      schema: "motionwright.native-av-review/1", project_id: project.id, generation: project.generation, revision: project.revision,
      deliverable_id: deliverableId, export_token: (args.request as { export_token: string }).export_token, stream_token: stream,
      url: "http://motionwright-media.localhost/" + stream, sha256: "a".repeat(64), size_bytes: 9_573_000,
      max_range_bytes: 4 * 1024 * 1024, media_type: "video/mp4",
    };
    throw new Error("Unexpected command " + command);
  },
};
(window as unknown as Record<string, unknown>).fixture = {
  calls: (command: string) => calls.filter(call => call.command === command).map(call => call.args),
  scenes: () => project.scenes.map(scene => ({ id: scene.id, name: scene.name })),
  record: (done: number[], joined = 0) => { video = { ...base("working"), clips: clips(done), joined }; },
  finish: () => {
    video = { ...base("ready"), clips: clips(project.scenes.map(() => 100)), joined: 1080, video: {
      export_token: token(), current: true, bytes: 9_573_000, width: 1920, height: 1080, frames: 1080, fps_num: 30, fps_den: 1, has_sound: true,
    } };
  },
  fail: (code: string, detail: string) => {
    video = { ...base("failed"), problem: { scene_id: project.scenes[0].id, code, detail } };
  },
  copy: (bytes: number[]) => { copy = bytes; },
  stopped: () => { video = base("stopped"); },
  cancelPicker: () => { destination = null; },
  edit: () => {
    project = { ...project, revision: project.revision + 1 };
    if (video?.video) video = { ...video, video: { ...video.video, export_token: token(), current: false } };
    render();
  },
};
render();
