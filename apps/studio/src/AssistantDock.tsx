import { useId, useLayoutEffect, useRef, useState } from "react";
import type { Ref } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, Download, FileUp, MessageSquareText, X } from "lucide-react";
import { createAssistantRequest, MAX_ASSISTANT_EXCHANGE_BYTES, readAssistantProposal } from "./assistantExchange";
import type { ScopedChangeDraft } from "./scopedChangeDraft";
import { seconds, type Project, type Scene } from "./types";

interface Props {
  project: Project;
  open: boolean;
  panelRef?: Ref<HTMLElement>;
  showHeader?: boolean;
  scene: Scene | null;
  selectedNodeId: string | null;
  playhead: number;
  busy: boolean;
  reviewing: boolean;
  filesOpen: boolean;
  initialComposer: AssistantComposer;
  onComposerChange: (next: AssistantComposer) => void;
  onClose: () => void;
  onOpenFiles: (launcher: HTMLButtonElement) => void;
  onCloseFiles: () => void;
  onReview: (input: { nodeId: string | null; launcher: HTMLButtonElement; draft?: ScopedChangeDraft; fromFiles?: boolean }) => void;
  onOpenReview: (nodeId: string | null) => void;
}

type ProposalFile = { name: string; raw: string; revision: number; nodeId: string | null };
type PreparedRequest = { text: string; raw: string; scene: string; scope: string; playhead: number; revision: number };
export type AssistantComposer = { intention: string; requests: PreparedRequest[] };
export const emptyAssistantComposer: AssistantComposer = { intention: "", requests: [] };

export default function AssistantDock({ project, open, panelRef, showHeader = true, scene, selectedNodeId, playhead, busy, reviewing, filesOpen, initialComposer, onComposerChange, onClose, onOpenFiles, onCloseFiles, onReview, onOpenReview }: Props) {
  const [scope, setScope] = useState<{ nodeId: string | null }>();
  const [{ intention, requests }, setComposer] = useState(initialComposer);
  const updateComposer = (next: AssistantComposer) => {
    onComposerChange(next);
    setComposer(next);
  };
  const [rawProposal, setRawProposal] = useState("");
  const filesDialog = useRef<HTMLDialogElement>(null);
  const filesHeading = useRef<HTMLHeadingElement>(null);
  const returnToFileAction = useRef<HTMLButtonElement | null>(null);
  const [proposalFile, setProposalFile] = useState<ProposalFile | null>(null);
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
  const proposalInput = useRef<HTMLTextAreaElement>(null);
  const filesTitleId = useId();
  const instructionId = useId();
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
  const nodeId = scope ? scope.nodeId : selectedNodeId;
  const sceneTime = scene ? Math.min(seconds(scene.duration), Math.max(0, playhead - seconds(scene.start))) : 0;
  const scopeAvailable = !!scene?.nodes.length && (nodeId === null || scene.nodes.some(node => node.id === nodeId));
  const currentFile = proposalFile && proposalFile.revision === project.revision && proposalFile.nodeId === nodeId
    ? proposalFile : null;
  useLayoutEffect(() => {
    return () => { fileRead.current = null; };
  }, [filesVisible, project.revision, nodeId]);
  useLayoutEffect(() => {
    setProposalFileError(null);
  }, [project.revision, nodeId]);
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
    setScope(value === "selection" ? undefined : { nodeId: value === "scene" ? null : value.slice(7) });
    setError(null);
  };
  const scopeLabel = nodeId ? scene?.nodes.find(node => node.id === nodeId)?.name ?? "Object unavailable" : "All scene objects";
  const prepare = () => {
    if (!open || !scene || !scopeAvailable || !intention.trim()) return;
    setError(null);
    try {
      const raw = createAssistantRequest(project, scene, nodeId, playhead, intention);
      const request = { text: intention.trim(), raw, scene: scene.name, scope: scopeLabel, playhead, revision: project.revision };
      updateComposer({ intention: "", requests: [...requests, request] });
      instructionInput.current?.focus();
    } catch (reason) {
      setError({ field: "instruction", message: reason instanceof Error ? reason.message : String(reason) });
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
    if (!filesVisible || !scene || !scopeAvailable) return;
    const read = Symbol();
    fileRead.current = read;
    setProposalFileError(null);
    try {
      if (file.size > MAX_ASSISTANT_EXCHANGE_BYTES) throw new Error("The proposal exceeds 128 KiB.");
      let raw: string;
      try {
        raw = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      } catch {
        throw new Error("Choose a readable UTF-8 proposal file.");
      }
      if (fileRead.current !== read) return;
      readAssistantProposal(raw, project, scene, nodeId);
      focusAcceptedFile.current = document.activeElement === proposalFileButton.current;
      setProposalFile({ name: file.name, raw, revision: project.revision, nodeId });
    } catch (reason) {
      if (fileRead.current === read) {
        const detail = reason instanceof Error ? reason.message : "Check the file and try again.";
        setProposalFileError("Could not open " + file.name + ". " + detail);
      }
    }
  };
  const review = (launcher: HTMLButtonElement, source: "file" | "paste") => {
    if (!scene || !scopeAvailable || reviewing || busy) return;
    const fromFile = source === "file";
    const raw = fromFile ? currentFile?.raw : rawProposal;
    if (!raw) return;
    fileRead.current = null;
    if (fromFile) setProposalFileError(null);
    else setError(null);
    try {
      const draft = readAssistantProposal(raw, project, scene, nodeId);
      returnToFileAction.current = launcher;
      onReview({ nodeId, launcher, draft, fromFiles: true });
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      if (fromFile) setProposalFileError(message);
      else setError({ field: "proposal", message });
    }
  };

  const scopePicker = scene && <label className="production-field"><span>Editing scope</span>
          <select value={!scope ? (selectedNodeId ? "selection" : "scene") : scope.nodeId === null ? "scene" : "object:" + scope.nodeId} onChange={event => changeScope(event.target.value)}>
            {selectedNodeId && <option value="selection">{scene.nodes.find(node => node.id === selectedNodeId)?.name ?? "Selected object"} (Canvas selection)</option>}
            <option value="scene">All scene objects</option>
            {scope?.nodeId && !scopeAvailable && <option value={"object:" + scope.nodeId}>Object unavailable</option>}
            {scene.nodes.map(node => <option key={node.id} value={"object:" + node.id}>{node.name}</option>)}
          </select>
        </label>;
  return <><aside ref={panelRef} tabIndex={-1} className="inspector assistant-dock" aria-label="Assistant">
    {showHeader && <header className="inspector-heading">
      <h2><MessageSquareText size={14} aria-hidden="true" /> Assistant</h2>
      <button type="button" className="icon-button" onClick={onClose} aria-label="Close assistant"><X size={14} aria-hidden="true" /></button>
    </header>}
    {!scene ? <p className="inspector-empty">Select a scene to define the editing context.</p> : <div className="assistant-fields">
      <div className="assistant-source">
        <strong>{scene.name}</strong>
        <span>{sceneTime.toFixed(3)} s <span className="assistant-source-revision">Saved at r{project.revision}</span></span>
      </div>
      {scene.nodes.length > 0 ? <>
        {scopePicker}
        <p className="production-help assistant-request-help">Prepare a request here and download it for your model.</p>
        <ol className="assistant-requests" aria-label="Prepared requests" aria-live="polite">
          {requests.map((request, index) => <li key={index}>
            <div className="assistant-request-scope">
              <strong dir="auto">{request.scene}</strong>
              <div className="assistant-request-details">
                <span dir="auto">{request.scope}</span>
                <span>{request.playhead.toFixed(3)} s</span>
                <span>r{request.revision}</span>
              </div>
            </div>
            <p dir="auto">{request.text}</p>
            <button className="button compact" type="button" onClick={() => download(request.raw)}>
              <Download size={14} aria-hidden="true" /> Download context
            </button>
          </li>)}
        </ol>
        <form className="assistant-composer-frame" onSubmit={event => { event.preventDefault(); prepare(); }}>
          <div className="production-field">
            <label htmlFor={instructionId}>Editing instruction</label>
            <textarea id={instructionId} ref={instructionInput} rows={3} maxLength={4000} value={intention} onChange={event => {
              const next = event.target.value;
              updateComposer({ intention: next, requests });
              if (error?.field === "instruction") setError(null);
            }} onKeyDown={event => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              prepare();
            }} aria-invalid={error?.field === "instruction" || undefined}
            aria-describedby={error?.field === "instruction" ? errorId : undefined}
            placeholder="Describe a change to the cut" />
          </div>
          {error?.field === "instruction" && <p id={errorId} className="production-error" role="alert">{error.message}</p>}
          <button type="submit" className="button button-primary assistant-prepare-request"
            aria-label="Prepare request" title="Prepare request" disabled={!scopeAvailable || !intention.trim()}>
            <ArrowUp size={17} aria-hidden="true" />
          </button>
        </form>
      </> : <p className="production-help">Add an object in Canvas to prepare a request.</p>}
      <div className="production-button-row assistant-context-actions">
        {scene.nodes.length > 0 && <button type="button" className="button compact" aria-haspopup="dialog"
          onClick={event => onOpenFiles(event.currentTarget)}>Change files</button>}
        <button type="button" className="button compact" disabled={busy || reviewing}
          onClick={event => onReview({ nodeId, launcher: event.currentTarget })}>Open scoped changes</button>
        <button type="button" className="button compact" disabled={busy || (nodeId !== null && !scopeAvailable)}
          onClick={() => onOpenReview(nodeId)}>Review comments</button>
      </div>
    </div>}
  </aside>
    {createPortal(<dialog className="assistant-change-files" ref={filesDialog} aria-labelledby={filesTitleId}
      onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}
      onCancel={event => { event.preventDefault(); closeFiles(); }}>
      <header>
        <h2 ref={filesHeading} id={filesTitleId} tabIndex={-1}>Change files</h2>
        <button type="button" className="button compact" onClick={closeFiles}>Done</button>
      </header>
      <div className="assistant-change-file-body">
        {scene ? <div className="assistant-change-scope">
          <strong>{scene.name}</strong>
          <div><span>{scopeLabel}</span><span>r{project.revision}</span></div>
        </div>
          : <p className="production-help">Select a scene to review its changes.</p>}
        <p className="production-help">Review changes before applying them.</p>
        {scene?.nodes.length ? <details className="assistant-paste-exchange">
          <summary>Change editing scope</summary>{scopePicker}
        </details> : null}
        <section className="assistant-exchange-step assistant-proposal" aria-label="Review changes">
          <div className="assistant-file-exchange" role="group" aria-label="Change file">
            <input ref={proposalFileInput} type="file" accept=".json,application/json" hidden
              onChange={event => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void loadProposalFile(file);
              }} />
            <button ref={proposalFileButton} type="button" className="button"
              disabled={!scopeAvailable || reviewing}
              aria-describedby={proposalFileError ? fileErrorId : undefined}
              onClick={() => proposalFileInput.current?.click()}>
              <FileUp size={14} aria-hidden="true" /> Open change file
            </button>
            {proposalFileError && <p id={fileErrorId} className="production-error" role="alert">{proposalFileError}</p>}
            {proposalFile && <div className="assistant-file-candidate">
              <p id={fileStatusId} aria-live="polite">
                <strong>{proposalFile.name}</strong>
                {!currentFile && <span>{proposalFile.revision === project.revision
                  ? "Select its editing scope to review this file."
                  : "Open a file for the current saved revision."}</span>}
              </p>
              <button ref={fileReviewButton} type="button" className="button button-primary"
                aria-describedby={fileStatusId} disabled={busy || reviewing || !scopeAvailable || !currentFile}
                onClick={event => review(event.currentTarget, "file")}>Review file changes</button>
            </div>}
          </div>
          <details className="assistant-paste-exchange">
            <summary>Paste change text</summary>
            <div className="assistant-paste-fields" role="group" aria-label="Pasted proposal">
              <div className="production-field">
                <label htmlFor={pastedContentsId}>Change file contents</label>
                <textarea id={pastedContentsId} ref={proposalInput} rows={3} maxLength={128 * 1024 + 1} spellCheck={false} value={rawProposal}
                  onChange={event => {
                    setRawProposal(event.target.value);
                    if (error?.field === "proposal") setError(null);
                  }} aria-invalid={error?.field === "proposal" || undefined}
                  aria-describedby={error?.field === "proposal" ? errorId : undefined}
                  placeholder="Paste the JSON from your change file." />
              </div>
              {error?.field === "proposal" && <p id={errorId} className="production-error" role="alert">{error.message}</p>}
              <button type="button" className={currentFile ? "button" : "button button-primary"}
                disabled={busy || reviewing || !scopeAvailable || !rawProposal.trim()}
                onClick={event => review(event.currentTarget, "paste")}>Review pasted changes</button>
            </div>
          </details>
        </section>
      </div>
    </dialog>, document.body)}
  </>;
}
