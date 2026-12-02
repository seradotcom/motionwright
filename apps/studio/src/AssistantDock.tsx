import { useId, useLayoutEffect, useRef, useState } from "react";
import type { Ref } from "react";
import { ArrowDown, Download, FileUp, MessageSquareText, X } from "lucide-react";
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
  onClose: () => void;
  onReview: (input: { nodeId: string | null; launcher: HTMLButtonElement; draft?: ScopedChangeDraft }) => void;
  onOpenReview: (nodeId: string | null) => void;
}

type ProposalFile = { name: string; raw: string; revision: number; nodeId: string | null };

export default function AssistantDock({ project, open, panelRef, showHeader = true, scene, selectedNodeId, playhead, busy, reviewing, onClose, onReview, onOpenReview }: Props) {
  const [scope, setScope] = useState<{ nodeId: string | null }>();
  const [intention, setIntention] = useState("");
  const [rawProposal, setRawProposal] = useState("");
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
  const pasteExchange = useRef<HTMLDetailsElement>(null);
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
  }, [open, reviewing, project.revision, nodeId]);
  useLayoutEffect(() => {
    setProposalFileError(null);
  }, [project.revision, nodeId]);
  useLayoutEffect(() => {
    if (!focusAcceptedFile.current) return;
    focusAcceptedFile.current = false;
    const launcher = fileReviewButton.current;
    if (open && launcher && !launcher.disabled && document.activeElement === proposalFileButton.current) {
      launcher.focus({ preventScroll: true });
      launcher.scrollIntoView({ block: "center", inline: "nearest" });
    }
  }, [open, proposalFile]);
  const changeScope = (value: string) => {
    setScope(value === "selection" ? undefined : { nodeId: value === "scene" ? null : value.slice(7) });
    setError(null);
  };
  const download = () => {
    if (!scene || !scopeAvailable) return;
    setError(null);
    try {
      const raw = createAssistantRequest(project, scene, nodeId, playhead, intention);
      const url = URL.createObjectURL(new Blob([raw], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "motionwright-assistant-request.json";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError({ field: "instruction", message: reason instanceof Error ? reason.message : String(reason) });
    }
  };
  const loadProposalFile = async (file: File) => {
    if (!open || !scene || !scopeAvailable || reviewing) return;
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
        setProposalFileError(reason instanceof Error ? reason.message : "The proposal file could not be opened.");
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
      onReview({ nodeId, launcher, draft: readAssistantProposal(raw, project, scene, nodeId) });
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      if (fromFile) setProposalFileError(message);
      else setError({ field: "proposal", message });
    }
  };

  return <aside ref={panelRef} tabIndex={-1} className="inspector assistant-dock" aria-label="Assistant">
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
        <label className="production-field"><span>Editing scope</span>
          <select value={!scope ? (selectedNodeId ? "selection" : "scene") : scope.nodeId === null ? "scene" : "object:" + scope.nodeId} onChange={event => changeScope(event.target.value)}>
            {selectedNodeId && <option value="selection">{scene.nodes.find(node => node.id === selectedNodeId)?.name ?? "Selected object"} (Canvas selection)</option>}
            <option value="scene">All scene objects</option>
            {scope?.nodeId && !scopeAvailable && <option value={"object:" + scope.nodeId}>Object unavailable</option>}
            {scene.nodes.map(node => <option key={node.id} value={"object:" + node.id}>{node.name}</option>)}
          </select>
        </label>
        <button type="button" className="button compact assistant-proposal-jump" onClick={() => {
          if (pasteExchange.current) pasteExchange.current.open = true;
          proposalInput.current?.focus({ preventScroll: true });
          proposalInput.current?.scrollIntoView({ block: "center", inline: "nearest" });
        }}><ArrowDown size={14} aria-hidden="true" /> Go to proposal JSON</button>
        <section className="assistant-exchange-step" aria-label="Prepare context">
        <h3>Prepare context</h3>
        <label className="production-field"><span>Editing instruction</span>
          <textarea ref={instructionInput} rows={3} maxLength={4000} value={intention} onChange={event => {
            setIntention(event.target.value);
            if (error?.field === "instruction") setError(null);
          }} aria-invalid={error?.field === "instruction" || undefined}
            aria-describedby={error?.field === "instruction" ? errorId : undefined}
            placeholder="Describe the change you want to review." />
        </label>
        {error?.field === "instruction" && <p id={errorId} className="production-error" role="alert">{error.message}</p>}
        <button type="button" className="button" disabled={!scopeAvailable || !intention.trim()} onClick={download}><Download size={14} aria-hidden="true" /> Download context</button>
        <p className="production-help">Use the downloaded file with your chosen model.</p>
        </section>
        <section className="assistant-exchange-step assistant-proposal" aria-label="Review a proposal">
          <div className="assistant-file-exchange" role="group" aria-label="Proposal file">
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
              <FileUp size={14} aria-hidden="true" /> Open proposal file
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
          <details ref={pasteExchange} className="assistant-paste-exchange">
            <summary>Paste proposal</summary>
            <div className="assistant-paste-fields" role="group" aria-label="Pasted proposal">
              <label className="production-field"><span>Proposal JSON</span>
                <textarea ref={proposalInput} rows={3} maxLength={128 * 1024 + 1} spellCheck={false} value={rawProposal}
                  onChange={event => {
                    setRawProposal(event.target.value);
                    if (error?.field === "proposal") setError(null);
                  }} aria-invalid={error?.field === "proposal" || undefined}
                  aria-describedby={error?.field === "proposal" ? errorId : undefined}
                  placeholder="Paste a scoped text or transform proposal." />
              </label>
              {error?.field === "proposal" && <p id={errorId} className="production-error" role="alert">{error.message}</p>}
              <button type="button" className={currentFile ? "button" : "button button-primary"}
                disabled={busy || reviewing || !scopeAvailable || !rawProposal.trim()}
                onClick={event => review(event.currentTarget, "paste")}>Review proposal</button>
            </div>
          </details>
        </section>
      </> : <p className="production-help">Add an object in Canvas to prepare a proposal.</p>}
      <div className="production-button-row">
        <button type="button" className="button" disabled={busy || reviewing} onClick={event => onReview({ nodeId, launcher: event.currentTarget })}>Open scoped changes</button>
        <button type="button" className="button" disabled={busy || (nodeId !== null && !scopeAvailable)}
          onClick={() => onOpenReview(nodeId)}>Review comments</button>
      </div>
    </div>}
  </aside>;
}
