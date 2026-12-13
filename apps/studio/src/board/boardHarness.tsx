/**
 * Development harness for screenshots and browser tests of the board. Opened
 * from harness-board.html by the dev server; not part of the app build.
 * Query: ?theme=light, ?empty=1 (no cards), ?assets=0 (a project without media).
 */
import "../ui/index.css";
import { StrictMode, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "../styles.css";
import "../ui/theme/shell.css";
import "../ui/theme/overlays.css";
import "../ui/theme/components.css";
import "../ui/theme/forms.css";
import "../ui/theme/setup.css";
import BoardWorkspace from "../BoardWorkspace";
import { installStudioTooltips } from "../studioControlTooltips";
import type { Project } from "../types";
import fixture from "./fixtures/planning-board-v1.json";
import { createBoardItem, emptyBoard } from "./boardModel";
import type { PlanningBoardDocument } from "./planningBoardContract";
import { BoardConflictError, memoryPlanningBoardStore, type PlanningBoardStore } from "./planningBoardStore";

const params = new URLSearchParams(window.location.search);
if (params.get("theme") === "light") document.documentElement.dataset.theme = "light";
const empty = params.get("empty") === "1";
const withAssets = params.get("assets") !== "0";
/** Adds a frame whose scene is not in this branch and drafts whose arrows branch, for "Order unclear". */
const extras = params.get("extras") === "1";
/** Adds parts of one scene (beside a linked scene and among Drafts) and an alternative version. */
const relations = params.get("relations") === "1";
/** Adds 14 media cards and notes across a linked scene, a Draft and no scene, for "By kind" and "All media". */
const library = params.get("library") === "1";

const project = {
  id: fixture.project_id,
  generation: "harness",
  revision: 12,
  title: "Launch film",
  active_branch: "main",
  scenes: empty ? [] : [{ id: "b2000000-0000-4000-8000-000000000001", name: "Opening" }],
  assets: withAssets ? [
    { id: "c3000000-0000-4000-8000-000000000001", name: "table-hero.png", media_type: "image/png", content_sha256: null, source_revision: null },
    { id: "c3000000-0000-4000-8000-000000000002", name: "turntable.mp4", media_type: "video/mp4", content_sha256: null, source_revision: null },
    { id: "c3000000-0000-4000-8000-000000000003", name: "room-tone.wav", media_type: "audio/wav", content_sha256: null, source_revision: null },
  ] : [],
} as unknown as Project;

declare global {
  interface Window {
    boardHarness?: {
      asked: { prompt: string; itemIds: string[]; prepared: boolean }[];
      /** The relations sent with the last request, as "kind from>to". */
      relations: string[];
      opened: string[];
      /** The next save fails this way, to check rollback and reload. */
      failNext: "conflict" | "error" | null;
      /** Adds a project scene, as the editor would. */
      addScene?: (name: string) => void;
      /** The next "Create scene" fails with this message. */
      failCreate: string | null;
    };
  }
}
window.boardHarness = { asked: [], relations: [], opened: [], failNext: null, failCreate: null };

function Harness() {
  const store = useMemo(() => memoryPlanningBoardStore(id => {
    if (empty) return emptyBoard(id);
    const doc = structuredClone(fixture) as PlanningBoardDocument;
    if (withAssets) {
      doc.items.push(createBoardItem("audio", { id: "harness-audio", x: 520, y: 520, seq: doc.next_seq, asset_id: "c3000000-0000-4000-8000-000000000003" }));
      doc.next_seq += 1;
    }
    if (extras) {
      const ids = ["f6000000-0000-4000-8000-000000000001", "f6000000-0000-4000-8000-000000000002", "f6000000-0000-4000-8000-000000000003"];
      doc.items.push(createBoardItem("scene_frame", { id: ids[0], x: 0, y: 900, seq: doc.next_seq++, text: "Alternate ending", scene_id: "e9000000-0000-4000-8000-000000000009" }));
      doc.items.push(createBoardItem("scene_frame", { id: ids[1], x: 736, y: 900, seq: doc.next_seq++, text: "Teaser" }));
      doc.items.push(createBoardItem("scene_frame", { id: ids[2], x: 1472, y: 900, seq: doc.next_seq++, text: "Outro" }));
      const reveal = "a1000000-0000-4000-8000-000000000002";
      doc.arrows.push({ id: "f7000000-0000-4000-8000-000000000001", from: reveal, to: ids[1], kind: "then", label: "" });
      doc.arrows.push({ id: "f7000000-0000-4000-8000-000000000002", from: reveal, to: ids[2], kind: "then", label: "Cut to black" });
    }
    if (library) {
      const opening = "a1000000-0000-4000-8000-000000000001", reveal = "a1000000-0000-4000-8000-000000000002";
      const assets = ["c3000000-0000-4000-8000-000000000001", "c3000000-0000-4000-8000-000000000002", "c3000000-0000-4000-8000-000000000003"];
      const kinds = ["image", "video", "audio"] as const;
      for (let index = 0; index < 14; index += 1) {
        const kind = kinds[index % 3];
        const parent = index % 4 === 0 ? null : index % 2 === 0 ? opening : reveal;
        doc.items.push({ ...createBoardItem(kind, { id: "fa000000-0000-4000-8000-" + String(index + 1).padStart(12, "0"), x: 2000 + index * 260, y: 1200,
          seq: doc.next_seq++, asset_id: assets[index % 3], parent }), text: kind === "audio" ? "" : "Take " + (index + 1) });
      }
      for (const [index, text] of ["Keep the light low", "Music enters on the reveal", "Ask for the wide shot"].entries()) {
        doc.items.push({ ...createBoardItem("note", { id: "fb000000-0000-4000-8000-" + String(index + 1).padStart(12, "0"), x: 2000 + index * 260, y: 1500,
          seq: doc.next_seq++, parent: index === 1 ? reveal : null }), text });
      }
    }
    if (relations) {
      const opening = "a1000000-0000-4000-8000-000000000001";
      const ids = ["f8000000-0000-4000-8000-000000000001", "f8000000-0000-4000-8000-000000000002", "f8000000-0000-4000-8000-000000000003",
        "f8000000-0000-4000-8000-000000000004"];
      // Below the extra frames when both are asked for, so no two frames share a place.
      const row = extras ? 1800 : 900;
      doc.items.push(createBoardItem("scene_frame", { id: ids[0], x: 0, y: row, seq: doc.next_seq++, text: "Opening, close" }));
      doc.items.push(createBoardItem("scene_frame", { id: ids[1], x: 736, y: row, seq: doc.next_seq++, text: "The door" }));
      doc.items.push(createBoardItem("scene_frame", { id: ids[2], x: 1472, y: row, seq: doc.next_seq++, text: "Inside" }));
      doc.items.push(createBoardItem("scene_frame", { id: ids[3], x: 1472, y: 0, seq: doc.next_seq++, text: "Arrival at night" }));
      doc.arrows.push({ id: "f9000000-0000-4000-8000-000000000001", from: opening, to: ids[0], kind: "same_scene", label: "" });
      doc.arrows.push({ id: "f9000000-0000-4000-8000-000000000002", from: ids[1], to: ids[2], kind: "same_scene", label: "Through the door" });
      doc.arrows.push({ id: "f9000000-0000-4000-8000-000000000003", from: opening, to: ids[3], kind: "alternative", label: "Night exterior" });
    }
    return doc;
  }), []);
  const flaky = useMemo<PlanningBoardStore>(() => ({
    load: id => store.load(id),
    apply: async request => {
      const failure = window.boardHarness!.failNext;
      window.boardHarness!.failNext = null;
      if (failure === "conflict") throw new BoardConflictError();
      if (failure === "error") throw new Error("The disk is full.");
      return store.apply(request);
    },
  }), [store]);
  const [, setTick] = useState(0);
  const [current, setCurrent] = useState(project);
  const addScene = (name: string) => {
    const id = "e5000000-0000-4000-8000-" + String(current.scenes.length + 1).padStart(12, "0");
    setCurrent(before => ({ ...before, scenes: [...before.scenes, { id, name }] } as unknown as Project));
    return id;
  };
  window.boardHarness!.addScene = name => { addScene(name); };
  return <div style={{ position: "fixed", inset: 0, display: "flex" }}>
    <BoardWorkspace project={current} store={flaky}
      onCreateScene={async name => {
        await new Promise(resolve => setTimeout(resolve, 150));
        const failure = window.boardHarness!.failCreate;
        window.boardHarness!.failCreate = null;
        if (failure) throw new Error(failure);
        return addScene(name);
      }}
      onRenameScene={async (sceneId, name) => {
        await new Promise(resolve => setTimeout(resolve, 80));
        setCurrent(before => ({ ...before, scenes: before.scenes.map(scene => scene.id === sceneId ? { ...scene, name } : scene) } as unknown as Project));
      }}
      onOpenInEditor={sceneId => { window.boardHarness!.opened.push(sceneId); setTick(tick => tick + 1); }}
      agentOpen={params.get("agent") === "open"}
      onOpenAgent={() => { window.boardHarness!.asked.push({ prompt: "", itemIds: [], prepared: false }); setTick(tick => tick + 1); }}
      onAskAgent={(prompt, board, report, relations = []) => {
        window.boardHarness!.asked.push({ prompt, itemIds: board.map(item => item.id), prepared: !!report });
        window.boardHarness!.relations = relations.map(relation => relation.kind + " " + relation.from.id + ">" + relation.to.id);
        setTick(tick => tick + 1);
        // ?agent=none: nothing to send to; otherwise a connected agent takes it.
        if (report) setTimeout(() => report(params.get("agent") === "none"
          ? { state: "no-agent", message: "No agent connected. Your request stays in the Agent until one is." }
          : { state: "sent", message: "Sent to Local agent" }), 200);
      }} />
  </div>;
}

installStudioTooltips();
createRoot(document.getElementById("root")!).render(<StrictMode><Harness /></StrictMode>);
