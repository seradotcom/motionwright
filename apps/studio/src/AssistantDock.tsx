import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode, Ref, RefObject } from "react";
import { createPortal } from "react-dom";
import { NoteGlyph as BoardItemGlyph } from "./board/boardIcons";
import { ArrowUp, Check, ChevronDown, Clock3, Download, FileDiff, FileUp, Film, Layers, Link2, Maximize, MessageSquare, Palette, Pencil, AssistantAI, PanelLeft, PanelRight, Plus, X } from "./studioIcons";
import { assistantObjectiveMatches, assistantPlanningMatches, assistantReferenceTransferType, createAssistantBoardRequest, createAssistantPlanningRequest,
  createAssistantRequest, MAX_ASSISTANT_PROPOSAL_BYTES, MAX_ASSISTANT_REFERENCES, readAssistantObjectiveProposal,
  readAssistantPlanningProposal, readAssistantProposal, readAssistantReferenceDrag, resolveAssistantAsset, resolveAssistantBrand, resolveAssistantReference, reviewAssistantObjectiveAgain,
  type AssistantAssetReference, type AssistantBoardReference, type AssistantBoardRelation, MAX_ASSISTANT_BOARD_RELATIONS, relationsFor, type AssistantComposerPrefill, type AssistantPrefillResult as PrefillResult, type AssistantObjectiveProposal, type AssistantPlanningProposal, type AssistantPlanningTarget, type AssistantReference } from "./assistantExchange";
import type { ScopedChangeDraft } from "./scopedChangeDraft";
import type { AssetDescription } from "./MediaWorkspace";
import ConnectAgentDialog from "./agent/ConnectAgentDialog";
import RunnerChip, { type RunnerChipHandle } from "./agent/RunnerChip";
import { headlessPrompt } from "./agent/agentCatalog";
import { chatAppRequestText, disconnectedEvent, useAgentRunner } from "./agent/agentRunners";
import { CopyButton } from "./settings/AgentBridgeSettings";
import { agentBridge, bridgeAvailable, inboxReview, liveConnections, useBridgeState } from "./agent/agentBridgeApi";
import SceneCodeReview from "./agent/SceneCodeReview";
import { createSceneCodeRequest, MAX_SCENE_CODE_PROPOSAL_BYTES, readSceneCodeProposal, sceneLimits, type KeepAsIs, type SceneLimits } from "./agent/sceneCode";
import ProposalTray, { type ProposalReviewTarget } from "./agent/ProposalTray";
import AgentAttachmentPicker, { type AttachableMedia } from "./AgentAttachmentPicker";
import AgentActionsMenu from "./AgentActionsMenu";
import AgentConversationPin from "./AgentConversationPin";
import AgentRecentProjects from "./AgentRecentProjects";
import AgentRequestText from "./AgentRequestText";
import AgentWelcome, { AgentSuggestions, agentFollowUps } from "./AgentWelcome";
import AssistantPlanningReview from "./AssistantPlanningReview";
import { useAgentConversations, type AgentConversationLink, type AgentConversations, type AssistantComposer } from "./agentConversations";
import { timelineSelectionScope } from "./timelineSelection";
import { frameAnnotationLabel, type FrameAnnotation } from "./programFrameAnnotation";
import { seconds, type Project, type Scene } from "./types";
import { freeSceneOf } from "./freeScene/freeScene";
import type { TimelineEdit } from "./timelineEdits";
import { Button, Checkbox, Chip, Hint, IconButton, MenuRow } from "./ui";

interface Props {
  project: Project;
  open: boolean;
  panelRef?: Ref<HTMLElement>;
  placementControl?: ReactNode;
  sceneReferenceReceiver?: RefObject<((reference: AssistantReference) => void) | null>;
  frameAnnotationReceiver?: RefObject<((annotation: FrameAnnotation, action?: "remove" | "update") => string | null) | null>;
  projectMedia: readonly AssetDescription[];
  mediaPickup?: AssistantAssetReference;
  onMediaPicked?: (reference: AssistantAssetReference) => void;
  /**
   * A prompt to place in the composer as a draft, with any Board items as chips. The dock sends it only when
   * `prepare` is set (the Board's anchored composer, where the person pressed Prepare request).
   */
  composerPrefill?: AssistantComposerPrefill;
  /** Whether the Board is open, where agents' board proposals are placed. */
  boardOpen?: boolean;
  onComposerPrefilled?: (prefill: AssistantComposerPrefill) => void;
  scene: Scene | null;
  selectedNodeId: string | null;
  playhead: number;
  busy: boolean;
  reviewing: boolean;
  filesOpen: boolean;
  composerId: string | null;
  initialComposer: AssistantComposer;
  conversations?: AgentConversations;
  onComposerChange: (next: AssistantComposer) => void;
  changeFilesDraft: ChangeFilesDraft;
  onChangeFilesDraft: (fields: Partial<ChangeFilesDraft>) => void;
  onClose: () => void;
  onOpenFiles: (launcher: HTMLButtonElement) => void;
  onCloseFiles: () => void;
  onReview: (input: { nodeId: string | null; launcher: HTMLButtonElement; draft?: ScopedChangeDraft; fromFiles?: boolean }) => void;
  onOpenReview: (nodeId: string | null) => void;
  onUseObjective?: (proposal: AssistantObjectiveProposal) => void;
  onUsePlanning?: (proposal: AssistantPlanningProposal) => void;
  onOpenRecentProject?: (projectId: string) => Promise<void>;
  onOpenConversation?: (link: AgentConversationLink) => Promise<void>;
  resumeConversation?: AgentConversationLink;
  onConversationResumed?: (link: AgentConversationLink) => void;
  onManageRunners?: () => void;
  /** Saves scenes an agent wrote. Only where they can be shown first. */
  onSceneEdit?: (edit: TimelineEdit) => Promise<void>;
  deliverableId?: string | null;
}

/** Scenes written as code: this one, the attached ones or the whole film. */
type CodeTarget = "code" | "attached" | "film";
const codeTargets: readonly string[] = ["code", "attached", "film"];
type ExchangeTarget = AssistantPlanningTarget | CodeTarget | "objective" | "objects";
type ProposalFile = { name: string; raw: string; revision: number; nodeId: string | null; target: ExchangeTarget };
type EditingScope = AssistantPlanningTarget | CodeTarget | "objective" | "selection" | { nodeId: string | null };
type ChangeFilesDraft = { scope?: EditingScope; rawProposal: string; proposalFile: ProposalFile | null };
const emptyChangeFilesDraft: ChangeFilesDraft = { rawProposal: "", proposalFile: null };
type ObjectiveReview = { proposal: AssistantObjectiveProposal; saved: string };
const assistantPrepareCopy = {
  short: "Prepare",
  action: "Prepare request",
  attach: "Attach",
  attachSelection: "Attach selection",
  guidance: "Enter prepares a local request. Shift + Enter adds a line.",
};

function revealCompactInstruction(input: HTMLTextAreaElement | null, actions: HTMLDivElement | null) {
  const viewport = input?.closest<HTMLElement>(".editor-grid.assistant-after-program");
  if (!viewport || !input || !actions) return;
  const visible = viewport.getBoundingClientRect();
  const field = input.getBoundingClientRect();
  const controls = actions.getBoundingClientRect();
  const margin = 4;
  if (controls.bottom > visible.bottom - margin) {
    viewport.scrollTop += Math.ceil(controls.bottom - visible.bottom + margin);
  } else if (field.top < visible.top + margin) {
    viewport.scrollTop -= Math.ceil(visible.top - field.top + margin);
  }
}

type AgentDockProps = Omit<Props, "composerId" | "initialComposer" | "onComposerChange" | "conversations"
  | "changeFilesDraft" | "onChangeFilesDraft"> & {
  proposalScope: string | null;
  persistent: boolean;
};

export default function AgentDock({ proposalScope, persistent, ...props }: AgentDockProps) {
  const conversations = useAgentConversations(timelineSelectionScope(props.project), props.project.title, props.open, persistent);
  const [changeFilesDrafts, setChangeFilesDrafts] = useState(() => new Map<string, ChangeFilesDraft>());
  const changeFilesDraft = proposalScope ? changeFilesDrafts.get(proposalScope) ?? emptyChangeFilesDraft : emptyChangeFilesDraft;
  const updateChangeFilesDraft = (fields: Partial<ChangeFilesDraft>) => {
    if (!proposalScope) return;
    setChangeFilesDrafts(previous => {
      const next = new Map(previous);
      const draft = { ...(previous.get(proposalScope) ?? emptyChangeFilesDraft), ...fields };
      if (draft.scope || draft.rawProposal || draft.proposalFile) next.set(proposalScope, draft);
      else next.delete(proposalScope);
      return next;
    });
  };
  return <AssistantDock key={proposalScope} {...props} composerId={conversations.id} initialComposer={conversations.composer}
    onComposerChange={conversations.update} conversations={persistent ? conversations : undefined}
    changeFilesDraft={changeFilesDraft} onChangeFilesDraft={updateChangeFilesDraft} />;
}

function AssistantDock({ project, open, panelRef, placementControl, sceneReferenceReceiver, frameAnnotationReceiver, scene,
  selectedNodeId, playhead, busy, reviewing, filesOpen, composerId, initialComposer, conversations, onComposerChange,
  projectMedia, mediaPickup, onMediaPicked, composerPrefill, boardOpen = false, onComposerPrefilled, changeFilesDraft, onChangeFilesDraft,
  onClose, onOpenFiles, onCloseFiles, onReview, onOpenReview, onUseObjective, onUsePlanning, onOpenRecentProject,
  onOpenConversation, resumeConversation, onConversationResumed, onManageRunners, onSceneEdit, deliverableId = null }: Props) {
  const runner = useAgentRunner();
  const { state: bridgeState } = useBridgeState();
  const shareProjectContext = liveConnections(bridgeState).some(connection => connection.read_scope === "whole_project");
  // Agents with Whole project access read the saved project as the Studio last published it.
  useEffect(() => {
    if (!bridgeState?.enabled || !bridgeAvailable()) return;
    // Requests prepared on an older revision can no longer be answered.
    agentBridge.closeStaleRequests(project.id, project.revision).catch(() => { /* agents get stale_source instead */ });
    if (shareProjectContext) agentBridge.publishContext(project.id).catch(() => { /* agents see the previous context and get stale_source */ });
  }, [bridgeState?.enabled, shareProjectContext, project.id, project.revision, project.generation, project.active_branch]);
  const { scope, rawProposal, proposalFile } = changeFilesDraft;
  const [reviewedPlan, setReviewedPlan] = useState<AssistantPlanningProposal | null>(null);
  const planningHeading = useRef<HTMLHeadingElement>(null);
  const [objectiveReview, setObjectiveReview] = useState<ObjectiveReview | null>(null);
  const [objectiveError, setObjectiveError] = useState<string | null>(null);
  const objectiveHeading = useRef<HTMLHeadingElement>(null);
  const [composer, setComposer] = useState(initialComposer);
  const { intention, requests, references, brand, planningProposals, assetReferences = [], boardReferences = [], boardRelations, historyOpen = false } = composer;
  const attachedRelations = Math.min(relationsFor(boardRelations, boardReferences).length, MAX_ASSISTANT_BOARD_RELATIONS);
  const [allBoardChips, setAllBoardChips] = useState(false);
  const mediaReferences = assetReferences.map(reference => ({ reference, asset: resolveAssistantAsset(project, reference) }));
  const attachableMedia = useMemo(() => projectMedia.filter((item): item is AttachableMedia => Boolean(item.asset.content_sha256)),
    [projectMedia]);
  const referenceCount = references.length + assetReferences.length;
  const unavailableMedia = mediaReferences.some(item => !item.asset);
  const [conversationPlanId, setConversationPlanId] = useState<string | null>(null);
  const [showConversationPlan, setShowConversationPlan] = useState(false);
  const conversationPlanHeading = useRef<HTMLHeadingElement>(null);
  const conversationPlanLauncher = useRef<HTMLButtonElement | null>(null);
  const conversationPlan = planningProposals?.find(item => item.id === conversationPlanId);
  const conversationPlanVisible = Boolean(conversationPlan && showConversationPlan && onUsePlanning);
  useLayoutEffect(() => {
    if (open && conversationPlanVisible) conversationPlanHeading.current?.focus();
  }, [open, conversationPlanVisible, conversationPlanId]);
  const conversationFocus = useRef(false);
  const historyButton = useRef<HTMLButtonElement>(null);
  const [composerOwner, setComposerOwner] = useState(composerId);
  useLayoutEffect(() => {
    if (composerOwner === composerId) return;
    setComposerOwner(composerId);
    setComposer(initialComposer);
    setPreparedNotice("");
    setConversationPlanId(null);
    setShowConversationPlan(false);
    conversationPlanLauncher.current = null;
    if (conversationFocus.current) {
      conversationFocus.current = false;
      const field = instructionInput.current;
      if (field) field.focus();
      else historyButton.current?.focus();
    }
  }, [composerOwner, composerId, initialComposer]);
  const savedBrand = project.production_design?.brand_profile;
  const attachedBrand = brand ? resolveAssistantBrand(project, brand) : null;
  const requestHistoryId = useId();
  const conversationHistoryId = useId();
  const currentProjectConversationsId = useId();
  const [currentProjectConversationsOpen, setCurrentProjectConversationsOpen] = useState(true);
  const [conversationHistoryOpen, setConversationHistoryOpen] = useState(false);
  const conversationHistoryHeading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (!open || !conversationHistoryOpen) return;
    const heading = conversationHistoryHeading.current;
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [open, conversationHistoryOpen]);
  const selectConversation = (id: string) => {
    setConversationHistoryOpen(false);
    if (id === composerId) {
      requestAnimationFrame(() => (instructionInput.current ?? historyButton.current)?.focus());
      return;
    }
    conversationFocus.current = true;
    conversations?.select(id);
  };
  const openSavedConversation = async (link: AgentConversationLink) => {
    if (timelineSelectionScope(link.project) === timelineSelectionScope(project)
        && conversations?.index.some(item => item.id === link.id)) {
      selectConversation(link.id);
    } else {
      await onOpenConversation?.(link);
    }
  };
  const showRequests = Boolean(conversations) || historyOpen;
  const [resumeMissing, setResumeMissing] = useState(false);
  const resumeAttempt = useRef<AgentConversationLink | null>(null);
  useLayoutEffect(() => {
    if (!open || !resumeConversation || resumeAttempt.current === resumeConversation || !conversations || conversations.loading) return;
    resumeAttempt.current = resumeConversation;
    const isCurrent = () => resumeAttempt.current === resumeConversation;
    const finish = (found: boolean) => {
      if (!isCurrent()) return;
      onConversationResumed?.(resumeConversation);
      setResumeMissing(!found);
      setConversationHistoryOpen(false);
      requestAnimationFrame(() => (instructionInput.current ?? historyButton.current)?.focus());
    };
    void conversations.resume(resumeConversation.id, isCurrent).then(finish, () => finish(false));
  }, [conversations, open, resumeConversation, onConversationResumed]);
  useLayoutEffect(() => () => { resumeAttempt.current = null; }, []);
  const addReferenceButton = useRef<HTMLButtonElement>(null);
  const referenceList = useRef<HTMLUListElement>(null);
  const preparedRequests = useRef<HTMLOListElement>(null);
  const [preparedNotice, setPreparedNotice] = useState("");
  const referenceFocusIndex = useRef<number | null>(null);
  const [referenceNotice, setReferenceNotice] = useState<{ text: string; visible?: boolean }>({ text: "" });
  const runnerChip = useRef<RunnerChipHandle>(null);
  const [connecting, setConnecting] = useState<{ connectionId?: string } | null>(null);
  const [sharedNotice, setSharedNotice] = useState("");
  // A chosen agent that was disconnected elsewhere is said once, here.
  useEffect(() => {
    const announce = (event: Event) => setReferenceNotice({ text: (event as CustomEvent<string>).detail + " was disconnected.", visible: true });
    window.addEventListener(disconnectedEvent, announce);
    return () => window.removeEventListener(disconnectedEvent, announce);
  }, []);
  const referenceHelpId = useId();
  const [referenceDrop, setReferenceDrop] = useState(false);
  useEffect(() => {
    if (!open) return;
    const clear = () => setReferenceDrop(false);
    window.addEventListener("dragend", clear, true);
    return () => window.removeEventListener("dragend", clear, true);
  }, [open]);
  useLayoutEffect(() => {
    const index = referenceFocusIndex.current;
    if (index === null) return;
    referenceFocusIndex.current = null;
    const buttons = referenceList.current?.querySelectorAll("button");
    const target = buttons?.length ? buttons[Math.min(index, buttons.length - 1)] : addReferenceButton.current;
    target?.focus();
  }, [references]);
  useLayoutEffect(() => {
    const list = preparedRequests.current;
    if (open && showRequests && list) list.scrollTop = list.scrollHeight;
  }, [open, showRequests, requests.length]);
  const updateComposer = (fields: Partial<AssistantComposer>) => {
    const next = { ...composer, ...fields };
    onComposerChange(next);
    setComposer(next);
  };
  /** A suggestion only fills the composer; the user still sends it. */
  const fillComposer = (prompt: string) => {
    updateComposer({ intention: prompt, requests, references });
    requestAnimationFrame(() => {
      const input = instructionInput.current;
      if (!input) return;
      input.focus({ preventScroll: true });
      input.setSelectionRange(prompt.length, prompt.length);
    });
  };
  const filesDialog = useRef<HTMLDialogElement>(null);
  const filesHeading = useRef<HTMLHeadingElement>(null);
  const returnToFileAction = useRef<HTMLButtonElement | null>(null);
  const planningReviewLauncher = useRef<HTMLButtonElement | null>(null);
  const [readingFile, setReadingFile] = useState<string | null>(null);
  const [error, setError] = useState<{ field: "instruction" | "proposal"; message: string } | null>(null);
  const [proposalFileError, setProposalFileError] = useState<string | null>(null);
  const proposalFileInput = useRef<HTMLInputElement>(null);
  const proposalFileButton = useRef<HTMLButtonElement>(null);
  const fileReviewButton = useRef<HTMLButtonElement>(null);
  const fileRead = useRef<symbol | null>(null);
  const focusAcceptedFile = useRef(false);
  const fileStatusId = useId();
  const fileErrorId = useId();
  const errorId = useId();
  const instructionInput = useRef<HTMLTextAreaElement>(null);
  const attachmentPicker = useRef<HTMLDivElement>(null);
  const attachmentShortcut = useRef<{ text: string; index: number; owner: typeof composerId } | null>(null);
  const restoreAttachmentFocus = (field = instructionInput.current) => {
    field?.focus({ preventScroll: true });
  };
  const acceptAttachment = (attach: (instruction?: string) => boolean) => {
    const field = instructionInput.current;
    const shortcut = attachmentShortcut.current;
    attachmentShortcut.current = null;
    const sameDraft = shortcut && shortcut.owner === composerId && field?.value === shortcut.text;
    const next = sameDraft ? shortcut.text.slice(0, shortcut.index) + shortcut.text.slice(shortcut.index + 1) : undefined;
    const attached = attach(next);
    restoreAttachmentFocus(field);
    if (attached && sameDraft && field) requestAnimationFrame(() => {
      if (instructionInput.current === field && document.activeElement === field && field.value === next)
        field.setSelectionRange(shortcut.index, shortcut.index);
    });
  };
  const instructionActions = useRef<HTMLDivElement>(null);
  const annotationFocus = useRef(false);
  const takenMedia = useRef<AssistantAssetReference | null>(null);
  useLayoutEffect(() => {
    const field = instructionInput.current;
    if (field && document.activeElement === field) revealCompactInstruction(field, instructionActions.current);
  }, [intention, error]);
  const proposalInput = useRef<HTMLTextAreaElement>(null);
  const filesTitleId = useId();
  const instructionId = useId();
  const instructionHelpId = useId();
  const pastedContentsId = useId();
  const filesVisible = filesOpen && !reviewing;
  useLayoutEffect(() => {
    const dialog = filesDialog.current;
    if (!dialog) return;
    if (!filesOpen) returnToFileAction.current = null;
    if (filesVisible && !dialog.open) {
      dialog.showModal();
      const target = returnToFileAction.current;
      returnToFileAction.current = null;
      if (target?.isConnected && !target.disabled) target.focus();
      else filesHeading.current?.focus();
    } else if (!filesVisible && dialog.open) {
      dialog.close();
    }
  }, [filesOpen, filesVisible]);
  const closeFiles = () => {
    returnToFileAction.current = null;
    filesDialog.current?.close();
    onCloseFiles();
  };
  useLayoutEffect(() => {
    if (!error) return;
    const input = error.field === "proposal" ? proposalInput.current : instructionInput.current;
    input?.focus({ preventScroll: true });
    input?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [error]);
  useLayoutEffect(() => {
    const field = instructionInput.current;
    const container = field?.parentElement;
    if (!field || !container || CSS.supports("field-sizing: content")) return;
    const measure = () => {
      field.style.blockSize = "auto";
      field.style.blockSize = field.scrollHeight + field.offsetHeight - field.clientHeight + "px";
    };
    measure();
    let width = container.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width === container.clientWidth) return;
      width = container.clientWidth;
      measure();
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [intention, open, scene]);
  const [keep, setKeep] = useState<readonly KeepAsIs[]>([]);
  const [sceneReview, setSceneReview] = useState<{ raw: string; from: string; proposalId: string | null; limits?: SceneLimits } | null>(null);
  const attachedScenes = [...new Set(references.filter(item => !item.nodeId && !item.frameAnnotation
    && project.scenes.some(saved => saved.id === item.sceneId)).map(item => item.sceneId))];
  // Scenes start as code unless they already hold objects from Canvas.
  const codeTarget: CodeTarget | null = !onSceneEdit ? null
    : scope === "film" || (scope === undefined && !scene) ? "film"
    : scope === "attached" && attachedScenes.length ? "attached"
    : scene && (scope === "code" || scope === "attached" || (scope === undefined && (Boolean(freeSceneOf(project, scene.id)) || !scene.nodes.length))) ? "code" : null;
  const codeScenes = codeTarget === "attached" ? attachedScenes : codeTarget === "code" ? [scene!.id] : null;
  const hasVoice = Boolean(project.audio.active_voice_track_id);
  const kept = keep.filter(item => item !== "voice" || hasVoice);
  const planningTarget = codeTarget ? null : onUsePlanning && (!scene || scope === "new-scene") ? "new-scene"
    : onUsePlanning && scope === "scene-order" && project.scenes.length > 1 ? "scene-order" : null;
  const planningReview = reviewedPlan?.kind === planningTarget ? reviewedPlan : null;
  const objectiveEditing = Boolean(!codeTarget && !planningTarget && onUseObjective && typeof scope !== "object"
    && (!scene?.nodes.length || scope === undefined || scope === "objective"));
  const exchangeTarget: ExchangeTarget = codeTarget ?? planningTarget ?? (objectiveEditing ? "objective" : "objects");
  const nodeId = exchangeTarget !== "objects" ? null : typeof scope === "object" ? scope.nodeId : selectedNodeId;
  const sceneTime = scene ? Math.min(seconds(scene.duration), Math.max(0, playhead - seconds(scene.start))) : 0;
  const scopeAvailable = Boolean(codeTarget) || Boolean(planningTarget) || Boolean(scene && (objectiveEditing || (scene.nodes.length > 0
    && (nodeId === null || scene.nodes.some(node => node.id === nodeId)))));
  const currentFile = proposalFile && proposalFile.revision === project.revision && proposalFile.nodeId === nodeId
    && proposalFile.target === exchangeTarget
    ? proposalFile : null;
  useLayoutEffect(() => {
    setReadingFile(null);
    return () => { fileRead.current = null; };
  }, [filesVisible, project.revision, nodeId, exchangeTarget]);
  useLayoutEffect(() => {
    setProposalFileError(null);
    setObjectiveError(null);
  }, [filesVisible, project.revision, nodeId, exchangeTarget]);
  const planCurrent = Boolean(planningReview && assistantPlanningMatches(project, planningReview));
  useLayoutEffect(() => {
    if (planningReview && filesVisible) planningHeading.current?.focus();
  }, [planningReview, filesVisible, planCurrent]);
  const objectiveCurrent = Boolean(scene && objectiveReview && assistantObjectiveMatches(project, scene, objectiveReview.proposal));
  useLayoutEffect(() => {
    if (objectiveReview && objectiveEditing && filesVisible) objectiveHeading.current?.focus();
  }, [objectiveReview, objectiveEditing, filesVisible, objectiveCurrent]);
  useLayoutEffect(() => {
    if (!focusAcceptedFile.current) return;
    focusAcceptedFile.current = false;
    const launcher = fileReviewButton.current;
    if (filesVisible && launcher && !launcher.disabled && document.activeElement === proposalFileButton.current) {
      launcher.focus({ preventScroll: true });
      launcher.scrollIntoView({ block: "center", inline: "nearest" });
    }
  }, [filesVisible, proposalFile]);
  const changeScope = (value: string) => {
    onChangeFilesDraft({ scope: value === "selection" || value === "objective" || value === "new-scene" || value === "scene-order"
      || codeTargets.includes(value) ? value as EditingScope : { nodeId: value === "scene" ? null : value.slice(7) } });
    setError(null);
  };
  const scopeLabel = codeTarget ? { code: "This scene", attached: attachedScenes.length === 1 ? "Attached scene" : attachedScenes.length + " attached scenes", film: "Whole film" }[codeTarget]
    : planningTarget === "new-scene" ? "New blank scene" : planningTarget === "scene-order" ? "Scene order" : objectiveEditing ? "Scene objective"
    : nodeId ? scene?.nodes.find(node => node.id === nodeId)?.name ?? "Object unavailable" : "Whole scene";
  const editableSceneScope = Boolean(scene && (scene.nodes.length > 0 || onUseObjective || onUsePlanning || onSceneEdit));
  const scopeSource = planningTarget || codeTarget === "film" ? project.title : scene?.name;
  const resolvedReferences = references.map(reference => {
    const resolved = resolveAssistantReference(project, reference);
    return { reference, available: Boolean(resolved), label: reference.frameAnnotation
      ? frameAnnotationLabel(reference.frameAnnotation) : resolved?.object?.name ?? resolved?.scene.name ?? reference.label };
  });
  const selectedObject = scene?.nodes.find(item => item.id === selectedNodeId);
  const addReference = (reference: AssistantReference | null, nextInstruction = intention) => {
    const resolved = reference ? resolveAssistantReference(project, reference) : null;
    if (!resolved || !reference) {
      setReferenceNotice({ text: "That scene or layer is unavailable. Drag again from the current project.", visible: true });
      return false;
    }
    const target = { ...reference, label: resolved.object?.name ?? resolved.scene.name };
    if (references.some(reference => !reference.frameAnnotation && reference.sceneId === target.sceneId && reference.nodeId === target.nodeId)) {
      setReferenceNotice({ text: "Selection is already attached." });
      return false;
    }
    if (referenceCount >= MAX_ASSISTANT_REFERENCES) {
      setReferenceNotice({ text: "Remove a reference to attach another. You can use up to eight.", visible: true });
      return false;
    }
    setConversationHistoryOpen(false);
    updateComposer({ intention: nextInstruction, requests, references: [...references, target] });
    setReferenceNotice({ text: "Attached " + target.label + "." });
    return true;
  };
  useLayoutEffect(() => {
    if (!open || !sceneReferenceReceiver) return;
    sceneReferenceReceiver.current = addReference;
    return () => { sceneReferenceReceiver.current = null; };
  });
  useLayoutEffect(() => {
    if (!frameAnnotationReceiver || reviewing) return;
    frameAnnotationReceiver.current = (annotation, action) => {
      if (action === "remove") {
        updateComposer({ intention, requests, references: references.filter(item => item.frameAnnotation?.id !== annotation.id) });
        return null;
      }
      if (!action && !scene?.nodes.length) return "Choose an editable scene before attaching this mark.";
      const reference = { sceneId: annotation.source.scene_id, nodeId: null, frameAnnotation: annotation, label: frameAnnotationLabel(annotation) };
      if (!resolveAssistantReference(project, reference)) return "The source frame changed. Annotate the current frame again.";
      const existing = references.findIndex(item => item.frameAnnotation?.id === annotation.id);
      if (action === "update") {
        if (existing >= 0) updateComposer({ intention, requests, references: references.map((item,index) => index === existing ? reference : item) });
        return null;
      }
      if (existing < 0 && referenceCount >= MAX_ASSISTANT_REFERENCES) {
        return "Remove a reference from the Agent draft to make room.";
      }
      setConversationHistoryOpen(false);
      annotationFocus.current = true;
      updateComposer({ intention: intention.trim() ? intention : annotation.note, requests, references: existing < 0
        ? [...references, reference] : references.map((item, index) => index === existing ? reference : item) });
      setReferenceNotice({ text: "Attached " + reference.label + "." });
      return null;
    };
    return () => { frameAnnotationReceiver.current = null; };
  });
  const addMediaReference = (reference: AssistantAssetReference, nextInstruction = intention) => {
    const asset = resolveAssistantAsset(project, reference);
    const existing = assetReferences.findIndex(item => item.id === reference.id);
    if (!asset) {
      setReferenceNotice({ text: "That media reference is unavailable. Select the current source in Media.", visible: true });
      return false;
    }
    if (assetReferences[existing]?.sha256 === asset.sha256) {
      setReferenceNotice({ text: "This file is already attached." });
      return false;
    }
    if (existing < 0 && referenceCount >= MAX_ASSISTANT_REFERENCES) {
      setReferenceNotice({ text: "Remove a reference to attach another. You can use up to eight.", visible: true });
      return false;
    }
    setConversationHistoryOpen(false);
    const next = existing < 0 ? [...assetReferences, reference]
      : assetReferences.map((item, index) => index === existing ? reference : item);
    updateComposer({ intention: nextInstruction, assetReferences: next, historyOpen: false });
    setReferenceNotice({ text: "Attached " + asset.name + " as a media reference." });
    return true;
  };
  const takenPrefill = useRef<AssistantComposerPrefill | null>(null);
  useLayoutEffect(() => {
    // A prefill to prepare comes from the Board while the panel is closed.
    if ((!open && !composerPrefill?.prepare) || !composerPrefill || takenPrefill.current === composerPrefill || !composerId || composerOwner !== composerId) return;
    takenPrefill.current = composerPrefill;
    onComposerPrefilled?.(composerPrefill);
    const board = composerPrefill.board;
    if (composerPrefill.prepare) {
      prepare({ intention: composerPrefill.prompt, board: board ?? [], relations: composerPrefill.relations, report: composerPrefill.report,
        boardRead: composerPrefill.boardRead });
      return;
    }
    if (board) {
      setAllBoardChips(false);
      updateComposer({ intention: composerPrefill.prompt || intention, boardReferences: board.length ? board : undefined,
        boardRelations: board.length && composerPrefill.relations?.length ? composerPrefill.relations : undefined, historyOpen: false });
      requestAnimationFrame(() => instructionInput.current?.focus({ preventScroll: true }));
      return;
    }
    fillComposer(composerPrefill.prompt);
  });
  useLayoutEffect(() => {
    if (!open || !mediaPickup || takenMedia.current === mediaPickup || !composerId || composerOwner !== composerId) return;
    takenMedia.current = mediaPickup;
    onMediaPicked?.(mediaPickup);
    if (addMediaReference(mediaPickup)) requestAnimationFrame(() => {
      const field = instructionInput.current;
      if (field?.getClientRects().length) field.focus();
    });
  });
  useLayoutEffect(() => {
    if (!open || !annotationFocus.current) return;
    annotationFocus.current = false;
    const focus = requestAnimationFrame(() => instructionInput.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(focus);
  }, [open, references]);
  const removeReference = (index: number) => {
    const { label } = resolvedReferences[index];
    referenceFocusIndex.current = index;
    updateComposer({ intention, requests, references: references.filter((_, item) => item !== index) });
    if (error?.field === "instruction") setError(null);
    setReferenceNotice({ text: "Removed " + label + "." });
  };
  const prepare = (override?: { intention: string; board: readonly AssistantBoardReference[]; relations?: readonly AssistantBoardRelation[];
    report?: (result: PrefillResult) => void; boardRead?: AssistantComposerPrefill["boardRead"]; }) => {
    const boardRead = override?.boardRead;
    const text = override ? override.intention : intention;
    const board = override ? override.board : boardReferences;
    const relations = relationsFor(override ? override.relations : boardRelations, board);
    const report = override?.report;
    // From the Board the text and chips are kept in the composer whatever happens, so nothing typed is lost.
    const keep = () => {
      if (override) updateComposer({ intention: text, boardReferences: board.length ? [...board] : undefined,
        boardRelations: relations.length ? [...relations] : undefined, historyOpen: false });
    };
    if (!override && !open) return;
    if (conversations?.loading || !text.trim()) return;
    if (!scopeAvailable && !boardRead) {
      keep();
      report?.({ state: "failed", message: "Choose a scene to work on in the Agent panel." });
      return;
    }
    // With nowhere to send, nothing is prepared: the destination menu opens and the text stays.
    if (runner.kind === "none" || runner.status?.state === "unavailable") {
      if (report) { keep(); report({ state: "no-agent", message: "No agent connected. Your request stays in the Agent until one is." }); return; }
      setReferenceNotice({ text: "Choose where this request goes.", visible: true });
      runnerChip.current?.open();
      return;
    }
    setError(null);
    try {
      const attachments = { brand, assets: assetReferences, board, relations };
      const raw = boardRead ? createAssistantBoardRequest(project, boardRead.boardRevision, text, boardRead.read)
        : codeTarget ? createSceneCodeRequest(project, codeScenes, playhead, text, references, attachments, kept)
        : planningTarget ? createAssistantPlanningRequest(project, playhead, text, references, planningTarget, attachments)
        : scene ? createAssistantRequest(project, scene, nodeId, playhead, text, references, objectiveEditing ? "objective" : "objects", attachments) : null;
      if (!raw) return;
      const request = { text, raw, scene: boardRead || planningTarget || codeTarget === "film" ? project.title : scene?.name ?? project.title,
        scope: boardRead ? (boardRead.read.scope === "board" ? "Board" : "Board selection") : scopeLabel, playhead,
        revision: project.revision, references: [...resolvedReferences.map(item => item.label),
          ...mediaReferences.map(item => item.asset?.name ?? item.reference.label), ...(attachedBrand ? [attachedBrand.label] : []),
          ...board.map(item => item.label)] };
      setConversationHistoryOpen(false);
      updateComposer({ intention: "", requests: [...requests, request], references: [], assetReferences: undefined, boardReferences: undefined, boardRelations: undefined, brand: undefined, historyOpen: true });
      if (runner.id === "chat-app") void navigator.clipboard?.writeText(chatAppRequestText(raw)).catch(() =>
        setPreparedNotice("The request could not be copied. Download it from the conversation instead."));
      const notice = runner.preparedNotice(requests.length + 1);
      if (runner.kind === "agent") void agentBridge.shareRequest(project.id, raw, runner.connectionId).then(shared => {
        setSharedNotice(notice);
        report?.({ state: "sent", message: "Sent to " + runner.label, requestId: shared?.request_id });
      }, reason => {
        const failed = "The request could not be shared with " + runner.label + ". " + (reason instanceof Error ? reason.message : String(reason))
          + " Download it from the conversation instead.";
        setSharedNotice("");
        setPreparedNotice(failed);
        setReferenceNotice({ text: failed, visible: true });
        report?.({ state: "failed", message: "Couldn't send to " + runner.label + ". The request is in the Agent panel." });
      });
      else { setSharedNotice(""); report?.({ state: "prepared", message: "Request prepared" }); }
      setPreparedNotice(notice);
      setReferenceNotice({ text: "" });
      if (!override) instructionInput.current?.focus();
    } catch (reason) {
      keep();
      const message = reason instanceof Error ? reason.message : String(reason);
      setError({ field: "instruction", message });
      report?.({ state: "failed", message });
    }
  };
  const download = (raw: string) => {
    const url = URL.createObjectURL(new Blob([raw], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "motionwright-assistant-request.json";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const loadProposalFile = async (file: File) => {
    if (!filesVisible || !scopeAvailable) return;
    inboxReview.clear();
    const read = Symbol();
    fileRead.current = read;
    onChangeFilesDraft({ proposalFile: null });
    setReadingFile(file.name);
    setProposalFileError(null);
    setObjectiveReview(null);
    setObjectiveError(null);
    setReviewedPlan(null);
    try {
      if (file.size > (codeTarget ? MAX_SCENE_CODE_PROPOSAL_BYTES : MAX_ASSISTANT_PROPOSAL_BYTES))
        throw new Error(codeTarget ? "The proposal is larger than 8 MiB." : "The proposal exceeds 128 KiB.");
      let raw: string;
      try {
        raw = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      } catch {
        throw new Error("Choose a readable UTF-8 proposal file.");
      }
      if (fileRead.current !== read) return;
      if (codeTarget) readSceneCodeProposal(raw, project);
      else if (planningTarget) readAssistantPlanningProposal(raw, project, planningTarget);
      else if (scene && objectiveEditing) readAssistantObjectiveProposal(raw, project, scene);
      else if (scene) readAssistantProposal(raw, project, scene, nodeId);
      else return;
      focusAcceptedFile.current = document.activeElement === proposalFileButton.current;
      onChangeFilesDraft({ proposalFile: { name: file.name, raw, revision: project.revision, nodeId, target: exchangeTarget } });
    } catch (reason) {
      if (fileRead.current === read) {
        const detail = reason instanceof Error ? reason.message : "Check the file and try again.";
        setProposalFileError("Could not open " + file.name + ". " + detail);
      }
    } finally {
      if (fileRead.current === read) {
        fileRead.current = null;
        setReadingFile(null);
      }
    }
  };
  /** A proposal from the inbox enters the same review as an imported change file. */
  const reviewFromInbox = ({ kind, raw, name, proposalId, limits }: ProposalReviewTarget, launcher: HTMLButtonElement) => {
    // Board proposals are placed by the Board itself, never reviewed here.
    if (kind === "board") return;
    if (kind === "scene-code") {
      inboxReview.start(proposalId, project.id);
      setSceneReview({ raw, from: name, proposalId, limits });
      return;
    }
    const scopeFor: Record<Exclude<ProposalReviewTarget["kind"], "board" | "scene-code">, EditingScope> = {
      objects: { nodeId: null }, objective: "objective", "new-scene": "new-scene", "scene-order": "scene-order",
    };
    setProposalFileError(null);
    inboxReview.start(proposalId, project.id);
    onChangeFilesDraft({ scope: scopeFor[kind], proposalFile: { name, raw, revision: project.revision, nodeId: null, target: kind } });
    onOpenFiles(launcher);
  };
  const review = (launcher: HTMLButtonElement, source: "file" | "paste") => {
    if (!scopeAvailable || reviewing || busy) return;
    const fromFile = source === "file";
    if (fromFile && fileRead.current !== null) return;
    const raw = fromFile ? currentFile?.raw : rawProposal;
    if (!raw) return;
    if (!fromFile) inboxReview.clear();
    if (fromFile) setProposalFileError(null);
    else setError(null);
    try {
      if (codeTarget) {
        readSceneCodeProposal(raw, project);
        inboxReview.clear();
        closeFiles();
        setSceneReview({ raw, from: fromFile && currentFile ? currentFile.name : "Proposed scenes", proposalId: null, limits: sceneLimits(project, codeScenes, kept) });
        return;
      }
      if (planningTarget) {
        const proposal = readAssistantPlanningProposal(raw, project, planningTarget);
        const proposalKey = JSON.stringify(proposal);
        if (conversations && !planningProposals?.some(item => JSON.stringify(item.proposal) === proposalKey)) {
          updateComposer({ planningProposals: [...(planningProposals ?? []), { id: crypto.randomUUID(), proposal }],
            historyOpen: true });
        }
        planningReviewLauncher.current = launcher;
        setReviewedPlan(proposal);
        return;
      }
      if (!scene) return;
      if (objectiveEditing) {
        const proposal = readAssistantObjectiveProposal(raw, project, scene);
        planningReviewLauncher.current = launcher;
        setObjectiveError(null);
        setObjectiveReview({ proposal, saved: scene.objective });
        return;
      }
      const draft = readAssistantProposal(raw, project, scene, nodeId);
      returnToFileAction.current = launcher;
      onReview({ nodeId, launcher, draft, fromFiles: true });
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      if (fromFile) setProposalFileError(message);
      else setError({ field: "proposal", message });
    }
  };

  const hasEditingContext = Boolean(scene || onUsePlanning || onSceneEdit);
  const reviewingPlanning = Boolean(planningReview || (objectiveEditing && objectiveReview));
  const returnToConversation = () => {
    setShowConversationPlan(false);
    requestAnimationFrame(() => conversationPlanLauncher.current?.focus());
  };
  const returnToPlanningInput = () => {
    const launcher = planningReviewLauncher.current;
    planningReviewLauncher.current = null;
    setReviewedPlan(null);
    setObjectiveReview(null);
    requestAnimationFrame(() => {
      if (launcher?.isConnected && !launcher.disabled) launcher.focus();
      else filesHeading.current?.focus();
    });
  };

  const scopeValue = codeTarget ?? planningTarget ?? (objectiveEditing ? "objective" : typeof scope === "object"
    ? scope.nodeId === null ? "scene" : "object:" + scope.nodeId : "selection");
  const codeOptions = onSceneEdit ? [
    ...(scene ? [{ value: "code", label: "This scene" }] : []),
    ...(attachedScenes.length ? [{ value: "attached", label: attachedScenes.length === 1 ? "Attached scene" : attachedScenes.length + " attached scenes" }] : []),
    { value: "film", label: "Whole film" },
  ] : [];
  const scopeOptions: { value: string; label: string; detail?: string; disabled?: boolean }[] = scene ? [
    ...codeOptions,
    ...(onUseObjective ? [{ value: "objective", label: "Scene objective" }] : []),
    ...(onUsePlanning ? [{ value: "new-scene", label: "New blank scene" }] : []),
    ...(onUsePlanning && project.scenes.length > 1 ? [{ value: "scene-order", label: "Scene order" }] : []),
    ...(scene.nodes.length > 0 ? [{ value: "selection",
      label: scopeValue === "selection" && nodeId ? "Selection: " + scopeLabel : "Follow editor selection" }] : []),
    ...(scene.nodes.length > 0 || (typeof scope === "object" && scope.nodeId === null)
      ? [{ value: "scene", label: onSceneEdit ? "Canvas objects" : "Whole scene", disabled: !scene.nodes.length }] : []),
    ...(typeof scope === "object" && scope.nodeId && !scopeAvailable
      ? [{ value: "object:" + scope.nodeId, label: "Object unavailable" }] : []),
    ...scene.nodes.map(node => ({ value: "object:" + node.id, label: node.name, detail: node.kind })),
  ] : [];
  const scopePicker = scene && <label className="production-field"><span>Editing scope</span>
          <select value={scopeValue} onChange={event => changeScope(event.target.value)}>
            {scopeOptions.map(option => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
          </select>
        </label>;

  return <><aside ref={panelRef} tabIndex={-1} className="inspector assistant-dock" aria-label="Agent"
    data-conversation-save={conversations?.writeStatus ?? undefined}
    onKeyDown={event => {
      if (event.key !== "Escape" || !conversationHistoryOpen || event.defaultPrevented || event.nativeEvent.isComposing) return;
      event.preventDefault();
      setConversationHistoryOpen(false);
      historyButton.current?.focus();
    }}>
    <header className="inspector-heading">
      {placementControl ?? <h2 className="assistant-heading-title" aria-label="Agent">
        <AssistantAI size={16} aria-hidden="true" /><span className="assistant-title-copy">
          <span>Agent</span>
        </span>
      </h2>}
      <div className="assistant-header-actions">
        {conversations && <IconButton icon={Pencil} className="icon-button" label="New conversation" disabled={conversations.loading} onClick={() => {
            setConversationHistoryOpen(false);
            conversationFocus.current = true;
            conversations.start();
          }} />}
        {conversations ? <IconButton icon={PanelLeft} ref={historyButton} className="icon-button assistant-history-toggle"
          label="Conversation history" aria-expanded={conversationHistoryOpen} aria-controls={conversationHistoryId}
          data-studio-tooltip={conversationHistoryOpen ? "Hide conversations" : "Show conversations"}
          disabled={conversations.loading}
          onClick={() => setConversationHistoryOpen(value => !value)} />
          : requests.length > 0 && <IconButton icon={Clock3} ref={historyButton} className="icon-button assistant-history-toggle"
            label="Request history" aria-expanded={historyOpen && !conversationPlanVisible} aria-controls={requestHistoryId}
            data-studio-tooltip={historyOpen && !conversationPlanVisible ? "Hide request history" : "Show request history"}
            onClick={() => {
              setShowConversationPlan(false);
              updateComposer({ historyOpen: conversationPlanVisible || !historyOpen });
            }} />}
        {hasEditingContext && <ProposalTray project={project} scene={scene ?? null}
          canReviewObjective={Boolean(onUseObjective)} canReviewPlanning={Boolean(onUsePlanning)} boardOpen={boardOpen}
          onReview={reviewFromInbox} onImport={onOpenFiles} />}
        {hasEditingContext && <AgentActionsMenu actions={[
          ...((scene && (scene.nodes.length > 0 || onUseObjective)) || onUsePlanning ? [{
            label: "Import or export changes", icon: FileDiff,
            description: "Save this scene's changes as a file, or bring in a file someone sent you.",
            onSelect: (launcher: HTMLButtonElement) => onOpenFiles(launcher) }] : []),
          ...(scene && exchangeTarget === "objects" ? [{
            label: "Compare with saved version", icon: Layers, disabled: busy || reviewing,
            description: "See what changed in the selected object, side by side with the saved version.",
            onSelect: (launcher: HTMLButtonElement) => onReview({ nodeId, launcher }) }] : []),
          ...(scene ? [{
            label: "Scene comments", icon: MessageSquare, disabled: busy || (nodeId !== null && !scopeAvailable),
            description: "Read and answer review comments left on this scene.",
            onSelect: () => onOpenReview(nodeId) }] : []),
        ]} />}
        <IconButton icon={X} className="icon-button assistant-close" onClick={onClose} label="Close agent" />
      </div>
    </header>
    <div className="assistant-conversation-layout" data-history-open={conversationHistoryOpen || undefined}>
    {conversations && <nav id={conversationHistoryId} className="assistant-conversation-browser"
      aria-label="Conversations" hidden={!conversationHistoryOpen}>
      <div className="assistant-conversation-index">
        <h3 ref={conversationHistoryHeading} tabIndex={-1}>Conversations</h3>
        <Button size="compact" className="button compact assistant-conversation-project"
          aria-controls={currentProjectConversationsId} aria-expanded={currentProjectConversationsOpen}
          onClick={() => setCurrentProjectConversationsOpen(value => !value)}>
          <bdi>{project.title}</bdi><ChevronDown size={14} aria-hidden="true" />
        </Button>
        <ul id={currentProjectConversationsId} aria-label="Current project conversations" hidden={!currentProjectConversationsOpen}>
          {conversations.index.map(item => <li className="assistant-conversation-row" key={item.id}>
            <Button size="compact" className="button compact assistant-conversation-open" aria-current={item.id === composerId ? "true" : undefined}
              onClick={() => selectConversation(item.id)}><bdi>{item.title}</bdi></Button>
            {item.saved && <AgentConversationPin title={item.title} pinned={item.pinned}
              onPin={pinned => conversations.setPinned(item.id, pinned)} />}
          </li>)}
        </ul>
      </div>
      {open && conversationHistoryOpen && onOpenRecentProject &&
        <AgentRecentProjects currentProject={project} busy={busy} onOpenProject={onOpenRecentProject}
          onOpenConversation={onOpenConversation ? openSavedConversation : undefined} />}
    </nav>}
    <div className="assistant-fields">
      <div className="sr-only" role="status">{preparedNotice}</div>
      {resumeMissing && <p className="assistant-conversation-notice" role="status">The selected conversation is no longer available.</p>}
      {conversations?.loadFailed && <p className="assistant-conversation-notice" role="status">Saved conversations could not be opened.</p>}
      {(conversations?.writeStatus === "unavailable" || conversations?.writeStatus === "conflict") &&
        <div className="assistant-conversation-notice" role="status">
          {conversations.writeStatus === "conflict" ? <>
            <span>This conversation changed in another window.</span>
            <Button size="compact" className="button compact" onClick={() => {
              conversationFocus.current = true;
              conversations.start(true);
            }}>Keep as new conversation</Button>
          </> : <>
            <span>This conversation could not be saved.</span>
            <Button size="compact" className="button compact" onClick={conversations.retry}>Retry save</Button>
          </>}
        </div>}
      <div id={requestHistoryId} className="assistant-history" hidden={!showRequests || conversationPlanVisible}>
        <ol ref={preparedRequests} className="assistant-requests" aria-label="Prepared requests" hidden={requests.length === 0}>
        {requests.map((request, index) => <li key={index}>
          <div className="assistant-request-summary">
            <div className="assistant-request-scope">
              <strong dir="auto">{request.scene}</strong>
              <div className="assistant-request-details">
                <span dir="auto">{request.scope}</span>
                <span>{request.playhead.toFixed(3)} s</span>
                <span>r{request.revision}</span>
              </div>
              <span className="assistant-request-state">Ready to review</span>
            </div>
            <IconButton icon={Download} iconSize={15} className="icon-button assistant-request-download" data-studio-tooltip="Download request"
              label={"Download request " + (index + 1) + " for " + request.scene} onClick={() => download(request.raw)} />
          </div>
          <AgentRequestText text={request.text} />
          {request.references.length > 0 && <ul className="assistant-request-references" aria-label="Attached project references">
            {request.references.map((label, index) => <li key={index}><bdi>{label}</bdi></li>)}
          </ul>}
        </li>)}
        </ol>
        {requests.length > 0 && hasEditingContext && !intention.trim() &&
          <AgentSuggestions label="Follow-ups" prompts={agentFollowUps(scopeLabel)}
            disabled={Boolean(conversations?.loading)} onPick={fillComposer} />}
        {onUsePlanning && planningProposals && planningProposals.length > 0 && <ul className="assistant-retained-plans" aria-label="Saved planning proposals">
          {planningProposals.map(({ id, proposal }) => <li key={id}>
            <Button size="compact" className="button compact" aria-describedby={id + "-revision"} onClick={event => {
              conversationPlanLauncher.current = event.currentTarget;
              setConversationPlanId(id);
              setShowConversationPlan(true);
            }}>{proposal.kind === "scene-order" ? "Review saved scene order" : "Review " + proposal.name}</Button>
            <span id={id + "-revision"}>r{proposal.source.revision}</span>
          </li>)}
        </ul>}
      </div>
      {conversationPlan && onUsePlanning && <div className="assistant-conversation-plan" hidden={!conversationPlanVisible}
        onKeyDown={event => {
          if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing) return;
          event.preventDefault();
          returnToConversation();
        }}>
        <AssistantPlanningReview key={conversationPlan.id} project={project} proposal={conversationPlan.proposal}
          busy={busy} headingRef={conversationPlanHeading} inConversation
          onUse={proposal => {
            onUsePlanning(proposal);
            setConversationPlanId(null);
            setShowConversationPlan(false);
          }}
          onBack={returnToConversation} />
      </div>}
      {!conversationPlanVisible && mediaReferences.length > 0 && <ul className="assistant-project-references" aria-label="Media references">
        {mediaReferences.map(({ reference, asset }) => <li key={reference.id + ":" + reference.sha256}>
          <Chip size="control" icon={Link2} removeLabel={"Remove media reference " + (asset?.name ?? reference.label)} onRemove={() => {
            updateComposer({ assetReferences: assetReferences.filter(item => item !== reference) });
            setReferenceNotice({ text: "Removed " + (asset?.name ?? reference.label) + "." });
            const target = instructionInput.current ?? historyButton.current;
            target?.focus();
          }}><bdi>{asset?.name ?? reference.label}</bdi>{!asset && <small>Unavailable</small>}</Chip>
        </li>)}
      </ul>}
      {!hasEditingContext && <p className="inspector-empty">Select a scene to define the editing context.</p>}
      {hasEditingContext && !conversationPlanVisible && requests.length === 0 && !intention.trim() && mediaReferences.length === 0
        && <AgentWelcome sceneName={scopeSource ?? project.title} scopeLabel={scopeLabel} revision={project.revision}
          disabled={Boolean(conversations?.loading)} onPick={fillComposer} />}
      {hasEditingContext && !conversationPlanVisible && <>
        <form className="assistant-composer-frame" data-reference-drop={referenceDrop || undefined}
          onDragOver={event => {
            if (!event.dataTransfer.types.includes(assistantReferenceTransferType)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            setReferenceDrop(true);
          }} onDragLeave={event => {
            if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setReferenceDrop(false);
          }} onDrop={event => {
            if (!event.dataTransfer.types.includes(assistantReferenceTransferType)) return;
            event.preventDefault();
            setReferenceDrop(false);
            addReference(readAssistantReferenceDrag(event.dataTransfer, project));
          }} onSubmit={event => { event.preventDefault(); prepare(); }}>
          {referenceDrop && <span className="assistant-reference-drop-label" aria-hidden="true">Drop as reference</span>}
          <div className="assistant-chip-row">
          {scene && !scopeAvailable && <p className="production-help assistant-request-help" role="status">
            {editableSceneScope ? "Choose an available editing scope to prepare a request." : "Add an object in Canvas to prepare a request."}
          </p>}
          {resolvedReferences.length > 0 && <ul ref={referenceList} className="assistant-project-references" aria-label="Project references">
            {resolvedReferences.map(({ reference, label, available }, index) => <li key={reference.frameAnnotation?.id ?? reference.sceneId + ":" + reference.nodeId}>
              <Chip size="control" icon={reference.nodeId ? Layers : Film} removeLabel={"Remove reference " + label}
                onRemove={() => removeReference(index)}><bdi>{label}</bdi>{!available && <small>Unavailable</small>}</Chip>
            </li>)}
          </ul>}
          {boardReferences.length > 0 && <ul className="assistant-project-references" aria-label="Board items">
            {(allBoardChips || boardReferences.length <= 6 ? boardReferences : boardReferences.slice(0, 5)).map(item => <li key={item.id}>
              <Chip size="control" icon={BoardItemGlyph} removeLabel={"Remove board item " + item.label} onRemove={() => {
                const rest = boardReferences.filter(other => other !== item);
                const kept = relationsFor(boardRelations, rest);
                updateComposer({ boardReferences: rest.length ? rest : undefined, boardRelations: kept.length ? kept : undefined });
                setReferenceNotice({ text: "Removed " + item.label + "." });
                instructionInput.current?.focus();
              }}><bdi>{item.label}</bdi></Chip>
            </li>)}
            {!allBoardChips && boardReferences.length > 6 && <li>
              <Button variant="ghost" size="compact" onClick={() => setAllBoardChips(true)}>+{boardReferences.length - 5} more</Button>
            </li>}
          </ul>}
          {attachedRelations > 0 && <p className="assistant-board-relations">
            {"Includes " + attachedRelations + (attachedRelations === 1 ? " relation" : " relations") + " between these scenes."}
          </p>}
          {attachedBrand && <Chip size="control" icon={Palette} className="assistant-brand-context"><bdi>{attachedBrand.label}</bdi></Chip>}
          {brand && !attachedBrand && <div className="assistant-brand-context">
            <p role="status">The saved brand profile changed.</p>
            <IconButton icon={X} iconSize={14} className="icon-button" label="Remove unavailable brand profile"
              onClick={() => updateComposer({ brand: undefined })} />
          </div>}
          </div>
          <div className="production-field">
            <label className="sr-only" htmlFor={instructionId}>Editing instruction</label>
            <textarea className="assistant-instruction" id={instructionId} ref={instructionInput} rows={2} enterKeyHint="done" value={intention}
              disabled={conversations?.loading}
              onFocus={event => revealCompactInstruction(event.currentTarget, instructionActions.current)} onChange={event => {
              const field = event.currentTarget;
              const next = field.value;
              updateComposer({ intention: next, requests, references });
              if (error?.field === "instruction") setError(null);
              const input = event.nativeEvent;
              const picker = attachmentPicker.current;
              const trigger = addReferenceButton.current;
              if (!(input instanceof InputEvent) || input.isComposing || input.inputType !== "insertText"
                || input.data !== "@" || !picker || !trigger || trigger.disabled) return;
              const index = field.selectionStart - 1;
              if (field.selectionStart !== field.selectionEnd || next[index] !== "@"
                || (index > 0 && !/\s/u.test(next[index - 1]))) return;
              attachmentShortcut.current = { text: next, index, owner: composerId };
              picker.showPopover();
            }} onKeyDown={event => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              prepare();
            }} aria-invalid={error?.field === "instruction" || undefined}
            aria-describedby={error?.field === "instruction" ? instructionHelpId + " " + errorId : instructionHelpId}
            placeholder={codeTarget === "film" ? "Describe the film you want" : "Ask for a change to this scene"} />
          </div>
          <p id={instructionHelpId} className="sr-only">{assistantPrepareCopy.guidance}</p>
          {codeTarget && <div className="assistant-keep" role="group" aria-label="Leave as it is">
            {([...(hasVoice ? [["voice", "Keep the voice in place"]] : []), ["length", "Keep the length"]] as [KeepAsIs, string][]).map(([value, label]) =>
              <label key={value}><Checkbox checked={kept.includes(value)}
                onChange={event => setKeep(event.target.checked ? [...keep, value] : keep.filter(item => item !== value))} />{label}</label>)}
          </div>}
          {error?.field === "instruction" && <p id={errorId} className="production-error" role="alert">{error.message}</p>}
          <div className="assistant-composer-actions" ref={instructionActions}>
            {scene
              ? <AgentAttachmentPicker key={composerId ?? "composer"} trigger={addReferenceButton} popup={attachmentPicker}
                media={conversations ? attachableMedia : []} attached={assetReferences}
                scenes={project.scenes.map(item => ({
                  id: item.id, label: item.name,
                  attached: references.some(reference => !reference.frameAnnotation && reference.sceneId === item.id && reference.nodeId === null),
                  attach: () => { acceptAttachment(next => addReference({ sceneId: item.id, nodeId: null }, next)); },
                }))}
                objects={scene.nodes.map(node => ({
                  id: node.id, label: node.name, detail: node.kind,
                  attached: references.some(reference => !reference.frameAnnotation && reference.sceneId === scene.id && reference.nodeId === node.id),
                  attach: () => { acceptAttachment(next => addReference({ sceneId: scene.id, nodeId: node.id }, next)); },
                }))}
                disabled={conversations ? conversations.loading || !composerId || composerOwner !== composerId : false}
                selection={scene ? { label: selectedObject?.name ?? scene.name, attach: () =>
                  acceptAttachment(next => addReference({ sceneId: scene.id, nodeId: selectedObject?.id ?? null }, next)),
                } : undefined}
                onDismiss={() => {
                  if (attachmentShortcut.current?.owner === composerId) restoreAttachmentFocus();
                  else addReferenceButton.current?.focus({ preventScroll: true });
                }}
                onClose={() => { attachmentShortcut.current = null; }}
                onAttach={asset => acceptAttachment(next =>
                  addMediaReference({ id: asset.id, sha256: asset.content_sha256, label: asset.name }, next))} />
              : null}
            {editableSceneScope && <select className="assistant-scope-select" aria-label="Editing scope"
              data-studio-tooltip="What this request is allowed to edit." disabled={!scene}
              value={scopeValue} onChange={event => changeScope(event.target.value)}>
              {scopeOptions.map(option => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
            </select>}
            {!editableSceneScope && (planningTarget || codeTarget) && <strong className="assistant-static-scope">{scopeLabel}</strong>}
            <span id={referenceHelpId} className="sr-only">Attach the selection as context, or drag a scene or layer into the composer.</span>
            {savedBrand && <Button size="compact" className="button compact assistant-brand-toggle"
              aria-label="Include brand profile" aria-pressed={Boolean(attachedBrand)}
              data-studio-tooltip="Include saved brand rules"
              onClick={() => updateComposer({ brand: attachedBrand ? undefined : { id: savedBrand.id, version: savedBrand.version } })}>
              <Palette size={15} aria-hidden="true" /><span>Brand</span>
            </Button>}
            <span className="assistant-composer-spacer" aria-hidden="true" />
            <RunnerChip ref={runnerChip} runner={runner} onManage={onManageRunners} onConnect={connectionId => setConnecting({ connectionId })} />
            <Button variant="primary" type="submit" className="button button-primary assistant-prepare-request"
              aria-label={runner.sendLabel} data-studio-tooltip={runner.sendLabel} disabled={conversations?.loading || !scopeAvailable || !intention.trim() || unavailableMedia || Boolean(brand && !attachedBrand)}>
              <ArrowUp size={17} aria-hidden="true" /><span>{assistantPrepareCopy.short}</span>
            </Button>
          </div>
        </form>
      </>}
      <p className={referenceNotice.visible ? "assistant-request-help production-help" : "sr-only"} role="status">{referenceNotice.text}</p>
      {sharedNotice && runner.kind === "agent" && <div className="assistant-shared-note">
        <p>{sharedNotice}</p>
        <CopyButton value={headlessPrompt} label="Copy prompt" />
      </div>}
      {connecting && <ConnectAgentDialog connectionId={connecting.connectionId} onClose={() => setConnecting(null)} />}
    </div>
    </div>
  </aside>
    {createPortal(<dialog className="assistant-change-files" ref={filesDialog} aria-labelledby={filesTitleId}
      onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}
      onCancel={event => { event.preventDefault(); closeFiles(); }}>
      <header>
        <div className="assistant-change-files-title">
          <h2 ref={filesHeading} id={filesTitleId} tabIndex={-1}>Change files</h2>
          <Hint subject="change files">Changes arrive as a file from your agent or a teammate. Open one here, review it, then apply it.</Hint>
        </div>
        <Button size="compact" className="button compact" onClick={closeFiles}>Done</Button>
      </header>
      <div className="assistant-change-file-body">
        <p className="assistant-change-files-purpose">Open a file of changes, review it, then apply it.</p>
        {scene || planningTarget || codeTarget ? <div className="assistant-change-scope">
          <strong>{scopeSource}</strong>
          <div>
            <span>{scopeLabel}</span>
            {!planningTarget && <span>{sceneTime.toFixed(3)} s</span>}
            <span>r{project.revision}</span>
          </div>
        </div>
          : <p className="production-help">Select a scene to review its changes.</p>}
        {planningReview && onUsePlanning && <AssistantPlanningReview
          project={project} proposal={planningReview} busy={busy} headingRef={planningHeading}
          onUse={proposal => {
            onUsePlanning(proposal);
            inboxReview.settle(project.id, undefined, "Taken into the editor as a draft.");
            setReviewedPlan(null);
          }}
          onBack={returnToPlanningInput} />}
        {scene && objectiveReview && objectiveEditing && onUseObjective && (
          <section className="assistant-exchange-step assistant-planning-review" aria-label="Scene objective comparison">
            <h3 ref={objectiveHeading} tabIndex={-1}>Review scene objective</h3>
            <dl className="editor-compare-values">
              <div><dt>{objectiveCurrent ? "Saved objective" : "Previously reviewed at r" + objectiveReview.proposal.source.revision}</dt>
                <dd>{objectiveReview.saved || "No saved objective"}</dd></div>
              <div><dt>Proposed objective</dt><dd>{objectiveReview.proposal.objective}</dd></div>
              <div><dt>Reason</dt><dd>{objectiveReview.proposal.rationale}</dd></div>
            </dl>
            {objectiveError && <p className="production-error" role="alert">{objectiveError}</p>}
            {!objectiveCurrent && <p className="production-help">The project changed. Review the current objective before using this draft.</p>}
            <div className="assistant-planning-actions">
              {objectiveCurrent ? <Button variant="primary" className="button button-primary" disabled={busy}
                onClick={() => {
                  try {
                    onUseObjective(objectiveReview.proposal);
                    inboxReview.settle(project.id, undefined, "Taken into the editor as a draft.");
                    setObjectiveReview(null);
                  } catch (reason) { setObjectiveError(reason instanceof Error ? reason.message : String(reason)); }
                }}>Use as objective draft</Button> : <Button variant="primary" className="button button-primary" disabled={busy}
                onClick={() => {
                  try {
                    const proposal = reviewAssistantObjectiveAgain(project, scene, objectiveReview.proposal);
                    setObjectiveError(null);
                    setObjectiveReview({ proposal, saved: scene.objective });
                  } catch (reason) { setObjectiveError(reason instanceof Error ? reason.message : String(reason)); }
                }}>Review current objective</Button>}
              <Button size="compact" className="button compact" onClick={returnToPlanningInput}>Back to change files</Button>
            </div>
          </section>
        )}
        <section className="assistant-exchange-step assistant-proposal" aria-label="Review changes" hidden={reviewingPlanning}>
          <div className="assistant-file-exchange" role="group" aria-label="Change file">
            <input ref={proposalFileInput} type="file" accept=".json,application/json" hidden
              onChange={event => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void loadProposalFile(file);
              }} />
            <Button ref={proposalFileButton} className="button"
              disabled={!scopeAvailable || reviewing} aria-busy={readingFile !== null}
              aria-describedby={proposalFileError ? fileErrorId : undefined}
              onClick={() => proposalFileInput.current?.click()}>
              <FileUp size={14} aria-hidden="true" /> Open change file
            </Button>
            <p className={readingFile === null ? "sr-only" : "production-help"} role="status">
              {readingFile === null ? "" : "Opening " + readingFile + "…"}
            </p>
            {proposalFileError && <p id={fileErrorId} className="production-error" role="alert">{proposalFileError}</p>}
            {proposalFile && <div className="assistant-file-candidate">
              <p id={fileStatusId} aria-live="polite">
                <strong>{proposalFile.name}</strong>
                {!currentFile && <span>{proposalFile.revision === project.revision
                  ? "Select its editing scope to review this file."
                  : "Open a file for the current saved revision."}</span>}
              </p>
              <Button variant="primary" ref={fileReviewButton} className="button button-primary"
                aria-describedby={fileStatusId} disabled={busy || reviewing || !scopeAvailable || !currentFile}
                onClick={event => review(event.currentTarget, "file")}>Review file changes</Button>
            </div>}
          </div>
          <details className="assistant-paste-exchange">
            <summary>Paste change text</summary>
            <div className="assistant-paste-fields" role="group" aria-label="Pasted proposal">
              <div className="production-field">
                <label htmlFor={pastedContentsId}>Change file contents</label>
                <textarea id={pastedContentsId} ref={proposalInput} rows={3} maxLength={codeTarget ? undefined : 128 * 1024 + 1} spellCheck={false} value={rawProposal}
                  onChange={event => {
                    onChangeFilesDraft({ rawProposal: event.target.value });
                    setObjectiveReview(null);
                    setObjectiveError(null);
                    setReviewedPlan(null);
                    if (error?.field === "proposal") setError(null);
                  }} aria-invalid={error?.field === "proposal" || undefined}
                  aria-describedby={error?.field === "proposal" ? errorId : undefined}
                  placeholder="Paste the JSON from your change file." />
              </div>
              {error?.field === "proposal" && <p id={errorId} className="production-error" role="alert">{error.message}</p>}
              <Button variant={currentFile ? "secondary" : "primary"} className={currentFile ? "button" : "button button-primary"}
                disabled={busy || reviewing || !scopeAvailable || !rawProposal.trim()}
                onClick={event => review(event.currentTarget, "paste")}>Review pasted changes</Button>
            </div>
          </details>
          {!reviewingPlanning && scene && (scene.nodes.length > 0 || onUsePlanning) ? <details className="assistant-paste-exchange">
            <summary>Change editing scope</summary>{scopePicker}
          </details> : null}
        </section>
      </div>
    </dialog>, document.body)}
    {sceneReview && onSceneEdit && createPortal(<SceneCodeReview project={project} deliverableId={deliverableId} raw={sceneReview.raw}
      limits={sceneReview.limits} from={sceneReview.from}
      onApply={async edit => { await onSceneEdit(edit); inboxReview.settle(project.id); }}
      onDecline={sceneReview.proposalId ? () => {
        void agentBridge.recordReview(sceneReview.proposalId!, "declined").catch(() => { /* the tray still offers it */ });
        inboxReview.clear();
        setSceneReview(null);
      } : undefined}
      onClose={() => { inboxReview.clear(); setSceneReview(null); }} />, document.body)}
  </>;
}

type AssistantDockSide = "left" | "right";
type FloatingAssistantPosition = { placement: "floating"; dock: AssistantDockSide; x: number; y: number };
export type AssistantPosition = { placement: AssistantDockSide } | FloatingAssistantPosition;

const placementKey = "motionwright.assistant.position";
const defaultPosition: AssistantPosition = { placement: "left" };
const positions = [
  { value: "left", label: "Dock left", icon: PanelLeft },
  { value: "right", label: "Dock right", icon: PanelRight },
  { value: "floating", label: "Float Agent", icon: Maximize },
] as const;
const floatMargin = 12;
const positionStep = 16;

export function changeAssistantPlacement(current: AssistantPosition, placement: AssistantPosition["placement"]): AssistantPosition {
  if (placement !== "floating") return { placement };
  return current.placement === "floating" ? current : { placement, dock: current.placement, x: 0.94, y: 0.04 };
}

export function assistantFloatStyle(position: AssistantPosition): CSSProperties {
  return position.placement === "floating"
    ? { "--assistant-float-x": position.x, "--assistant-float-y": position.y } as CSSProperties
    : {};
}

export function readAssistantPosition(): AssistantPosition {
  try {
    const value = JSON.parse(window.localStorage.getItem(placementKey) ?? "null");
    if (value?.placement === "left" || value?.placement === "right") return { placement: value.placement };
    if (value?.placement === "floating" && (value.dock === "left" || value.dock === "right") &&
        Number.isFinite(value.x) && value.x >= 0 && value.x <= 1 &&
        Number.isFinite(value.y) && value.y >= 0 && value.y <= 1) {
      return { placement: "floating", dock: value.dock, x: value.x, y: value.y };
    }
  } catch { /* Keep the default if browser storage is unavailable. */ }
  return defaultPosition;
}

export function rememberAssistantPosition(position: AssistantPosition) {
  try { window.localStorage.setItem(placementKey, JSON.stringify(position)); }
  catch { /* Position still applies for this session. */ }
}

export const assistantWidthMin = 256;
const assistantWidthMax = 560;
export const assistantWidthKey = "motionwright.assistant.width";

export function readAssistantWidth() {
  try {
    const stored = Number(window.localStorage.getItem(assistantWidthKey));
    if (Number.isInteger(stored) && stored >= assistantWidthMin && stored <= assistantWidthMax) return stored;
  } catch { /* The panel remains adjustable in this session. */ }
}

export function useAssistantBounds(shellRef: RefObject<HTMLElement | null>, enabled: boolean) {
  const [width, setWidth] = useState({ defaultWidth: 315, widthLimit: assistantWidthMax });
  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!shell || !enabled) return;
    const sync = () => {
      const editor = shell.querySelector<HTMLElement>(":scope > .editor-grid");
      const timeline = shell.querySelector<HTMLElement>(":scope > .timeline-panel:not([hidden])");
      if (!editor) return;
      const editorRect = editor.getBoundingClientRect();
      const bottom = timeline?.getBoundingClientRect().bottom ?? editorRect.bottom;
      const top = editorRect.top - shell.getBoundingClientRect().top + shell.scrollTop;
      shell.style.setProperty("--assistant-top", top + "px");
      shell.style.setProperty("--assistant-room", Math.max(0, bottom - editorRect.top) + "px");
      const wide = window.innerWidth >= 1180;
      const rails = [...editor.querySelectorAll<HTMLElement>(":scope > :is(.project-rail, .workspace-bar)")];
      const pixels = (value: string) => Number.parseFloat(value) || 0;
      const occupied = rails.reduce((total, rail) => {
        const style = getComputedStyle(rail);
        return total + rail.offsetWidth + pixels(style.marginInlineStart) + pixels(style.marginInlineEnd);
      }, 0);
      const layout = getComputedStyle(editor);
      const padding = pixels(layout.paddingInlineStart) + pixels(layout.paddingInlineEnd);
      const center = editor.querySelector(":scope > .center-stack");
      const centerLayout = center ? getComputedStyle(center) : null;
      const gutter = centerLayout ? pixels(centerLayout.marginInlineStart) + pixels(centerLayout.marginInlineEnd) : 0;
      const gaps = pixels(layout.columnGap) * 3;
      const reserve = wide ? 300 : 240;
      const available = Math.floor(shell.clientWidth - occupied - padding - gutter - gaps - reserve);
      const widthLimit = Math.max(assistantWidthMin, Math.min(assistantWidthMax, available));
      const preferred = wide ? Math.min(460, Math.max(315, window.innerWidth * .32))
        : Math.min(360, Math.max(300, window.innerWidth * .24));
      const defaultWidth = Math.min(Math.round(preferred), widthLimit);
      shell.style.setProperty("--assistant-width-limit", widthLimit + "px");
      setWidth(current => current.defaultWidth === defaultWidth && current.widthLimit === widthLimit
        ? current : { defaultWidth, widthLimit });
    };
    const resize = new ResizeObserver(sync);
    const observe = () => {
      resize.disconnect();
      resize.observe(shell);
      for (const child of shell.children) {
        if (!child.classList.contains("assistant-placement-preview")) resize.observe(child);
      }
      for (const rail of shell.querySelectorAll(":scope > .editor-grid > :is(.project-rail, .workspace-bar)")) resize.observe(rail);
      sync();
    };
    const changes = new MutationObserver(records => {
      if (records.some(record => [...record.addedNodes, ...record.removedNodes]
        .some(node => !(node instanceof Element && node.classList.contains("assistant-placement-preview"))))) observe();
    });
    changes.observe(shell, { childList: true });
    observe();
    return () => {
      resize.disconnect();
      changes.disconnect();
      shell.style.removeProperty("--assistant-top");
      shell.style.removeProperty("--assistant-room");
      shell.style.removeProperty("--assistant-width-limit");
    };
  }, [enabled, shellRef]);
  return width;
}

export function AssistantPlacementControl({ current, canFloat, projectTitle, shell, panelRef, onChange }: {
  current: AssistantPosition;
  canFloat: boolean;
  projectTitle?: string;
  shell: HTMLElement | null;
  panelRef: RefObject<HTMLElement | null>;
  onChange: (position: AssistantPosition) => void;
}) {
  const control = useRef<HTMLDivElement>(null);
  const grip = useRef<HTMLButtonElement>(null);
  const menu = useId();
  const floatingHelp = useId();
  const drag = useRef<{ id: number; x: number; y: number; rect: DOMRect } | null>(null);
  const suppressClick = useRef(false);
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<AssistantPosition | null>(null);
  useLayoutEffect(() => {
    const title = control.current;
    return () => {
      if (!title?.contains(document.activeElement)) return;
      queueMicrotask(() => {
        const panel = panelRef.current;
        if (document.activeElement === document.body && panel?.getClientRects().length) {
          panel.focus({ preventScroll: true });
        }
      });
    };
  }, [panelRef]);
  const end = () => {
    drag.current = null;
    setPreview(null);
  };
  const closeMenu = () => {
    setOpen(false);
    grip.current?.focus({ preventScroll: true });
  };
  const panelRect = () => grip.current?.closest<HTMLElement>(".workspace-inspector")?.getBoundingClientRect();
  const moveFloating = (frame: DOMRect, x: number, y: number): FloatingAssistantPosition | null => {
    if (current.placement !== "floating" || !shell) return null;
    const editor = shell.querySelector<HTMLElement>(":scope > .editor-grid");
    const room = Number.parseFloat(shell.style.getPropertyValue("--assistant-room"));
    if (!editor || !Number.isFinite(room)) return null;
    const bounds = shell.getBoundingClientRect();
    const fraction = (position: number, travel: number) => travel > 0 ? Math.min(1, Math.max(0, position / travel)) : 0;
    const left = bounds.left + floatMargin;
    const top = editor.getBoundingClientRect().top + floatMargin;
    return {
      ...current,
      x: fraction(frame.left + x - left, shell.clientWidth - frame.width - floatMargin * 2),
      y: fraction(frame.top + y - top, room - frame.height - floatMargin * 2),
    };
  };
  const destination = (clientX: number, clientY: number): AssistantPosition | null => {
    if (current.placement === "floating") {
      const origin = drag.current;
      return origin ? moveFloating(origin.rect, clientX - origin.x, clientY - origin.y) : null;
    }
    const editor = shell?.querySelector<HTMLElement>(":scope > .editor-grid");
    const panel = panelRect();
    if (!shell || !editor || !panel) return null;
    const bounds = shell.getBoundingClientRect();
    const top = editor.getBoundingClientRect().top;
    const height = Number.parseFloat(shell.style.getPropertyValue("--assistant-room"));
    if (!height || clientX < bounds.left || clientX > bounds.right || clientY < top || clientY > top + height) return null;
    const railRight = shell.querySelector(".workspace-bar")?.getBoundingClientRect().right ?? bounds.left;
    const leftEdge = railRight + (current.placement === "left" ? panel.width : 0);
    const rightEdge = bounds.right - (current.placement === "right" ? panel.width : 0);
    const edge = Math.min(96, bounds.width * 0.12);
    if (clientX <= leftEdge + edge) return { ...current, placement: "left" };
    if (clientX >= rightEdge - edge) return { ...current, placement: "right" };
    return null;
  };
  const floating = current.placement === "floating";
  return <div ref={control} className="assistant-placement-control"
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => {
      if (event.key !== "Escape" || (!drag.current && !open)) return;
      event.preventDefault();
      event.stopPropagation();
      if (drag.current) {
        const { id } = drag.current;
        suppressClick.current = true;
        end();
        if (grip.current?.hasPointerCapture(id)) grip.current.releasePointerCapture(id);
      }
      if (open) closeMenu();
    }}>
    <h2><button ref={grip} type="button" className="assistant-placement-title"
      aria-label="Agent position" aria-expanded={open} aria-controls={open ? menu : undefined}
      aria-describedby={floating ? floatingHelp : undefined}
      onKeyDown={event => {
        if (!floating || open || drag.current || event.nativeEvent.isComposing) return;
        const step = {
          ArrowLeft: [-positionStep, 0], ArrowRight: [positionStep, 0],
          ArrowUp: [0, -positionStep], ArrowDown: [0, positionStep],
        }[event.key];
        const frame = panelRect();
        if (!step || !frame) return;
        event.preventDefault();
        event.stopPropagation();
        const next = moveFloating(frame, step[0], step[1]);
        if (next) onChange(next);
      }}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0 || open) return;
        const rect = panelRect();
        if (!rect) return;
        suppressClick.current = false;
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, rect };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        if (drag.current?.id !== event.pointerId) return;
        if (Math.hypot(event.clientX - drag.current.x, event.clientY - drag.current.y) < 7 && !suppressClick.current) return;
        suppressClick.current = true;
        setPreview(destination(event.clientX, event.clientY));
      }}
      onPointerUp={event => {
        if (drag.current?.id !== event.pointerId) return;
        const next = suppressClick.current ? destination(event.clientX, event.clientY) : null;
        end();
        if (next) onChange(next);
      }}
      onPointerCancel={end} onLostPointerCapture={end}
      onClick={event => {
        if (event.detail && suppressClick.current) { suppressClick.current = false; return; }
        setOpen(value => !value);
      }}><AssistantAI size={16} aria-hidden="true" /><span className="assistant-title-copy">
        <span>Agent</span>
      </span><ChevronDown size={14} aria-hidden="true" /></button></h2>
    {floating && <span id={floatingHelp} className="sr-only">Move the floating panel with the arrow keys.</span>}
    {open && <div id={menu} role="group" aria-label="Agent position" className="assistant-placement-choices">
      {positions.filter(({ value }) => value !== "floating" || canFloat).map(({ value, label, icon }) => <MenuRow key={value}
        icon={icon} label={label} selected={current.placement === value} aria-pressed={current.placement === value} onClick={() => {
          onChange(changeAssistantPlacement(current, value));
          closeMenu();
        }} />)}
    </div>}
    {preview && shell && createPortal(<div aria-hidden="true" className="assistant-placement-preview"
      data-preview-placement={preview.placement} style={assistantFloatStyle(preview)}>
      {positions.find(({ value }) => value === preview.placement)?.label}
    </div>, shell)}
  </div>;
}
