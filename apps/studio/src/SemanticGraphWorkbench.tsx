import { useEffect, useId, useRef, useState, type Ref } from "react";
import { ExpandedStudyDialog } from "./ExpandedStudy";
import { lastFramingTime } from "./deliveryNavigation";
import { seconds } from "./types";
import "./semantic-graph-workspace.css";
import type { DeliverableProfile, Project, RationalTime, ReviewAnchor, Scene } from "./types";
import { graphPreviewFontFamily, graphPreviewFontLicense, graphPreviewMissingCodepoints, graphPreviewText, loadGraphPreviewFont } from "./semanticGraphFonts";
import { GRAPH_LIMITS, graphAdmissionIssue, graphEdgeLabelBox, graphEdgePoints, graphFrameTime, graphFromRaw, graphLockIssue, graphPreviewClock, graphReviewAnchor,
  graphSame, graphSourceSnapshot, graphSuggestedFlowEventSlot, graphToRaw, graphUuid, newSemanticGraph,
  graphInitialSelection,newCraftSemanticGraph,semanticGraphs, validateSemanticGraphShape } from "./semanticGraph";
import type { GraphAuthoringContext, GraphContent, GraphRaw, GraphTargetBinding, SemanticGraph, SemanticGraphChange } from "./semanticGraph";
import { acknowledgeGraphDraft, assertGraphCustody, assertGraphRecoverySource, createGraphDraft, decodeGraphCopy, discardGraphCopy, editGraphDraft, failGraphSubmission,
  forkGraphCopy, graphDraftScope, graphDownload, graphHasWork, graphOutcomeMatches, graphUnconfirmed, rejectGraphSubmission,
  inspectGraphOutcome, mergeGraphDraft, prepareGraphSubmission, readGraphCopies, readGraphRecoverySource, reconcileGraphDraft, recoverGraphRead, releaseGraphOutcome,
  reviewGraphDraft, writeGraphCopy, GRAPH_RECOVERY_PREFIX } from "./semanticGraphDraft";
import type { GraphCustody, GraphDraft, GraphOutcomeReview, GraphOutcomeTransport, GraphRecoveryEntry, GraphRecoveryObservation } from "./semanticGraphDraft";
import { settleGraphMutation, unknownGraphMutationFailure } from "./semanticGraphMutationError";
import type { GraphMutationFailure } from "./semanticGraphMutationError";
import { decodeGraphContextFailure } from "./semanticGraphContextFailure";
import type { GraphContextFailure } from "./semanticGraphContextFailure";
import { DisclosureChevron } from "./ui";

export interface SemanticGraphWorkbenchProps {
  project: Project; scene: Scene | null; displayProfile: DeliverableProfile | null; busy: boolean;
  commit: (change: SemanticGraphChange, requestId: string) => Promise<Project>;
  /** Actual service read model through the existing transport; null means unsupported. */
  readContext: ((project: Project, sceneId: string, profileId: string) => Promise<GraphAuthoringContext>) | null;
  outcomeTransport: GraphOutcomeTransport;
  refreshProject: () => Promise<Project>;
  openReview: (anchor: ReviewAnchor) => void;
  playhead?: number;
  onSeek?: (absoluteSeconds: number) => void;
  headingRef?: Ref<HTMLHeadingElement>;
  openRender?: (profileId: string) => void;
  /** Explicit library navigation only; does not admit or replace any source. */
  preferredKind?:GraphContent["kind"];
}
interface GraphSession {
  draft: GraphDraft; custody: GraphCustody; error: string | null; backupError: string | null; recoveryProblem: string | null;
  recoveryObservation: GraphRecoveryObservation; editedWhileRecoveryBlocked: string[];
  notice: string | null; inFlight: boolean; preparing: boolean; copies: GraphRecoveryEntry[]; copiesLimited: boolean;
  observedAck: { id: string; receipt: Project } | null; notify?: () => void;
}
interface GraphIdentity { id: string; problem: string | null; pendingOriginal?: boolean; unavailableSavedRoot?: boolean }
interface GraphContextFailureObservation {
  failure: GraphContextFailure; source: ReturnType<typeof graphSourceSnapshot>;
  sceneId: string; profileId: string; sequence: number; token: number;
}
const sessions = new Map<string, GraphSession>(), newIds = new Map<string, GraphIdentity>();
const initialRecoveryFailures = new Map<string, { reason: unknown; observation: GraphRecoveryObservation }>();
// Only an observed original removal can enter this in-runtime recovery roster.
const failedRetirements = new Map<string, string>();
const message = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const clone = <T,>(value: T): T => structuredClone(value);
const notify = (session: GraphSession) => session.notify?.();
function copies(session: GraphSession) {
  try {
    const observed = session.recoveryObservation;
    const result = readGraphCopies(window.localStorage, session.draft.scope, (writerId, raw) => {
      if (session.recoveryProblem && observed.pointerObserved && writerId === observed.pointer) {
        if (observed.rawObserved && observed.raw !== raw) throw new Error("The observed original Graph recovery bytes changed. The original read remains retained for download.");
        // Retain this observation even if enumeration fails on a later entry.
        observed.raw = raw; observed.rawObserved = true;
      }
    });
    session.copies = result.entries; session.copiesLimited = result.limited;
  }
  catch (reason) { session.backupError = message(reason); }
}
function backup(session: GraphSession): boolean {
  try {
    if (session.recoveryProblem) throw new Error(session.recoveryProblem);
    writeGraphCopy(window.localStorage, window.sessionStorage, session.draft, session.custody);
    session.backupError = null; copies(session); return session.backupError === null;
  } catch (reason) { session.backupError = message(reason) + " The current raw input remains in this editor."; return false; }
}
function readRecoveryForIdentity(scope: string) {
  const observation: GraphRecoveryObservation = { pointerObserved: false, pointer: null, rawObserved: false, raw: null };
  try {
    return readGraphRecoverySource(window.localStorage, window.sessionStorage, scope, observation);
  } catch (reason) {
    // Identity checks may run before the editor has captured its recovery source.
    if (!sessions.has(scope) && !initialRecoveryFailures.has(scope)) {
      initialRecoveryFailures.set(scope, { reason, observation });
    }
    throw reason;
  }
}

function getSession(project: Project, initial: SemanticGraph): GraphSession {
  const scope = graphDraftScope(project, initial.scene_id, initial.id), found = sessions.get(scope); if (found) return found;
  const firstFailure = initialRecoveryFailures.get(scope);
  initialRecoveryFailures.delete(scope);
  let draft = createGraphDraft(project, initial), recoveryProblem: string | null = null;
  const recoveryObservation: GraphRecoveryObservation = firstFailure?.observation ??
    { pointerObserved: false, pointer: null, rawObserved: false, raw: null };
  if (firstFailure) recoveryProblem = message(firstFailure.reason);
  else {
    try {
      draft = readGraphRecoverySource(window.localStorage, window.sessionStorage, scope, recoveryObservation) ?? draft;
    } catch (reason) { recoveryProblem = message(reason); }
  }
  const session: GraphSession = { draft, custody: { writerId: crypto.randomUUID(), expectedRaw: null, expectedPointer: recoveryObservation.pointer },
    recoveryObservation, editedWhileRecoveryBlocked: [],
    error: null, backupError: null, recoveryProblem, notice: null, inFlight: false, preparing: false, copies: [], copiesLimited: false, observedAck: null };
  sessions.set(scope, session);
  // Every runtime gets its own writer. A cloned session can never overwrite its source.
  if (!recoveryProblem) backup(session); else session.backupError = recoveryProblem;
  copies(session); return session;
}
// Retired Graph identities form an append-only, source-scoped chain. Keeping
// the original v2 key and every immutable successor prevents a delete/new
// cycle from resurrecting old Graph/review identities after an app reload.
const graphNewKey = (project: Project, sceneId: string, profileId: string, kind: GraphContent["kind"]) =>
  "motionwright.semantic-graph-new-id.v2:" + JSON.stringify([project.id, project.generation, project.active_branch, sceneId, profileId, kind]);
/** Read-only owner check. A peer's save/delete is never our removal ACK. */
function unavailableSavedGraphIdentity(project: Project, sceneId: string, profileId: string, kind: GraphContent["kind"], id: string): boolean {
  const saved = semanticGraphs(project).find(graph => graph.id === id);
  if (saved) return saved.scene_id !== sceneId || saved.variant_profile_ref !== profileId || saved.content.kind !== kind;
  const scope = graphDraftScope(project, sceneId, id);
  const draft = sessions.get(scope)?.draft ?? readRecoveryForIdentity(scope);
  return draft?.base?.id === id;
}
const graphNextKey = (key: string, id: string) => "motionwright.semantic-graph-next-id.v1:" + JSON.stringify([key, id]);
const graphRetiredKey = (key: string, id: string) => "motionwright.semantic-graph-retired.v1:" + JSON.stringify([key, id]);
function currentGraphIdentity(key: string, first: string, repair = false): string {
  if (!graphUuid(first)) throw new Error("The new Graph identity is unreadable; its raw bytes were retained.");
  let id = first;
  const visited = new Set<string>();
  for (let index = 0; index < 512; index++) {
    if (visited.has(id)) throw new Error("Graph identity successors contain a cycle. Original pointers were retained.");
    visited.add(id);
    const sessionKey = graphNextKey(key, id);
    const durable = window.localStorage.getItem(graphRetiredKey(key, id));
    let next = window.sessionStorage.getItem(sessionKey);
    if (next !== null && durable === null)
      throw new Error("The Graph successor has no durable retirement proof. Its original identity was retained.");
    if (durable !== null) {
      if (!graphUuid(durable) || (next !== null && next !== durable))
        throw new Error("The retired Graph identity changed. Its original bytes were retained.");
      if (next === null) {
        if (!repair) throw new Error("The confirmed Graph removal requires identity recovery. No new save was authorized.");
        window.sessionStorage.setItem(sessionKey, durable);
        next = window.sessionStorage.getItem(sessionKey);
        if (next !== durable) throw new Error("The recovered Graph successor could not be retained.");
      }
    }
    if (next === null) return id;
    if (!graphUuid(next) || visited.has(next)) throw new Error("Graph identity successor is unreadable or reused. Original pointers were retained.");
    id = next;
  }
  throw new Error("Graph identity successor history exceeded its bounded limit. No save was authorized.");
}
/** A durable successor alone cannot acknowledge an incomplete local ACK fork.
 * Check the active original draft, never just historical recovery copy count.
 * This is a read-only guard and must not retry either the old or new mutation.
 */
function pendingGraphRetirement(project: Project, sceneId: string, key: string, rootId: string, activeId: string): string | null {
  let id = rootId;
  for (let steps = 0; steps < 512; steps++) {
    const scope = graphDraftScope(project, sceneId, id);
    const live = sessions.get(scope)?.draft;
    const restored = readRecoveryForIdentity(scope);
    const isPendingRemoval = (draft: GraphDraft | null | undefined) =>
      draft?.pending?.submitted.type === "remove_semantic_graph";
    if (!semanticGraphs(project).some(graph => graph.id === id)
      && (isPendingRemoval(live) || isPendingRemoval(restored))) return id;
    if (id === activeId) return null;
    const next = window.sessionStorage.getItem(graphNextKey(key, id));
    if (!next || !graphUuid(next)) throw new Error("The retired Graph identity chain is incomplete; saving remains blocked.");
    id = next;
  }
  throw new Error("The retired Graph identity history exceeded its bounded limit.");
}
/** A recorded original removal R grants recovery of R, never an arbitrary
 * session root Q. Verify the old source-to-R path from immutable retirement
 * markers without creating pointers or changing either storage area.
 */
function assertRemovedGraphInOriginalChain(key: string, first: string, removedId: string): void {
  let id = first;
  const visited = new Set<string>();
  for (let steps = 0; steps < 512; steps++) {
    if (!graphUuid(id) || visited.has(id))
      throw new Error("Graph retirement source history is unreadable or cyclic.");
    if (id === removedId) return;
    visited.add(id);
    const durable = window.localStorage.getItem(graphRetiredKey(key, id));
    const pointer = window.sessionStorage.getItem(graphNextKey(key, id));
    if (!durable || !graphUuid(durable) || (pointer !== null && pointer !== durable))
      throw new Error("The recorded removed Graph is not reachable from the retained original identity.");
    id = durable;
  }
  throw new Error("The recorded Graph identity chain exceeded its bounded limit.");
}
function retireGraphIdentity(project: Project, sceneId: string, profileId: string, kind: GraphContent["kind"], removedId: string, repair = false) {
  const key = graphNewKey(project, sceneId, profileId, kind);
  const original = window.sessionStorage.getItem(key);
  // Imported Graphs need no rotation unless their identity is actually the
  // same as the new-source key. An observed local new-source identity is never
  // silently treated as an import if its stored pointer becomes unreadable.
  if (original === null) {
    if (newIds.get(key)?.id === removedId || failedRetirements.get(key) === removedId)
      throw new Error("The confirmed Graph identity pointer is missing. No new save was authorized.");
    return;
  }
  if (repair) assertRemovedGraphInOriginalChain(key, original, removedId);
  const active = currentGraphIdentity(key, original, repair);
  if (active !== removedId) {
    // Explicit recovery verified every existing successor in the chain.
    // Refresh the in-runtime identity even after a page reload erased the
    // failedRetirements map; message strings never authorize this transition.
    if (repair) {
      newIds.set(key, { id: active, problem: null });
      failedRetirements.delete(key);
    }
    return;
  }
  const nextKey = graphNextKey(key, active), retiredKey = graphRetiredKey(key, active);
  if (window.sessionStorage.getItem(nextKey) !== null) throw new Error("Graph identity successor changed during retirement.");
  const earlier = window.localStorage.getItem(retiredKey);
  if (earlier !== null && !graphUuid(earlier))
    throw new Error("The retained Graph retirement is unreadable; its original bytes were kept.");
  const successor = earlier ?? crypto.randomUUID();
  if (successor === active || semanticGraphs(project).some(graph => graph.id === successor))
    throw new Error("Fresh Graph identity collided with a retained source.");
  // Durable recovery record first. A failed sessionStorage write leaves a
  // recoverable, fail-closed original across reload, never an old ID reused.
  if (earlier === null) window.localStorage.setItem(retiredKey, successor);
  if (window.localStorage.getItem(retiredKey) !== successor)
    throw new Error("The confirmed Graph removal was not durably retained.");
  window.sessionStorage.setItem(nextKey, successor);
  if (window.sessionStorage.getItem(nextKey) !== successor)
    throw new Error("Fresh Graph identity was not durably retained; saving remains blocked.");
  newIds.set(key, { id: successor, problem: null });
  failedRetirements.delete(key);
}
/** A peer's deletion is not our original ACK. A previously saved UUID must
 * not become a fresh authoring identity just because it vanished from the
 * current Project. Its source-bound recovery copy remains the read oracle.
 */
function createIdentity(project: Project, sceneId: string, profileId: string, kind: GraphContent["kind"], retry = false): GraphIdentity {
  const source = [project.id, project.generation, project.active_branch, sceneId];
  const prefix = "motionwright.semantic-graph-new-id.v2:";
  const key = prefix + JSON.stringify([...source, profileId, kind]);
  const legacyKey = "motionwright.semantic-graph-new-id.v1:" + JSON.stringify([...source, kind]);
  let found = newIds.get(key);
  if (found && !retry && found.problem && !found.pendingOriginal) return found;
  if (found && !retry) {
    // A cached identity is stable only while no original removal has become
    // unconfirmed. The recovery copy (not the Project display) is the oracle.
    try {
      const root = window.sessionStorage.getItem(key);
      if (root === found.id && root !== null) {
        const pending = pendingGraphRetirement(project, sceneId, key, root, root);
        if (!pending && !unavailableSavedGraphIdentity(project, sceneId, profileId, kind, root)) return found;
      }
    } catch { /* Continue into the fail-closed source read below. */ }
  }
  if (retry && failedRetirements.has(key)) {
    const removed = failedRetirements.get(key)!;
    const scope = graphDraftScope(project, sceneId, removed);
    try {
      const original = sessions.get(scope)?.draft ?? readGraphRecoverySource(window.localStorage, window.sessionStorage,
        scope, { pointerObserved: false, pointer: null, rawObserved: false, raw: null });
      if (original?.pending)
        throw new Error("The confirmed original Graph removal still requires review of its saved result before new authoring.");
      retireGraphIdentity(project, sceneId, profileId, kind, removed, true);
    } catch (reason) {
      const blocked = { id: removed, problem: message(reason) };
      newIds.set(key, blocked);
      return blocked;
    }
    found = newIds.get(key);
  }
  let result: GraphIdentity = { id: found?.id ?? crypto.randomUUID(), problem: null };
  const retain = (stored: string, verifiedRetirementChain = false) => {
    if (!graphUuid(stored)) throw new Error("The new Graph identity is unreadable; its raw bytes were retained.");
    // An explicit retry may adopt the verified immutable chain from its
    // original session pointer even when a failed read left a provisional
    // UUID in memory. Ordinary/legacy pointer changes have no such authority.
    if (found && stored !== found.id && !verifiedRetirementChain)
      throw new Error("The retained Graph identity changed. The current input and stored identity were preserved.");
    result.id = stored;
  };
  try {
    const stored = window.sessionStorage.getItem(key);
    if (stored !== null) {
      // A stored first identity with a pending removal is still the owner's
      // original recovery source, even when the successor marker is missing.
      if (!found && graphUuid(stored)) result.id = stored;
      const pendingRoot = pendingGraphRetirement(project, sceneId, key, stored, stored);
      if (pendingRoot) {
        result.id = pendingRoot; result.pendingOriginal = true;
        throw new Error("The original Graph removal still needs an exact saved-outcome review. New authoring is blocked.");
      }
      const active = currentGraphIdentity(key, stored, retry);
      const unresolved = pendingGraphRetirement(project, sceneId, key, stored, active);
      if (unresolved) {
        result.id = unresolved; result.pendingOriginal = true;
        throw new Error("The retained Graph removal remains unconfirmed. Inspect its exact saved outcome.");
      }
      if (unavailableSavedGraphIdentity(project, sceneId, profileId, kind, active)) {
        result.id = active;
        result.unavailableSavedRoot = true;
        throw new Error("A saved Graph identity disappeared or changed owners without a confirmed original removal. Do not reuse its UUID for a new source.");
      }
      retain(active, retry && stored !== active);
      if (retry && failedRetirements.has(key) && result.id !== failedRetirements.get(key))
        failedRetirements.delete(key);
    }
    else {
      // Earlier versions shared one new identity across Deliverables. Adopt
      // it only for its original saved source or recoverable draft, and keep
      // the earlier key/copies intact so another profile cannot take it over.
      const legacy = window.sessionStorage.getItem(legacyKey);
      if (legacy !== null) {
        if (!graphUuid(legacy)) throw new Error("The new Graph identity is unreadable; its raw bytes were retained.");
        // Retargeting an existing draft preserves its UUID. It must not let
        // a second profile adopt the same legacy identity after migration.
        const assignedElsewhere = [...newIds.keys(), ...Object.keys(window.sessionStorage)].some(otherKey => {
          if (!otherKey.startsWith(prefix)) return false;
          let parts: unknown;
          try { parts = JSON.parse(otherKey.slice(prefix.length)); } catch { return false; }
          return Array.isArray(parts) && parts.length === 6 && source.every((value, index) => parts[index] === value)
            && typeof parts[4] === "string" && parts[4] !== profileId && parts[5] === kind
            && (newIds.get(otherKey)?.id === legacy || window.sessionStorage.getItem(otherKey) === legacy);
        });
        if (!assignedElsewhere) {
          const saved = semanticGraphs(project).find(graph => graph.id === legacy);
          if (saved) {
            if (saved.scene_id === sceneId && saved.variant_profile_ref === profileId && saved.content.kind === kind) retain(legacy);
          } else {
            const scope = graphDraftScope(project, sceneId, legacy);
            const draft = sessions.get(scope)?.draft ?? readGraphRecoverySource(window.localStorage, window.sessionStorage, scope,
              { pointerObserved: false, pointer: null, rawObserved: false, raw: null });
            if (draft?.input.variant_profile_ref === profileId && draft.input.content.kind === kind) retain(legacy);
          }
        }
      }
      window.sessionStorage.setItem(key, result.id);
      if (window.sessionStorage.getItem(key) !== result.id) throw new Error("The new Graph identity could not be retained across reload. Saving is blocked.");
    }
  } catch (reason) {
    const firstFailure = initialRecoveryFailures.get(graphDraftScope(project, sceneId, result.id));
    // The editor can retain this scope's input while its recovery is blocked.
    // A failure reading another identity still blocks the identity itself.
    if (!firstFailure || firstFailure.reason !== reason) result = { ...result, problem: message(reason) };
  }
  newIds.set(key, result); return result;
}
const optionLabel = (ref: GraphTargetBinding) => ref.kind === "claim" ? "Claim " + ref.claim_id : ref.kind === "canvas_node" ? "Canvas node " + ref.node_id : "Measured " + ref.table_id + " / " + ref.datum_key;
function TextField({ label, value, onChange, multiline = false }: { label: string; value: string; onChange: (value: string) => void; multiline?: boolean }) {
  return <label className="production-field"><span>{label}</span>{multiline ? <textarea aria-label={label} value={value} onChange={e => onChange(e.target.value)} rows={2} />
    : <input aria-label={label} type="text" value={value} onChange={e => onChange(e.target.value)} />}</label>;
}
function RationalFields({ label, value, onChange }: { label: string; value: { num: string; den: string }; onChange: (value: { num: string; den: string }, part: string) => void }) {
  return <fieldset><legend>{label}, exact seconds</legend><div className="production-plan-grid">
    <TextField label={label + " numerator"} value={value.num} onChange={num => onChange({ ...value, num }, "num")} />
    <TextField label={label + " denominator"} value={value.den} onChange={den => onChange({ ...value, den }, "den")} />
  </div></fieldset>;
}
function BoxFields({ label, value, onChange }: { label: string; value: { x: string; y: string; width: string; height: string }; onChange: (key: "x" | "y" | "width" | "height", value: string) => void }) {
  return <fieldset><legend>{label}</legend><div className="production-plan-grid">{(["x", "y", "width", "height"] as const).map(key =>
    <TextField key={key} label={label + " " + key} value={value[key]} onChange={next => onChange(key, next)} />)}</div></fieldset>;
}
export default function SemanticGraphWorkbench(props: SemanticGraphWorkbenchProps) {
  const available = semanticGraphs(props.project).filter(graph => graph.scene_id === props.scene?.id);
  const sourceScope = JSON.stringify([props.project.id, props.project.generation, props.project.active_branch, props.scene?.id, props.displayProfile?.id]);
  // Retain only this physical source scope's previously observed saved Graphs.
  // A peer deletion does not turn an editor draft into a fresh identity; a
  // Project/scene/profile switch cannot borrow the previous scope's snapshot.
  const observedSavedSources = useRef({ scope: sourceScope, graphs: new Map<string, SemanticGraph>() });
  useEffect(() => {
    if (observedSavedSources.current.scope !== sourceScope)
      observedSavedSources.current = { scope: sourceScope, graphs: new Map() };
    for (const graph of available) observedSavedSources.current.graphs.set(graph.id, clone(graph));
  }, [available, sourceScope]);
  const [selection, setSelection] = useState(()=>graphInitialSelection(available,props.displayProfile?.id,props.preferredKind));
  const [, redrawIdentity] = useState(0);
  const previousScope = useRef(sourceScope);
  useEffect(() => {
    if (previousScope.current !== sourceScope) {
      previousScope.current = sourceScope;
      setSelection(graphInitialSelection(available,props.displayProfile?.id,props.preferredKind));
      // State selection may already be "New". Always re-render after
      // reconciling scope, even when setSelection receives the same value.
      redrawIdentity(value => value + 1);
    }
  }, [sourceScope, available, props.displayProfile?.id,props.preferredKind]);

  if (!props.scene || !props.displayProfile) return <section aria-label="Semantic Graph"><h2 ref={props.headingRef} tabIndex={props.headingRef ? -1 : undefined}>Semantic Graph</h2><p>Select a scene and a Deliverable to author its typed Graph.</p></section>;
  // A switch between physical Project owners can precede the selection effect.
  // Refuse to mount GraphEditor in that interim render: getSession immediately
  // persists the selected UUID, which may belong to the previous Project.
  if (previousScope.current !== sourceScope) return <section aria-label="Semantic Graph workbench">
    <h2 ref={props.headingRef} tabIndex={props.headingRef ? -1 : undefined}>Semantic Graph</h2><p role="status">Synchronizing the selected Graph source with this Project.</p>
  </section>;
  const stored = available.find(graph => graph.id === selection);
  const missingSaved = selection !== "new:causal_diagram" && selection !== "new:system_flow" && !stored;
  const lastSaved = missingSaved && observedSavedSources.current.scope === sourceScope
    ? observedSavedSources.current.graphs.get(selection) : undefined;
  const kind: GraphContent["kind"] = selection === "new:system_flow" || (missingSaved && lastSaved?.content.kind === "system_flow")
    ? "system_flow" : "causal_diagram";
  const missingProblem = missingSaved
    ? "The selected saved Graph is no longer present in this Project. Its original author input remains in its existing recovery scope; choose a source explicitly before another save."
    : null;
  const identity: GraphIdentity = stored ? { id: stored.id, problem: null }
    : missingSaved ? { id: selection, problem: missingProblem }
    : createIdentity(props.project, props.scene.id, props.displayProfile.id, kind);
  const existingNew = available.find(graph => graph.id === identity.id);
  const initial = stored ?? lastSaved ?? existingNew ?? (!missingSaved&&props.preferredKind===kind
    ?newCraftSemanticGraph(props.project,props.scene,props.displayProfile,kind,identity.id)
    :newSemanticGraph(props.project,props.scene,props.displayProfile,kind,identity.id));
  return <section aria-label="Semantic Graph workbench" className="semantic-graph-workspace">
    <header className="semantic-graph-source">
      <div><h2 ref={props.headingRef} tabIndex={props.headingRef ? -1 : undefined}>Semantic Graph</h2><span>{props.scene.name}</span></div>
      <label className="production-field"><span>Graph source</span><select aria-label="Graph source" value={selection} onChange={e => setSelection(e.target.value)}>
      {missingSaved && <option value={selection}>Unavailable saved Graph, {selection.slice(0, 8)}</option>}
      {available.map(graph => <option key={graph.id} value={graph.id}>{graph.content.kind === "causal_diagram" ? "Causal diagram" : "System flow"}, {graph.id.slice(0, 8)}</option>)}
      <option value="new:causal_diagram">New causal diagram</option><option value="new:system_flow">New synthetic system flow</option>
      </select></label>
    </header>
    {props.preferredKind&&<div className="production-help" aria-label="Craft Graph source entry" style={{padding:"0 24px 12px"}}>
      <p>{props.preferredKind==="system_flow"?"System flow library entry: illustrative synthetic events, never a recorded execution.":"Causal diagram library entry: explicitly declared units, meanings and causal bases."}
        {" "}Existing saved or recovered sources keep their original identity and inputs. Opening this editor does not save a Graph or inspect Native support.</p>
      {props.scene.renderer!=="manim-community"||props.scene.nodes.length>0||props.scene.beats.length>0
        ?<p>Native Graph authoring requires a blank Manim Community scene. Choose or prepare that scene explicitly; this library never replaces authored Canvas, Beats or camera content.</p>:null}
    </div>}
    {missingProblem && <section aria-label="Graph source needs attention"><p role="alert">{missingProblem}</p></section>}
    {!missingSaved && identity.problem && <section aria-label="Graph identity needs attention"><p role="alert">{identity.problem}</p>
      {identity.pendingOriginal
        ? <p>Refresh the saved Project and inspect the original Graph outcome before recovering a new identity. The pending write has not been replayed.</p>
        : <button className="secondary-button" disabled={props.busy} onClick={() => {
            createIdentity(props.project, initial.scene_id, props.displayProfile!.id, kind, true); redrawIdentity(value => value + 1);
          }}>Verify Graph identity again</button>}
    </section>}
    {identity.unavailableSavedRoot && !missingSaved
      ? <section aria-label="New Graph identity blocked" className="production-inspector">
          <h3>Graph identity unavailable</h3>
          <p>The requested new Graph cannot use a previously saved UUID that was removed or reassigned without the original removal receipt. Its prior author draft remains under the original source.</p>
          <label className="production-field"><span>Vertex 1 label</span>
            <textarea aria-label="Vertex 1 label" value="" readOnly rows={2} />
          </label>
          <button className="primary-button" data-graph-save-gate="GRAPH_SAVE_SAVED_IDENTITY_UNAVAILABLE" disabled>Save semantic Graph</button>
        </section>
      : <GraphEditor {...props} initial={initial} identityProblem={identity.problem}
          onRecoveryVerified={() => redrawIdentity(value => value + 1)}
          onConfirmedRemoval={removedKind => { setSelection("new:" + removedKind); redrawIdentity(value => value + 1); }}
          key={graphDraftScope(props.project, initial.scene_id, initial.id)} />}
  </section>;
}

function GraphEditor(props: SemanticGraphWorkbenchProps & { initial: SemanticGraph; identityProblem: string | null;
  onRecoveryVerified: () => void;
  onConfirmedRemoval: (kind: GraphContent["kind"]) => void }) {
  const [session] = useState(() => getSession(props.project, props.initial));
  const [, redraw] = useState(0), [context, setContext] = useState<GraphAuthoringContext | null>(null), [inspecting, setInspecting] = useState(false);
  // A real Native context may require two sequential original Host font probes.
  // Do not confuse an outstanding inspection with an admitted or denied Save.
  const [inspectionPhase, setInspectionPhase] = useState<"GRAPH_CONTEXT_INSPECTION_NOT_REQUESTED" |
    "GRAPH_CONTEXT_INSPECTION_PENDING" | "GRAPH_CONTEXT_INSPECTION_RESOLVED" |
    "GRAPH_CONTEXT_INSPECTION_REJECTED" | "GRAPH_CONTEXT_INSPECTION_OBSOLETE">("GRAPH_CONTEXT_INSPECTION_NOT_REQUESTED");
  const [contextFailure, setContextFailure] = useState<GraphContextFailureObservation | null>(null);
  const [review, setReview] = useState<GraphOutcomeReview | null>(null), [reviewing, setReviewing] = useState(false), [choices, setChoices] = useState<Record<string, "current" | "input">>({});
  const [reviewResource, setReviewResource] = useState("graph:" + session.draft.graphId);
  const [previewMode, setPreviewMode] = useState<"complete" | "playhead">("complete");
  const [previewSource, setPreviewSource] = useState<"saved" | "draft">("draft");
  const [studyExpanded, setStudyExpanded] = useState(false);
  const current = useRef(props), mounted = useRef(true), epoch = useRef(0); current.current = props;
  // React's inspecting state is render-scoped. A live ref blocks a second
  // same-render readContext dispatch until its original Promise settles.
  const inspectionToken = useRef<number | null>(null);
  // A saved-outcome read likewise owns its original pending intent across
  // same-render handler entries; React reviewing state is not a live lock.
  const outcomeReviewToken = useRef<number | null>(null);
  // The saved-view coordinator supersedes an older read when another starts.
  // Block same-render Refresh reentry before it can replace its own request.
  const refreshToken = useRef<number | null>(null);
  const draft = session.draft, raw = draft.input, pending = !!draft.pending, busy = props.busy || session.inFlight || session.preparing;
  const profile = props.project.deliverables.find(item => item.id === raw.variant_profile_ref);
  // Removal is scoped to the existing saved resource, never to the current
  // (possibly incomplete or retargeted) author buffer.
  const savedSource = semanticGraphs(props.project).find(item => item.id === draft.graphId && item.scene_id === draft.sceneId);
  const admission = graphAdmissionIssue(props.project, draft.sceneId, raw.variant_profile_ref, context);
  const removeAdmission = savedSource
    ? graphAdmissionIssue(props.project, savedSource.scene_id, savedSource.variant_profile_ref, context) : "No saved Graph source is selected.";
  const changed = draft.baseRevision !== props.project.revision || !graphSame(draft.base, (() => { const value = semanticGraphs(props.project).find(graph => graph.id === draft.graphId); return value ? graphToRaw(value) : null; })());
  let model: SemanticGraph | null = null, inputIssue: string | null = null;
  try { model = graphFromRaw(raw); validateSemanticGraphShape(model, profile?.frame_rate); }
  catch (reason) { inputIssue = message(reason); }
  let preview: SemanticGraph | null = null;
  try { const candidate = graphFromRaw(raw); candidate.authorship.author_label ||= "Editorial preview"; candidate.authorship.rationale ||= "Uncommitted editorial preview"; validateSemanticGraphShape(candidate, profile?.frame_rate); preview = candidate; } catch { /* Incomplete numeric input remains editable without invented coordinates. */ }
  const lock = model ? graphLockIssue(props.project, model) : null;
  // Core enforces one saved Graph per scene and Deliverable, regardless of
  // semantic kind. Detect occupied variants before offering an impossible save.
  // Existing Graph revisions retain their own UUID and may still be edited.
  const occupied = semanticGraphs(props.project).find(graph => graph.scene_id === draft.sceneId
    && graph.variant_profile_ref === raw.variant_profile_ref && graph.id !== draft.graphId);
  const occupancyIssue = occupied ? "A saved Graph already owns this scene and Deliverable. Select its source or choose another Deliverable; no replacement is implied." : null;
  const flowEventSlot = raw.content.kind === "system_flow" && profile && raw.content.events.length < 64
    ? graphSuggestedFlowEventSlot(raw.content, raw.time_range.duration, profile.frame_rate) : null;
  // Retain every actual failing predicate, never original Project text,
  // private Native diagnostics or arbitrary DTO strings. The result is a
  // finite, source-owned diagnostic; it cannot grant a Save or infer Ready.
  const saveGuards = [
    (busy || inspecting || inspectionToken.current !== null) ? "GRAPH_SAVE_BUSY" : null,
    pending ? "GRAPH_SAVE_PENDING" : null,
    admission ? !context ? "GRAPH_SAVE_CONTEXT_UNAVAILABLE" :
      context.availability !== "ready" ? "GRAPH_SAVE_CONTEXT_BLOCKED" :
      !graphSame(context.source_snapshot, graphSourceSnapshot(props.project)) ||
      context.scene_id !== draft.sceneId || context.variant_profile_ref !== raw.variant_profile_ref
        ? "GRAPH_SAVE_SOURCE_STALE" : "GRAPH_SAVE_CONTEXT_INVALID" : null,
    inputIssue ? "GRAPH_SAVE_INPUT_INVALID" : null,
    session.backupError ? "GRAPH_SAVE_BACKUP_UNCONFIRMED" : null,
    session.recoveryProblem ? "GRAPH_SAVE_RECOVERY_UNCONFIRMED" : null,
    changed ? "GRAPH_SAVE_PROJECT_CHANGED" : null,
    lock ? "GRAPH_SAVE_LOCKED" : null,
    props.identityProblem ? "GRAPH_SAVE_IDENTITY_UNAVAILABLE" : null,
    occupancyIssue ? "GRAPH_SAVE_VARIANT_OCCUPIED" : null,
  ].filter((gate): gate is string => gate !== null);
  const canSave = saveGuards.length === 0;
  const saveGate = canSave ? "GRAPH_SAVE_READY" : saveGuards.join(",");
  // An explicit delete does not require valid unsaved geometry, timings,
  // dependencies or a retargeted Deliverable. It still requires the same
  // original project revision, Native context, locks and recovery custody.
  const canRemove = !!savedSource && !busy && !inspecting && inspectionToken.current === null
    && !pending && !removeAdmission && !session.backupError && !session.recoveryProblem
    && !changed && !graphLockIssue(props.project, savedSource) && !props.identityProblem;
  // Diagnostic only: never infer admission from a decoded error or reuse it
  // across a changed source, scene, profile, draft edit or inspection epoch.
  const currentContextFailure = inspectionPhase === "GRAPH_CONTEXT_INSPECTION_REJECTED" && contextFailure
    && contextFailure.token === epoch.current && contextFailure.sequence === draft.sequence
    && contextFailure.sceneId === draft.sceneId && contextFailure.profileId === raw.variant_profile_ref
    && graphSame(contextFailure.source, graphSourceSnapshot(props.project))
      ? contextFailure.failure : null;
  const merge = changed && !pending ? mergeGraphDraft(draft, props.project) : null;
  useEffect(() => {
    mounted.current = true; const update = () => redraw(value => value + 1); session.notify = update;
    const storage = (event: StorageEvent) => { if (event.key === null || event.key.startsWith(GRAPH_RECOVERY_PREFIX)) { copies(session); update(); } };
    window.addEventListener("storage", storage);
    return () => { mounted.current = false; epoch.current++; if (session.notify === update) delete session.notify; window.removeEventListener("storage", storage); };
  }, [session]);
  useEffect(() => {
    const next = reconcileGraphDraft(session.draft, props.project); if (next !== session.draft) { session.draft = next; backup(session); notify(session); }
    setContext(value => value && graphSame(value.source_snapshot, graphSourceSnapshot(props.project)) ? value : null);
    setContextFailure(value => value && graphSame(value.source, graphSourceSnapshot(props.project)) ? value : null);
    setReview(value => graphOutcomeMatches(session.draft, props.project, value) ? value : null);
  }, [props.project, session]);
  function edit(mutator: (input: GraphRaw) => void, path: string) {
    const next = clone(session.draft.input); mutator(next);
    // A verified clean checkpoint remains immutable; a new author edit gets a writer.
    if (!graphHasWork(session.draft)) session.custody = { writerId: crypto.randomUUID(), expectedRaw: null, expectedPointer: session.custody.expectedPointer };
    session.draft = editGraphDraft(session.draft, next, [path]);
    if (session.recoveryProblem) session.editedWhileRecoveryBlocked = [...new Set([...session.editedWhileRecoveryBlocked, path])];
    session.error = null; session.notice = null; epoch.current++; setContextFailure(null); setReview(null); setChoices({}); backup(session); notify(session);
  }
  async function inspectContext(savedForRemoval = false) {
    // A prior Save can own preparation before React publishes its busy state.
    // Never invalidate that original intent with a same-render Native probe.
    if (!current.current.readContext || inspecting || inspectionToken.current !== null
      || busy || session.preparing || session.inFlight) return;
    const sequence = session.draft.sequence, before = clone(current.current.project);
    // The saved original can have a different Deliverable from an unsent
    // editor choice. This explicit removal probe never changes the author
    // buffer and cannot authorize saving it under the stored profile.
    const selected = savedForRemoval ? semanticGraphs(before)
      .find(item => item.id === session.draft.graphId && item.scene_id === session.draft.sceneId) : null;
    const profileId = savedForRemoval ? selected?.variant_profile_ref : session.draft.input.variant_profile_ref;
    if (!profileId) return;
    const targetUnchanged = () => savedForRemoval
      ? graphSame(selected, semanticGraphs(current.current.project)
        .find(item => item.id === session.draft.graphId && item.scene_id === session.draft.sceneId))
      : profileId === session.draft.input.variant_profile_ref;
    const token = ++epoch.current;
    inspectionToken.current = token;
    setInspecting(true); setInspectionPhase("GRAPH_CONTEXT_INSPECTION_PENDING"); setContext(null); setContextFailure(null); session.error = null;
    let terminal: "GRAPH_CONTEXT_INSPECTION_RESOLVED" | "GRAPH_CONTEXT_INSPECTION_REJECTED" |
      "GRAPH_CONTEXT_INSPECTION_OBSOLETE" = "GRAPH_CONTEXT_INSPECTION_OBSOLETE";
    try { const value = await current.current.readContext(before, session.draft.sceneId, profileId);
      if (!mounted.current || token !== epoch.current || sequence !== session.draft.sequence
        || !graphSame(graphSourceSnapshot(before), graphSourceSnapshot(current.current.project))
        || !targetUnchanged()) return;
      const issue = graphAdmissionIssue(current.current.project, session.draft.sceneId, profileId, value); setContext(value); if (issue) session.error = issue;
      terminal = "GRAPH_CONTEXT_INSPECTION_RESOLVED";
    } catch (reason) {
      // Only the finite, source-bound typed Native failure may reach diagnostic
      // attributes. Arbitrary RPC errors, stack/DTO/message never enter the DOM.
      const decoded = decodeGraphContextFailure(reason);
      // A remote Project revision can invalidate the original inspection
      // without incrementing this editor's epoch. Reject stale custody.
      if (mounted.current && token === epoch.current
        && sequence === session.draft.sequence
        && graphSame(graphSourceSnapshot(before), graphSourceSnapshot(current.current.project))
        && targetUnchanged()) {
        setContextFailure(decoded ? { failure: decoded, source: graphSourceSnapshot(before),
          sceneId: session.draft.sceneId, profileId, sequence, token } : null);
        session.error = "GRAPH_CONTEXT_INSPECTION_REJECTED: current-source inspection failed; Save remains unavailable.";
        terminal = "GRAPH_CONTEXT_INSPECTION_REJECTED";
      }
    } finally {
      // A completed callback is a terminal observation, not proof of Ready.
      // Invalidated source/edits remain obsolete and require a fresh inspection.
      if (inspectionToken.current === token) {
        inspectionToken.current = null;
        if (mounted.current) { setInspecting(false); setInspectionPhase(terminal); notify(session); }
      }
    }
  }
  async function send(operation: "save" | "remove") {
    // canSave belongs to the last React render. A second handler invocation
    // before redraw must observe the live original session, not start another
    // preflight or generate an additional mutation intent.
    // The previously ready context may still be captured by this render when
    // a fresh Native inspection has already started. Its live token wins over
    // the stale canSave snapshot; no new mutation intent may be prepared.
    if ((operation === "save" ? !canSave : !canRemove) || inspectionToken.current !== null
      || session.preparing || session.inFlight || session.draft.pending) return;
    const id = crypto.randomUUID(), source = clone(session.draft), project = clone(current.current.project), token = epoch.current;
    const removalSource = operation === "remove" ? semanticGraphs(project).find(graph => graph.id === source.graphId && graph.scene_id === source.sceneId) : null;
    if (operation === "remove" && !removalSource) return;
    session.preparing = true; session.error = null; notify(session);
    let prepared: Awaited<ReturnType<typeof prepareGraphSubmission>>;
    try {
      prepared = await prepareGraphSubmission(source, project, context, id, operation);
      if (!mounted.current || token !== epoch.current || !graphSame(source, session.draft) || !graphSame(graphSourceSnapshot(project), graphSourceSnapshot(current.current.project))) { session.notice = "Graph input changed during validation. Nothing was sent; save the current input explicitly."; return; }
      session.draft = prepared.draft;
      if (!backup(session)) { session.draft = failGraphSubmission(session.draft, id, "Recovery custody was not confirmed before dispatch.", true); session.error = "NOT_SENT: confirm the exact recoverable Graph copy before another intention."; return; }
      assertGraphCustody(window.localStorage, window.sessionStorage, session.draft, session.custody);
    } catch (reason) {
      if (session.draft.pending?.id === id) {
        // The exact original intent was prepared, but local recovery custody
        // failed before dispatch. Preserve its NOT_SENT outcome for recovery.
        session.error = message(reason);
        session.draft = failGraphSubmission(session.draft, id, message(reason), true);
      } else if (mounted.current && token === epoch.current
        && graphSame(source, session.draft)
        && graphSame(graphSourceSnapshot(project), graphSourceSnapshot(current.current.project))) {
        // The async preflight may finish after a remote source replacement.
        // Never attribute that earlier validation error to the new Project.
        session.error = message(reason);
      }
      return;
    }
    finally { session.preparing = false; notify(session); }
    session.inFlight = true; notify(session);
    const retainFailure = (failure: GraphMutationFailure) => {
      if (session.draft.pending?.id !== id) return;
      // An already-observed ACK cannot be turned into a rejected operation by
      // a later local validation/custody exception.
      if (session.observedAck?.id === id) {
        session.error = unknownGraphMutationFailure().diagnostic;
        session.backupError = "The original reply was observed, but its local custody transfer was not confirmed. Saving remains blocked; retain both copies and inspect the saved source.";
      } else {
        session.error = failure.diagnostic;
        session.draft = failure.outcome === "REJECTED" ? rejectGraphSubmission(session.draft, id)
          : failGraphSubmission(session.draft, id, failure.diagnostic);
        backup(session);
      }
    };
    try {
      const result = await settleGraphMutation(current.current.commit(prepared.change, id), id, receipt => {
        if (session.draft.pending?.id !== id) return;
        const next = acknowledgeGraphDraft(session.draft, id, receipt);
        session.observedAck = { id, receipt: clone(receipt) };
        if (operation === "remove") {
          // The original pending custody remains authoritative until its
          // distinct successor has a confirmed durable retirement marker.
          // A failed marker must NEVER publish a clean post-remove checkpoint.
          try {
            retireGraphIdentity(project, source.sceneId, removalSource!.variant_profile_ref, removalSource!.content.kind, source.graphId);
          } catch (reason) {
            const key = graphNewKey(project, source.sceneId, removalSource!.variant_profile_ref, removalSource!.content.kind);
            failedRetirements.set(key, source.graphId);
            newIds.set(key, { id: source.graphId, problem: message(reason) });
            session.error = message(reason);
            session.backupError = "The saved removal was confirmed, but its new identity is not in recoverable custody. Keep the original pending copy and inspect the saved result.";
            // The original ACK still needs custody, but an unmounted editor
            // cannot change whichever Graph the author selected meanwhile.
            if (mounted.current) current.current.onConfirmedRemoval(removalSource!.content.kind);
            throw reason; // ACK is observed; local custody is not acknowledged.
          }
        }
        const custody = forkGraphCopy(window.localStorage, window.sessionStorage, session.draft, next, session.custody, crypto.randomUUID());
        session.custody = custody; session.draft = next; session.observedAck = null; session.backupError = null;
        session.notice = "Saved Graph at r" + receipt.revision + "." + (Object.keys(next.edited).length ? " Later author input remains pending." : "");
        if (operation === "remove" && mounted.current) current.current.onConfirmedRemoval(removalSource!.content.kind);
        copies(session);
      });
      if (!result.ok) retainFailure(result.failure);
    } catch {
      // A synchronous callback/transport failure supplies no proven outcome.
      retainFailure(unknownGraphMutationFailure());
    } finally { session.inFlight = false; notify(session); }
  }
  async function readOutcome() {
    // A Save may acquire the live session before React redraws the outcome
    // button. Never inspect an unsettled original commit as if it were lost.
    if (busy || current.current.busy || session.preparing || session.inFlight
      || reviewing || outcomeReviewToken.current !== null || !session.draft.pending) return;
    const token = ++epoch.current;
    const inspectedDraft = clone(session.draft);
    const inspectedProject = clone(current.current.project);
    outcomeReviewToken.current = token;
    setReviewing(true); setReview(null); session.error = null;
    try {
      const result = await inspectGraphOutcome(inspectedDraft, inspectedProject, current.current.outcomeTransport);
      if (mounted.current && token === epoch.current
        && graphOutcomeMatches(session.draft, current.current.project, result)) setReview(result);
    } catch (reason) {
      // A late rejection from an earlier source cannot become the current
      // draft's error. A changed Project/intent requires a new inspection.
      if (mounted.current && token === epoch.current
        && graphSame(session.draft, inspectedDraft)
        && graphSame(current.current.project, inspectedProject))
        session.error = message(reason);
    } finally {
      if (outcomeReviewToken.current === token) {
        outcomeReviewToken.current = null;
        if (mounted.current) setReviewing(false);
        notify(session);
      }
    }
  }
  function fork(next: GraphDraft, notice: string) {
    if (!backup(session)) return; const custody = forkGraphCopy(window.localStorage, window.sessionStorage, session.draft, next, session.custody, crypto.randomUUID());
    session.custody = custody; session.draft = next; session.backupError = null; session.error = null; session.notice = notice; epoch.current++; setReview(null); setChoices({}); copies(session); notify(session);
  }
  function continueEditing() {
    // The previous rendered review may outlive a same-render continuation.
    // Re-check its original pending intent and current source before forking.
    if (current.current.busy || session.preparing || session.inFlight || !review
      || !graphOutcomeMatches(session.draft, current.current.project, review)) return;
    try {
      const recordedRemoval = session.draft.pending?.outcome === "UNKNOWN"
        && session.draft.pending.submitted.type === "remove_semantic_graph"
        && review.recovery?.record.state === "recorded";
      const next = releaseGraphOutcome(session.draft, current.current.project, review);
      if (recordedRemoval) {
        // Source-bound original recovery is the only authorization to retire
        // an UNKNOWN removal. Do not clear its pending journal first: if the
        // durable successor write fails the old UNKNOWN survives app reload.
        try {
          retireGraphIdentity(current.current.project, next.sceneId, next.input.variant_profile_ref,
            next.input.content.kind, next.graphId, true);
        } catch (reason) {
          session.error = message(reason);
          session.backupError = "Recovered Graph removal needs durable identity custody before the pending original can be cleared.";
          notify(session);
          return;
        }
      }
      fork(next, review.recovery?.record.state === "recorded"
        ? "Recovered the original saved Graph result. Its earlier copy and later input were retained. Review the current source before saving another intention."
        : "The earlier known failure remains in a separate copy. Review conflicts and save a new intention explicitly.");
      if (recordedRemoval && session.draft === next)
        current.current.onConfirmedRemoval(next.input.content.kind);
    } catch (reason) { session.error = message(reason); notify(session); }
  }
  function reconcile() {
    // A Save owns the original intention before React redraw disables review.
    // Reconciliation must not fork its draft or recovery custody mid-flight.
    if (current.current.busy || session.preparing || session.inFlight || session.draft.pending) return;
    try { fork(reviewGraphDraft(session.draft, current.current.project, choices), "Reviewed the current Graph source. Other authors' unrelated edits were preserved; save the new intention explicitly."); }
    catch (reason) { session.error = message(reason); notify(session); }
  }
  async function refresh() {
    // The Save may own the live source before React disables Refresh. Do not
    // replace its original Project view during preparation or commit.
    if (current.current.busy || session.preparing || session.inFlight) return;
    // The saved-view coordinator supersedes its earlier read on a second
    // dispatch. React's disabled/busy state is not synchronous across clicks.
    if (refreshToken.current !== null) return;
    // A failed transport read belongs only to the Project/editor that
    // requested it. An external refresh may replace either while awaiting.
    const token = epoch.current;
    const originalProject = clone(current.current.project);
    const originalDraft = clone(session.draft);
    refreshToken.current = token;
    try { await current.current.refreshProject(); }
    catch (reason) {
      if (mounted.current && token === epoch.current
        && graphSame(current.current.project, originalProject)
        && graphSame(session.draft, originalDraft)) {
        session.error = message(reason); notify(session);
      }
    } finally {
      if (refreshToken.current === token) refreshToken.current = null;
    }
  }
  function retryBackup() {
    // Verify recovery only while the original Save is idle. The rendered
    // button may lag a preflight/commit that already owns draft custody.
    if (current.current.busy || session.preparing || session.inFlight) return;
    try {
      const recovering = Boolean(session.recoveryProblem);
      if (recovering) {
        const restored = readGraphRecoverySource(window.localStorage, window.sessionStorage, session.draft.scope, session.recoveryObservation);
        const next = restored ? recoverGraphRead(session.draft, restored, session.editedWhileRecoveryBlocked) : session.draft;
        assertGraphRecoverySource(window.localStorage, window.sessionStorage, session.draft.scope, session.recoveryObservation);
        session.custody = { writerId: crypto.randomUUID(), expectedRaw: null, expectedPointer: session.recoveryObservation.pointer };
        session.draft = next; session.recoveryProblem = null; session.editedWhileRecoveryBlocked = [];
        epoch.current++; setReview(null); setChoices({});
      }
      if (backup(session)) {
        session.notice = "Verified the exact Graph data and pointer. No Project operation was sent.";
        if (recovering) current.current.onRecoveryVerified();
      }
      notify(session);
    } catch (reason) { session.backupError = message(reason); notify(session); }
  }
  function download(raw = graphDownload(session.draft), filename = "motionwright-graph-author-input.json") {
    const url = URL.createObjectURL(new Blob([raw], { type: "application/json" })), a = document.createElement("a"); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  function restore(copy: GraphRecoveryEntry) {
    // React's disabled state can lag a Save already in preparation or flight.
    // Never replace its original intent or custody with an older Graph draft.
    if (current.current.busy || session.preparing || session.inFlight || session.draft.pending || !copy.value) return;
    try { if (window.localStorage.getItem(copy.key) !== copy.raw) throw new Error("The selected Graph copy changed; refresh the list first.");
      const restored = decodeGraphCopy(copy.raw, session.draft.scope, copy.writerId).draft;
      fork(restored, "Restored a separate Graph draft. Earlier copies were retained; no save was sent.");
    } catch (reason) { session.error = message(reason); notify(session); }
  }
  function discard(copy: GraphRecoveryEntry) {
    // The rendered disabled state may lag a Save that already owns its
    // original preflight/commit. Never remove recovery bytes in that window.
    if (current.current.busy || session.preparing || session.inFlight) return;
    try { discardGraphCopy(window.localStorage, window.sessionStorage, session.draft.scope, copy, session.custody.writerId); copies(session); session.notice = "Confirmed removal of the selected obsolete Graph copy."; notify(session); }
    catch (reason) { session.error = message(reason); notify(session); }
  }
  const dependencies = (context?.dependencies ?? []).filter((ref): ref is GraphTargetBinding => ref.kind === "claim" || ref.kind === "canvas_node" || ref.kind === "measured_datum");
  const saved = semanticGraphs(props.project).find(graph => graph.id === draft.graphId), linkedReviews = props.project.reviews.filter(item => item.anchor.resource === "graph:" + draft.graphId || item.anchor.resource.startsWith("graph-vertex:" + draft.graphId + ":") || item.anchor.resource.startsWith("graph-edge:" + draft.graphId + ":"));
  const reviewAnchor = graphReviewAnchor(props.project, reviewResource);
  const shownGraph = previewSource === "saved" && savedSource ? savedSource : preview;
  const shownProfile = shownGraph && props.project.deliverables.find(item => item.id === shownGraph.variant_profile_ref);
  const savedProfile = savedSource && props.project.deliverables.find(item => item.id === savedSource.variant_profile_ref);
  const sceneStart = props.scene!.start;
  const sceneTime = props.playhead === undefined ? null : Math.max(0, props.playhead - seconds(sceneStart));
  const lastSceneTime = lastFramingTime(seconds(props.scene!.duration));
  const studyAvailable = shownGraph !== null;
  useEffect(() => {
    if (!studyAvailable) setStudyExpanded(false);
  }, [studyAvailable]);

  return <div className="production-split semantic-graph-editor">
    <section className="production-viewer semantic-graph-study" aria-label="Graph editorial preview">
      <header>
        <div><h3>Graph study</h3><p>Browser preview</p></div>
        {sceneTime !== null && <time dateTime={`PT${sceneTime.toFixed(3)}S`}>{sceneTime.toFixed(3)} s</time>}
      </header>
      <div className="semantic-graph-study-controls">
        {savedSource && <label className="production-field"><span>Study source</span>
          <select aria-label="Graph study source" value={previewSource} onChange={event => setPreviewSource(event.target.value === "saved" ? "saved" : "draft")}>
            <option value="draft">Working draft</option><option value="saved">Saved source</option>
          </select>
        </label>}
        <label className="production-field"><span>Graph editorial view</span>
          <select aria-label="Graph editorial view" value={previewMode} onChange={e => setPreviewMode(e.target.value === "playhead" ? "playhead" : "complete")}>
            <option value="complete">Complete topology</option><option value="playhead">Follow the scene playhead</option>
          </select>
        </label>
      </div>
      {shownProfile && shownGraph && <p className="semantic-graph-study-profile">{shownProfile.name} ({shownGraph.reference_frame.width} × {shownGraph.reference_frame.height})</p>}
      {previewMode === "playhead" && props.onSeek && sceneTime !== null && <label className="production-field">
        <span>Scene playhead</span>
        <input aria-label="Graph scene playhead" type="range" min={0} max={lastSceneTime}
          step={shownProfile ? 1 / seconds(shownProfile.frame_rate) : 0.001} value={Math.min(sceneTime, lastSceneTime)}
          onChange={event => props.onSeek?.(seconds(sceneStart) + Number(event.target.value))} />
      </label>}
      {shownGraph ? <>
        <div className="production-preview-mat"><GraphPreview graph={shownGraph} sceneStart={sceneStart}
          playhead={previewMode === "playhead" ? props.playhead : undefined} displayRate={shownProfile?.frame_rate} /></div>
        <button className="secondary-button semantic-graph-expand" type="button" onClick={() => setStudyExpanded(true)}>Enlarge Graph study</button>
        {studyExpanded && <ExpandedStudyDialog heading="Expanded Graph study" description={previewSource === "saved" && savedSource ? "Saved source, browser preview" : "Working draft, browser preview"}
          onClose={() => setStudyExpanded(false)}>
          <GraphPreview graph={shownGraph} sceneStart={sceneStart} label="Expanded editorial Graph study"
            playhead={previewMode === "playhead" ? props.playhead : undefined} displayRate={shownProfile?.frame_rate} />
        </ExpandedStudyDialog>}
      </> : <p role="status">Complete the geometry and timing fields to preview the draft. Your inputs are retained.</p>}
      <div className="semantic-graph-native">
        <h3>Native output</h3>
        {admission && <p role="status">{admission}</p>}
        <div className="production-button-row">
          <button className="secondary-button" data-graph-inspection-phase={inspectionPhase}
            data-graph-context-failure-stage={currentContextFailure?.stage}
            data-graph-context-failure-code={currentContextFailure ? (currentContextFailure.error_code ?? "NONE") : undefined}
            disabled={busy || inspecting || !props.readContext} onClick={() => void inspectContext()}>Inspect current Graph support and sources</button>
          {savedProfile && props.openRender && <button className="secondary-button" type="button" disabled={busy}
            onClick={() => props.openRender?.(savedProfile.id)}>Open Render for {savedProfile.name}</button>}
        </div>
      </div>
    </section>
    <section className="production-inspector semantic-graph-controls" aria-label="Semantic Graph controls">
      <h3>{raw.content.kind === "causal_diagram" ? "Causal diagram" : "Synthetic system flow"}</h3>
      {savedSource && savedSource.variant_profile_ref !== raw.variant_profile_ref &&
        <button className="secondary-button" disabled={busy || inspecting || !props.readContext}
          onClick={() => void inspectContext(true)}>Inspect saved Graph support for removal</button>}
      {occupancyIssue && <p role="status">{occupancyIssue}</p>}
      <label className="production-field"><span>Graph Deliverable</span><select aria-label="Graph Deliverable" value={raw.variant_profile_ref} onChange={e => edit(next => { next.variant_profile_ref = e.target.value; }, "/variant_profile_ref")}>
        {!profile && <option value={raw.variant_profile_ref}>Unavailable Deliverable, {raw.variant_profile_ref}</option>}
        {props.project.deliverables.map(item => <option key={item.id} value={item.id}>{item.name}, {item.width} × {item.height}</option>)}
      </select></label>
      <p>Authored frame: {raw.reference_frame.width} × {raw.reference_frame.height}. Geometry is retained when the Deliverable changes.</p>
      <button className="secondary-button" disabled={!profile} onClick={() => profile && edit(next => { next.reference_frame = { width: String(profile.width), height: String(profile.height) }; }, "/reference_frame")}>Use selected Deliverable frame without rescaling geometry</button>
      <TextField label="Graph author label" value={raw.authorship.author_label} onChange={value => edit(next => { next.authorship.author_label = value; }, "/authorship/author_label")} />
      <TextField label="Graph rationale" value={raw.authorship.rationale} multiline onChange={value => edit(next => { next.authorship.rationale = value; }, "/authorship/rationale")} />
      <label className="production-field"><span>Graph brand reference</span><select aria-label="Graph brand reference" value={JSON.stringify(raw.brand_profile_ref)} onChange={e => edit(next => { next.brand_profile_ref = JSON.parse(e.target.value) as GraphRaw["brand_profile_ref"]; }, "/brand_profile_ref")}>
        <option value="null">Explicitly unbranded, current project rules still apply</option>
        {raw.brand_profile_ref && <option value={JSON.stringify(raw.brand_profile_ref)}>Current brand reference, verify freshness</option>}
        {(context?.dependencies ?? []).filter(ref => ref.kind === "brand").map(ref => ref.kind === "brand" && <option key={ref.id} value={JSON.stringify({ id: ref.id, version: String(ref.version), content_sha256: ref.content_sha256 })}>Brand {ref.id}, version {ref.version}</option>)}
      </select></label>
      <label className="production-field"><span>Graph subject</span><select aria-label="Graph subject" value={JSON.stringify(raw.subject_ref)} onChange={e => edit(next => { next.subject_ref = JSON.parse(e.target.value) as GraphRaw["subject_ref"]; }, "/subject_ref")}>
        <option value={JSON.stringify(raw.subject_ref)}>Current {raw.subject_ref.kind} subject</option>
        {props.project.scenes.map(scene => <option key={scene.id} value={JSON.stringify({ kind: "scene", scene_id: scene.id })}>{scene.name}</option>)}
        {(context?.dependencies ?? []).filter(ref => ref.kind === "claim" || ref.kind === "asset").map(ref => <option key={JSON.stringify(ref)} value={JSON.stringify(ref)}>{ref.kind}, {"claim_id" in ref ? ref.claim_id : "asset_id" in ref ? ref.asset_id : ""}</option>)}
      </select></label>
      <RationalFields label="Graph start" value={raw.time_range.start} onChange={(value, part) => edit(next => { next.time_range.start = value; }, "/time_range/start/" + part)} />
      <RationalFields label="Graph duration" value={raw.time_range.duration} onChange={(value, part) => edit(next => { next.time_range.duration = value; }, "/time_range/duration/" + part)} />
      <label className="production-field"><span>Graph motion</span><select aria-label="Graph motion" value={raw.motion} onChange={e => edit(next => { next.motion = e.target.value as "full" | "off"; }, "/motion")}><option value="full">Full, linear reveals</option><option value="off">Off, same event times without interpolation</option></select></label>
      {raw.content.kind === "system_flow" && <TextField label="Synthetic flow disclosure" multiline value={raw.content.source.disclosure} onChange={value => edit(next => { if (next.content.kind === "system_flow") next.content.source.disclosure = value; }, "/content/source/disclosure")} />}
      <p>Line breaks are preserved. Text does not wrap automatically; adjust its text, box or font size to fit.</p>
      <fieldset><legend>Graph style, fixed font weight 400</legend>
        <label className="production-field"><span>Graph font family</span><select aria-label="Graph font family" value={raw.style.font_family} onChange={e => edit(next => { next.style.font_family = e.target.value as GraphRaw["style"]["font_family"]; }, "/style/font_family")}><option>Instrument Sans Variable</option><option>IBM Plex Mono</option></select></label>
        {preview && <small><a href={graphPreviewFontLicense(preview.style.font_family)} target="_blank" rel="noreferrer">Preview font license</a></small>}
        {(["background", "vertex_fill", "text_color", "edge_color", "accent_color", "font_size", "edge_width"] as const).map(key => <TextField key={key} label={"Graph " + key} value={raw.style[key]} onChange={value => edit(next => { next.style[key] = value; }, "/style/" + key)} />)}
        <BoxFields label="Graph disclosure box" value={raw.style.disclosure_box} onChange={(key, value) => edit(next => { next.style.disclosure_box[key] = value; }, "/style/disclosure_box/" + key)} />
      </fieldset>
      <h3>Vertices</h3>
      {raw.content.vertices.map((v, index) => {
        const prefix = "Vertex " + (index + 1), path = "/content/vertices/" + v.id;
        const change = (fn: (vertex: GraphRaw["content"]["vertices"][number]) => void, field: string) => edit(next => fn(next.content.vertices.find(item => item.id === v.id)!), path + field);
        return <details key={v.id} open={index === 0} data-graph-vertex={v.id}><summary><DisclosureChevron />{prefix}, {v.label || "Untitled concept"}</summary>
          <TextField label={prefix + " label"} multiline value={v.label} onChange={value => change(vertex => { vertex.label = value; }, "/label")} />
          <TextField label={prefix + " meaning"} value={v.meaning} multiline onChange={value => change(vertex => { vertex.meaning = value; }, "/meaning")} />
          <label className="production-field"><span>{prefix} unit type</span><select aria-label={prefix + " unit type"} value={v.unit.kind} onChange={e => change(vertex => { vertex.unit = e.target.value === "qualitative" ? { kind: "qualitative" } : { kind: "symbol", symbol: "" }; }, "/unit")}><option value="qualitative">Qualitative</option><option value="symbol">Measured unit symbol</option></select></label>
          {v.unit.kind === "symbol" && <TextField label={prefix + " unit symbol"} multiline value={v.unit.symbol} onChange={value => change(vertex => { vertex.unit = { kind: "symbol", symbol: value }; }, "/unit/symbol")} />}
          <label className="production-field"><span>{prefix} shape</span><select aria-label={prefix + " shape"} value={v.shape} onChange={e => change(vertex => { vertex.shape = e.target.value as "rectangle" | "circle"; }, "/shape")}><option value="rectangle">Rectangle</option><option value="circle">Circle</option></select></label>
          <BoxFields label={prefix + " box"} value={v.box} onChange={(key, value) => change(vertex => { vertex.box[key] = value; }, "/box/" + key)} />
          <label className="production-field"><span>{prefix} source binding</span><select aria-label={prefix + " source binding"} value={JSON.stringify(v.target)} onChange={e => change(vertex => { const selected = JSON.parse(e.target.value) as GraphTargetBinding | null; vertex.target = selected?.kind === "measured_datum" ? { ...selected, table_version: String(selected.table_version) } : selected; }, "/target")}>
            <option value="null">No association</option>{v.target && <option value={JSON.stringify(v.target)}>Current binding, verify freshness</option>}
            {dependencies.map(ref => <option key={JSON.stringify(ref)} value={JSON.stringify(ref)}>{optionLabel(ref)}</option>)}
          </select></label>
          <RationalFields label={prefix + " appearance start"} value={v.appearance.at} onChange={(value, part) => change(vertex => { vertex.appearance.at = value; }, "/appearance/at/" + part)} />
          <RationalFields label={prefix + " appearance duration"} value={v.appearance.duration} onChange={(value, part) => change(vertex => { vertex.appearance.duration = value; }, "/appearance/duration/" + part)} />
          <button className="text-button" disabled={raw.content.vertices.length <= 1 || raw.content.edges.some(edge => edge.from_vertex_id === v.id || edge.to_vertex_id === v.id)} onClick={() => {
            const live = session.draft.input.content;
            // Multiple removal buttons can still be mounted in one React
            // turn. Never remove the last vertex or a newly connected source.
            if (live.vertices.length <= 1 || !live.vertices.some(item => item.id === v.id)
              || live.edges.some(edge => edge.from_vertex_id === v.id || edge.to_vertex_id === v.id)) return;
            edit(next => { next.content.vertices = next.content.vertices.filter(item => item.id !== v.id); }, path);
          }}>Remove {prefix.toLowerCase()}</button>
          {raw.content.edges.some(edge => edge.from_vertex_id === v.id || edge.to_vertex_id === v.id) && <p>Remove or reconnect its edges before removing this vertex.</p>}
        </details>;
      })}
      <button className="secondary-button" disabled={raw.content.vertices.length >= GRAPH_LIMITS.vertices} onClick={() => {
        // React may not publish the disabled state until after a same-tick
        // burst. The live author session, not the rendered count, is binding.
        if (session.draft.input.content.vertices.length >= GRAPH_LIMITS.vertices) return;
        const id = crypto.randomUUID();
        edit(next => { const vertex = clone(next.content.vertices[0]); vertex.id = id; vertex.label = "New concept"; vertex.meaning = "Describe this concept."; vertex.target = null; next.content.vertices.push(vertex); }, "/content/vertices/" + id);
      }}>Add vertex</button>
      <h3>Edges</h3>
      {raw.content.edges.map((e, index) => {
        const prefix = "Edge " + (index + 1), path = "/content/edges/" + e.id;
        const change = (fn: (edge: GraphRaw["content"]["edges"][number]) => void, field: string) => edit(next => fn(next.content.edges.find(item => item.id === e.id)!), path + field);
        return <details key={e.id} data-graph-edge={e.id}><summary><DisclosureChevron />{prefix}, {e.label || "Untitled relation"}</summary>
          <TextField label={prefix + " label"} multiline value={e.label} onChange={value => change(edge => { edge.label = value; }, "/label")} />
          {(["from", "to"] as const).map(side => <div key={side}>
            <label className="production-field"><span>{prefix + " " + side + " vertex"}</span><select aria-label={prefix + " " + side + " vertex"} value={e[side === "from" ? "from_vertex_id" : "to_vertex_id"]} onChange={event => change(edge => { edge[side === "from" ? "from_vertex_id" : "to_vertex_id"] = event.target.value; }, "/" + side + "_vertex_id")}>
              {raw.content.vertices.map(vertex => <option key={vertex.id} value={vertex.id}>{vertex.label || vertex.id}</option>)}
            </select></label><label className="production-field"><span>{prefix + " " + side + " port"}</span><select aria-label={prefix + " " + side + " port"} value={e[side === "from" ? "from_port" : "to_port"]} onChange={event => change(edge => { edge[side === "from" ? "from_port" : "to_port"] = event.target.value as "top" | "right" | "bottom" | "left"; }, "/" + side + "_port")}>
              {["top", "right", "bottom", "left"].map(port => <option key={port}>{port}</option>)}
            </select></label></div>)}
          {"influence" in e ? <>
            <label className="production-field"><span>{prefix} influence</span><select aria-label={prefix + " influence"} value={e.influence} onChange={event => change(edge => { if ("influence" in edge) edge.influence = event.target.value as typeof edge.influence; }, "/influence")}><option value="positive">Positive (+)</option><option value="negative">Negative (−)</option><option value="unspecified">Unspecified (?)</option></select></label>
            <label className="production-field"><span>{prefix} causal basis</span><select aria-label={prefix + " causal basis"} value={JSON.stringify(e.basis)} onChange={event => change(edge => { if ("basis" in edge) edge.basis = JSON.parse(event.target.value) as typeof edge.basis; }, "/basis")}>
              <option value={JSON.stringify(e.basis)}>Current {e.basis.kind}</option><option value={JSON.stringify({ kind: "author_hypothesis", disclosure: "" })}>Declare an author hypothesis</option>
              {dependencies.filter(ref => ref.kind === "claim").map(ref => <option key={JSON.stringify(ref)} value={JSON.stringify({ ...ref, kind: "claim_reference" })}>Claim {"claim_id" in ref ? ref.claim_id : ""}</option>)}
            </select></label>
            {e.basis.kind === "author_hypothesis" && <TextField label={prefix + " hypothesis disclosure"} multiline value={e.basis.disclosure} onChange={value => change(edge => { if ("basis" in edge && edge.basis.kind === "author_hypothesis") edge.basis.disclosure = value; }, "/basis/disclosure")} />}
          </> : <label className="production-field"><span>{prefix} channel</span><select aria-label={prefix + " channel"} value={e.channel} onChange={event => change(edge => { if ("channel" in edge) edge.channel = event.target.value as typeof edge.channel; }, "/channel")}><option value="data">Data</option><option value="control">Control</option><option value="event">Event</option></select></label>}
          <label className="production-field"><span>{prefix} label placement</span><select aria-label={prefix + " label placement"}
            value={e.label_placement?.kind ?? "manual"} onChange={event => change(edge => {
              if (event.target.value === "manual") delete edge.label_placement;
              else if (!Object.hasOwn(edge, "label_placement")) edge.label_placement = { kind: "polyline_midpoint", offset: { x: "0", y: "0" } };
            }, "/label_placement")}>
            <option value="manual">Manual</option><option value="polyline_midpoint">Follow edge midpoint</option>
          </select></label>
          {e.label_placement && <>
            <p className="production-help">The label follows the middle of the edge's length, with the offset below. The stored manual box is preserved; its width and height also size the following label. Choose Manual to use its stored position again.</p>
            <div className="production-plan-grid">{(["x", "y"] as const).map(key => <TextField key={key}
              label={prefix + " label offset " + key.toUpperCase()} value={e.label_placement!.offset[key]}
              onChange={value => change(edge => { if (edge.label_placement) edge.label_placement.offset[key] = value; }, "/label_placement/offset/" + key)} />)}</div>
          </>}
          <BoxFields label={prefix + " label box"} value={e.label_box} onChange={(key, value) => change(edge => { edge.label_box[key] = value; }, "/label_box/" + key)} />
          {e.waypoints.map((point, i) => <fieldset key={i}><legend>{prefix} waypoint {i + 1}</legend>{(["x", "y"] as const).map(key => <TextField key={key} label={prefix + " waypoint " + (i + 1) + " " + key} value={point[key]} onChange={value => {
            // These points have positional indices, not stable IDs. Editing
            // an old mounted field after a deletion must not retarget its
            // value to the next point at the same index.
            const live = session.draft.input.content.edges.find(edge => edge.id === e.id);
            if (!live || session.draft.sequence !== draft.sequence || i >= live.waypoints.length) return;
            change(edge => { edge.waypoints[i][key] = value; }, "/waypoints");
          }} />)}<button className="text-button" onClick={() => {
            const live = session.draft.input.content.edges.find(edge => edge.id === e.id);
            // Waypoints have positional identities. A second click from the
            // old render must not splice the next waypoint at the shifted index.
            if (!live || session.draft.sequence !== draft.sequence || i >= live.waypoints.length) return;
            change(edge => { edge.waypoints.splice(i, 1); }, "/waypoints");
          }}>Remove {prefix.toLowerCase()} waypoint {i + 1}</button></fieldset>)}
          <button className="secondary-button" disabled={e.waypoints.length >= GRAPH_LIMITS.waypoints} onClick={() => {
            const live = session.draft.input.content.edges.find(edge => edge.id === e.id);
            if (!live || live.waypoints.length >= GRAPH_LIMITS.waypoints) return;
            change(edge => { edge.waypoints.push({ x: "0", y: "0" }); }, "/waypoints");
          }}>Add {prefix.toLowerCase()} waypoint</button>
          <RationalFields label={prefix + " appearance start"} value={e.appearance.at} onChange={(value, part) => change(edge => { edge.appearance.at = value; }, "/appearance/at/" + part)} />
          <RationalFields label={prefix + " appearance duration"} value={e.appearance.duration} onChange={(value, part) => change(edge => { edge.appearance.duration = value; }, "/appearance/duration/" + part)} />
          <button className="text-button" disabled={raw.content.kind === "system_flow" && raw.content.events.some(event => event.edge_id === e.id)} onClick={() => {
            const live = session.draft.input.content;
            // An event may have been authored after this button rendered.
            // Its edge cannot be removed while the live event still owns it.
            if (!live.edges.some(edge => edge.id === e.id)
              || (live.kind === "system_flow" && live.events.some(event => event.edge_id === e.id))) return;
            edit(next => {
              if (next.content.kind === "causal_diagram")
                next.content.edges = next.content.edges.filter(edge => edge.id !== e.id);
              else next.content.edges = next.content.edges.filter(edge => edge.id !== e.id);
            }, path);
          }}>Remove {prefix.toLowerCase()}</button>
        </details>;
      })}
      <button className="secondary-button" disabled={raw.content.vertices.length < 2 || raw.content.edges.length >= GRAPH_LIMITS.edges || !profile} onClick={() => {
        const live = session.draft.input;
        if (!profile || live.content.vertices.length < 2 || live.content.edges.length >= GRAPH_LIMITS.edges) return;
        const base = graphToRaw(newSemanticGraph(props.project, props.scene!, profile, live.content.kind)).content.edges[0], id = crypto.randomUUID();
        edit(next => { const edge = { ...base, id, from_vertex_id: next.content.vertices[0].id, to_vertex_id: next.content.vertices[1].id };
          if (next.content.kind === "causal_diagram" && "basis" in edge) next.content.edges.push(edge); else if (next.content.kind === "system_flow" && "channel" in edge) next.content.edges.push(edge); }, "/content/edges/" + id);
      }}>Add edge</button>
      {raw.content.kind === "system_flow" && <>
        <h3>Synthetic flow events</h3>{raw.content.events.map((event, index) => {
          const prefix = "Event " + (index + 1), path = "/content/events/" + event.id;
          const change = (fn: (value: typeof event) => void, field: string) => edit(next => { if (next.content.kind === "system_flow") fn(next.content.events.find(item => item.id === event.id)!); }, path + field);
          return <details key={event.id} data-graph-event={event.id}><summary><DisclosureChevron />{prefix}, {event.label}</summary>
            <TextField label={prefix + " label"} multiline value={event.label} onChange={value => change(item => { item.label = value; }, "/label")} />
            <label className="production-field"><span>{prefix} edge</span><select aria-label={prefix + " edge"} value={event.edge_id} onChange={e => change(item => { item.edge_id = e.target.value; }, "/edge_id")}>{raw.content.edges.map(edge => <option key={edge.id} value={edge.id}>{edge.label}</option>)}</select></label>
            <RationalFields label={prefix + " start"} value={event.at} onChange={(value, part) => change(item => { item.at = value; }, "/at/" + part)} />
            <RationalFields label={prefix + " duration"} value={event.duration} onChange={(value, part) => change(item => { item.duration = value; }, "/duration/" + part)} />
            <button className="text-button" onClick={() => edit(next => { if (next.content.kind === "system_flow") next.content.events = next.content.events.filter(item => item.id !== event.id); }, path)}>Remove {prefix.toLowerCase()}</button>
          </details>;
        })}
        <button className="secondary-button" disabled={!flowEventSlot} onClick={() => {
          const currentDraft = session.draft.input, currentProfile = current.current.project.deliverables
            .find(item => item.id === currentDraft.variant_profile_ref);
          if (currentDraft.content.kind !== "system_flow" || !currentProfile) return;
          const slot = graphSuggestedFlowEventSlot(currentDraft.content, currentDraft.time_range.duration, currentProfile.frame_rate);
          if (!slot) return;
          const id = crypto.randomUUID();
          edit(next => { if (next.content.kind === "system_flow") next.content.events.push({
            id, edge_id: slot.edge_id, label: "Synthetic transfer", at: slot.at,
            duration: graphFrameTime(1, currentProfile.frame_rate),
          }); }, "/content/events/" + id);
        }}>Add synthetic event</button>
        {!flowEventSlot && raw.content.edges.length > 0 && raw.content.events.length < 64 && profile &&
          <p role="status">No one-frame synthetic event fits inside the authored Graph interval. Edit its timing, events or edges to make room.</p>}
      </>}
      {changed && !pending && <section aria-label="Graph source reconciliation"><h3>Saved Graph changed</h3><p>Your raw input remains retained. Review this revision before saving.</p>
        {merge?.conflicts.map(conflict => <label className="production-field" key={conflict.path}><span>{conflict.path || "Graph identity"}</span><select aria-label={"Resolve Graph " + (conflict.path || "identity")} value={choices[conflict.path] ?? ""} onChange={e => setChoices(old => ({ ...old, [conflict.path]: e.target.value as "current" | "input" }))}><option value="">Choose explicitly</option><option value="input">Keep my input</option><option value="current">Use current saved value</option></select><small>Saved: {JSON.stringify(conflict.current)}, Input: {JSON.stringify(conflict.input)}</small></label>)}
        <button className="secondary-button" disabled={busy} onClick={reconcile}>Review current Graph and keep unrelated changes</button>
      </section>}
      {pending && <section aria-label="Unconfirmed Graph submission"><h3>{graphUnconfirmed(draft) ? "Graph save outcome is unconfirmed" : draft.pending?.outcome === "REJECTED" ? "Graph change was rejected" : "Graph change was not sent"}</h3>
        <p>The original attempt and later input are retained. A matching saved value or history entry does not acknowledge the original Promise.</p>
        <button className="secondary-button" disabled={busy} onClick={() => void refresh()}>Refresh saved Project</button>
        <button className="secondary-button" disabled={busy || reviewing} onClick={() => void readOutcome()}>Inspect saved Graph outcome</button>
        {review && <><p>Read current source at r{review.project.revision}. {review.events.length} history entries inspected; none is treated as an ACK.</p>
          {review.recovery?.record.state === "recorded" && <p role="status">The original operation has a recorded saved result at r{review.recovery.record.historical_project.revision}. Continuing preserves the earlier copy and your later input.</p>}
          {graphUnconfirmed(draft) && review.recovery?.record.state !== "recorded" && <p role="status">
            No recorded result is available for the original operation. Keep it UNKNOWN; a later saved revision does not resolve it.
          </p>}
          <button className="secondary-button" disabled={busy || (graphUnconfirmed(draft) && review.recovery?.record.state !== "recorded")}
            onClick={continueEditing}>Continue Graph as a new reviewed intention</button></>}
      </section>}
      {inputIssue && <p role="status" className="production-error">{inputIssue}</p>}{lock && <p role="status">{lock}</p>}
      {session.backupError && <section aria-label="Graph recovery needs attention"><p role="alert">{session.backupError}</p><button className="secondary-button" disabled={busy} onClick={retryBackup}>Verify Graph recovery again</button>
        {session.recoveryProblem && session.recoveryObservation.rawObserved && session.recoveryObservation.raw !== null && <button className="secondary-button"
          onClick={() => download(session.recoveryObservation.raw!, "motionwright-graph-original-" + session.recoveryObservation.pointer + ".json")}>Download observed original Graph copy</button>}
      </section>}
      {session.error && <p role="alert" className="production-error">{session.error}</p>}{session.notice && <p role="status">{session.notice}</p>}
      <div className="production-button-row"><button className="primary-button" data-graph-save-gate={saveGate} disabled={!canSave} onClick={() => void send("save")}>{saved ? "Save Graph changes" : "Save semantic Graph"}</button>
        {saved && <button className="text-button" disabled={!canRemove} onClick={() => void send("remove")}>Remove saved Graph</button>}
        <button className="secondary-button" onClick={() => download()}>Download complete Graph input</button></div>
      <details><summary><DisclosureChevron />Recoverable Graph copies ({session.copies.length}{session.copiesLimited ? "+" : ""})</summary>
        <button className="secondary-button" onClick={() => { copies(session); notify(session); }}>Refresh Graph copies</button>
        {session.copies.map(copy => <div key={copy.key}><p>{copy.writerId}, {copy.value ? copy.value.draft.pending ? "Unconfirmed attempt retained" : "Author input" : "Unreadable bytes retained"}</p>
          <button className="secondary-button" onClick={() => download(copy.raw, "motionwright-graph-copy-" + copy.writerId + ".json")}>Download copy {copy.writerId.slice(0, 8)}</button>
          <button className="secondary-button" disabled={busy || pending || !copy.value || copy.writerId === session.custody.writerId} onClick={() => restore(copy)}>Restore copy {copy.writerId.slice(0, 8)}</button>
          <button className="text-button" disabled={busy || copy.writerId === session.custody.writerId} onClick={() => discard(copy)}>Discard copy {copy.writerId.slice(0, 8)}</button></div>)}
      </details>
      <section aria-label="Saved Graph reviews"><h3>Review saved Graph</h3><label className="production-field"><span>Graph review anchor</span><select aria-label="Graph review anchor" value={reviewResource} onChange={e => setReviewResource(e.target.value)}>
        {reviewResource !== "graph:" + draft.graphId && !reviewAnchor && <option value={reviewResource}>Unavailable saved review anchor, {reviewResource}</option>}
        <option value={"graph:" + draft.graphId}>Whole Graph</option>{saved?.content.vertices.map(vertex => <option key={vertex.id} value={"graph-vertex:" + draft.graphId + ":" + vertex.id}>{vertex.label}</option>)}
        {saved?.content.edges.map(edge => <option key={edge.id} value={"graph-edge:" + draft.graphId + ":" + edge.id}>{edge.label}</option>)}
      </select></label><button className="secondary-button" disabled={!reviewAnchor || busy} onClick={() => reviewAnchor && props.openReview(reviewAnchor)}>Open review of saved Graph</button>
        <p>Reviews refer to the saved revision and stable Graph identity. Editorial or technical review does not claim native fidelity or human craft acceptance.</p>
        {linkedReviews.map(item => <p key={item.id}>{item.status}, {item.kind}, {item.body}</p>)}
      </section>
    </section>
  </div>;
}

function GraphPreview({ graph, sceneStart, playhead, displayRate, label = "Editorial semantic Graph vector study" }: {
  graph: SemanticGraph; sceneStart: RationalTime; playhead?: number; displayRate?: RationalTime; label?: string;
}) {
  const markerId = "graph-arrow-" + useId().replace(/[^a-zA-Z0-9_-]/g, "_");
  const family = graph.style.font_family;
  const [fontAttempt, retryFont] = useState(0);
  const [fontState, setFontState] = useState<{ family: typeof family; ready: boolean; error: string | null }>({ family, ready: false, error: null });
  useEffect(() => {
    let current = true;
    setFontState({ family, ready: false, error: null });
    void loadGraphPreviewFont(family).then(() => {
      if (current) setFontState({ family, ready: true, error: null });
    }, reason => {
      if (current) setFontState({ family, ready: false, error: message(reason) });
    });
    return () => { current = false; };
  }, [family, fontAttempt]);
  const missing = graphPreviewMissingCodepoints(family, graphPreviewText(graph));
  if (missing.length) return <p role="status" className="production-help">Preview paused: {family} does not include {missing.slice(0, 8).join(", ")}{missing.length > 8 ? " and more characters" : ""}. Choose another supported font or edit the labels. The Graph input is preserved.</p>;
  if (fontState.family !== family || !fontState.ready) return fontState.family === family && fontState.error
    ? <div className="production-help"><p role="alert">Preview unavailable: {fontState.error} The Graph input is preserved.</p><button className="secondary-button" onClick={() => retryFont(value => value + 1)}>Retry Graph preview fonts</button></div>
    : <p role="status">Loading Graph preview fonts...</p>;
  const w = graph.reference_frame.width, h = graph.reference_frame.height;
  const clock = graphPreviewClock(graph, sceneStart, playhead, displayRate);
  const { inInterval, opacity } = clock;
  const activeEvents = graph.content.kind === "system_flow"
    ? graph.content.events.filter(event => clock.contains(event.at, event.duration)) : [];
  const textBox = (label: string, box: { x: number; y: number; width: number; height: number }, key: string) => {
    // Fixed v1 positions; this editorial SVG does not attest native font availability or fit.
    // Preserve literal LF, spaces and empty lines; never wrap, normalize, clip or scale the source.
    const lines = label.split("\n"), fontSize = graph.style.font_size, lineHeight = 1.2 * fontSize;
    return <g key={key} data-graph-label={key}>{lines.map((line, index) => <text key={index} data-graph-label-line={index}
      x={box.x + box.width / 2} y={box.y + box.height / 2 + (index - (lines.length - 1) / 2) * lineHeight + .35 * fontSize}
      textAnchor="middle" dominantBaseline="alphabetic" xmlSpace="preserve" fill={graph.style.text_color}
      style={{ fontFamily: graphPreviewFontFamily(family), fontWeight: 400, fontSize, fontStyle: "normal", fontStretch: "normal",
        fontKerning: "normal", fontVariantLigatures: "normal", fontSynthesis: "none", letterSpacing: 0, wordSpacing: 0, whiteSpace: "pre" }}>{line}</text>)}</g>;
  };
  return <svg className="production-study" role="img" aria-label={label} viewBox={`0 0 ${w} ${h}`} style={{ background: graph.style.background }}>
    <defs><marker id={markerId} markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto" markerUnits="strokeWidth"><path d="M 0 0 L 10 5 L 0 10 z" fill={graph.style.edge_color} /></marker></defs>
    <g opacity={inInterval ? 1 : 0} data-graph-active-interval={inInterval}>
    {graph.content.edges.map(edge => <g key={edge.id} opacity={opacity(edge.appearance)}><polyline points={graphEdgePoints(graph, edge).map(point => `${point.x},${point.y}`).join(" ")} stroke={graph.style.edge_color} strokeWidth={graph.style.edge_width} fill="none" markerEnd={`url(#${markerId})`} />
      {/* Film content: matches the rendered Graph label (semanticGraphFonts.ts) until the owner decides on in-film separators. */}
      {textBox(edge.label + ("influence" in edge ? " \u00b7 " + ({ positive: "+", negative: "−", unspecified: "?" }[edge.influence]) : " \u00b7 " + edge.channel)
        + activeEvents.filter(event => event.edge_id === edge.id).map(event => "\n" + event.label).join(""), graphEdgeLabelBox(graph, edge), edge.id + "-label")}</g>)}
    {graph.content.vertices.map(vertex => <g key={vertex.id} opacity={opacity(vertex.appearance)}>{vertex.shape === "circle" ? <ellipse cx={vertex.box.x + vertex.box.width / 2} cy={vertex.box.y + vertex.box.height / 2} rx={vertex.box.width / 2} ry={vertex.box.height / 2} fill={graph.style.vertex_fill} /> : <rect {...vertex.box} rx={Math.min(vertex.box.width, vertex.box.height) * .04} ry={Math.min(vertex.box.width, vertex.box.height) * .04} fill={graph.style.vertex_fill} />}
      {textBox(vertex.label + (vertex.unit.kind === "symbol" ? " (" + vertex.unit.symbol + ")" : ""), vertex.box, vertex.id + "-label")}</g>)}
    {textBox(graph.content.kind === "system_flow" ? graph.content.source.disclosure : graph.content.edges.map(edge => edge.basis.kind === "author_hypothesis" ? "Hypothesis: " + edge.basis.disclosure : "Declared claim: " + edge.basis.claim_id).join("\n"), graph.style.disclosure_box, "disclosure")}
    {activeEvents.map(event => {
      const edge = graph.content.edges.find(item => item.id === event.edge_id)!; return <g key={event.id}><polyline points={graphEdgePoints(graph, edge).map(point => `${point.x},${point.y}`).join(" ")} stroke={graph.style.accent_color} strokeWidth={graph.style.edge_width * 2} fill="none" /></g>;
    })}
    </g>
    {!inInterval && <text x={w / 2} y={h / 2} textAnchor="middle" fill={graph.style.text_color} fontSize={graph.style.font_size} style={{ fontFamily: graphPreviewFontFamily(family), fontWeight: 400, fontSynthesis: "none" }}>Outside the authored Graph interval</text>}
  </svg>;
}
