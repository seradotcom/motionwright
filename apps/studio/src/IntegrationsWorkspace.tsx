import { ArrowLeft, CircleCheck, CircleDashed, LockKeyhole, Package, Route, ShieldCheck, Trash2 } from "./studioIcons";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import CreativeRuntimeDoctorPanel from "./CreativeRuntimeDoctorPanel";
import RuntimeProfilesPanel from "./RuntimeProfilesPanel";
import WorkflowWorkspace from "./WorkflowWorkspace";
import {sameValue} from "./creativeProduction";
import {integrationScope,integrationEmptyInput,integrationExtension,integrationHandoff,
  integrationExtensionInput,integrationHandoffInput,integrationSnapshot} from "./integrationAuthoringDraft";
import {useIntegrationAuthoringDraft,IntegrationRecoveryFeedback} from "./useIntegrationAuthoringDraft";
import {
  chooseBrandFontMediaRoot,
  chooseSemwrightConnection,
  clearSavedSemwrightConnection,
  productionRuntimeCompatibility,
  reviewSignedObserverEvidence,
  type SignedObserverReview,
} from "./api";
import type {
  Bootstrap,
  Change,
  ExternalResourceKind,
  ExtensionKind,
  ExtensionProfile,
  HandoffBinding,
  HandoffDirection,
  Project,
  ProductionRuntimeCompatibility,
  RightsStatus,
} from "./types";
import { Button, DisclosureChevron } from "./ui";

const kindLabels: Record<ExtensionKind, string> = {
  "remotion-renderer": "Remotion renderer",
  "manim-gl-renderer": "ManimGL renderer",
  "generative-assets": "Generative assets",
  "catalog-package": "Catalog package",
};


function BoundaryRow({
  name,
  status,
  body,
  details,
  tone = "unknown",
}: {
  name: string;
  status: string;
  body: string;
  details?: ReactNode;
  tone?: "current" | "unknown" | "stale";
}) {
  return (
    <div className="integration-boundary-row">
      <div>
        <strong>{name}</strong>
        <span>{body}</span>
        {details}
      </div>
      <span className={"status-pill status-" + tone}>{status}</span>
    </div>
  );
}


function SignedObserverPanel({project}: {project: Project}) {
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<SignedObserverReview | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function inspect() {
    setBusy(true);
    setReview(null);
    setError(null);
    try {
      setReview(await reviewSignedObserverEvidence(project));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="integration-runtime-setup" aria-label="Signed frame evidence">
      <div>
        <strong>Signed frame evidence</strong>
        <p>Check an independent observation against the owner policy in Motionwright’s local app data.</p>
      </div>
      <div className="integration-runtime-actions">
        <Button className="button" disabled={busy} onClick={() => void inspect()}>
          {busy ? "Verifying…" : "Review signed evidence"}
        </Button>
      </div>
      {error && <p className="integration-runtime-note" role="alert">{error}</p>}
      {review && <div className="integration-runtime-note" role="status">
        <strong>{review.gate_eligible ? "Technical observation eligible" : "Verifier revoked"}</strong>
        <p>{review.width} × {review.height} pixels at frame {review.frame_index} with owner policy generation {review.owner_generation}.</p>
        <ul>{review.limitations.map((limitation, index) => <li key={index}>{limitation}</li>)}</ul>
      </div>}
    </div>
  );
}

type IntegrationProps={
  project:Project;nativeSdk:Bootstrap["native_sdk"];commit:(change:Change)=>Promise<Project>;
  deliveryReturn?: { label: string; onReturn: () => void };
  /** Opens the page at Workflow memory instead of its top. */
  sectionRequest?: { section: "workflows" };
  onSectionShown?: () => void;
};
export default function IntegrationsWorkspace(props:IntegrationProps) {
  const key=JSON.stringify([integrationScope(props.project),props.nativeSdk.mode,
    props.nativeSdk.pinned_revision,props.nativeSdk.version]);
  return <IntegrationWorkspaceEditor key={key} {...props}/>;
}
function IntegrationWorkspaceEditor({project,nativeSdk,commit,deliveryReturn,sectionRequest,onSectionShown}:IntegrationProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const runtimeHeading = useRef<HTMLHeadingElement>(null);
  const runtimeSetupHeading = useRef<HTMLHeadingElement>(null);
  const handoffHeading = useRef<HTMLHeadingElement>(null);
  const rendererHeading = useRef<HTMLHeadingElement>(null);
  const workflowHeading = useRef<HTMLHeadingElement>(null);
  const workflowSection = useRef<HTMLElement>(null);
  const fromDelivery = Boolean(deliveryReturn);
  // Workflow memory opens runtime settings in this same page and can go back to where it was.
  const [fromWorkflows, setFromWorkflows] = useState(false);
  useLayoutEffect(() => {
    if (fromDelivery && runtimeSetupHeading.current) {
      runtimeSetupHeading.current.scrollIntoView({ block: "start" });
      runtimeSetupHeading.current.focus({ preventScroll: true });
      return;
    }
    if (!sectionRequest) heading.current?.focus();
  }, [fromDelivery]);
  // A section request is taken once; clearing it afterwards moves nothing.
  useLayoutEffect(() => {
    if (!sectionRequest || fromDelivery) return;
    workflowHeading.current?.scrollIntoView({ block: "start" });
    workflowHeading.current?.focus({ preventScroll: true });
    onSectionShown?.();
  }, [sectionRequest]);
  const openRuntimeFromWorkflows = () => {
    setFromWorkflows(true);
    runtimeHeading.current?.scrollIntoView({ block: "start" });
    runtimeHeading.current?.focus({ preventScroll: true });
  };
  const backToWorkflows = () => {
    setFromWorkflows(false);
    const target = workflowSection.current?.querySelector<HTMLElement>(".workflow-runtime-link") ?? workflowHeading.current;
    target?.scrollIntoView({ block: "center" });
    target?.focus({ preventScroll: true });
  };
  const editor=useIntegrationAuthoringDraft(project,commit);
  const input=editor.draft.input;
  const draft:ExtensionProfile={
    id:input.extensionId,name:input.extensionName,kind:input.extensionKind,package_version:input.extensionVersion,
    digest_sha256:input.extensionDigest,license:input.extensionLicense,source:input.extensionSource,
    rights_status:input.extensionRights,enabled:input.extensionEnabled,permissions:input.extensionPermissions,
  };
  const setDraft=(next:ExtensionProfile|((before:ExtensionProfile)=>ExtensionProfile))=>{
    editor.editMany(integrationExtensionInput(typeof next==="function"?next(draft):next));
  };
  const showForm=input.showExtensionForm;
  const setShowForm=(next:boolean|((before:boolean)=>boolean))=>
    editor.edit("showExtensionForm",typeof next==="function"?next(showForm):next);
  const mounted = useRef(false);
  const runtimeEpoch = useRef(0);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; runtimeEpoch.current++; };
  }, []);
  const [runtimeCompatibility, setRuntimeCompatibility] =
    useState<ProductionRuntimeCompatibility | null>(null);
  const [runtimeProbeFailed, setRuntimeProbeFailed] = useState(false);
  const [runtimeAction, setRuntimeAction] = useState<"choose" | "clear" | "font" | "check" | null>(null);
  const runtimeBusy = runtimeAction !== null;
  const runtimeRecheckButton = useRef<HTMLButtonElement>(null);
  const [runtimeActionNote, setRuntimeActionNote] = useState<string | null>(null);
  const handoffDraft:HandoffBinding={
    id:input.handoffId,system:"launchwright",direction:input.handoffDirection,external_kind:input.handoffKind,
    external_id:input.handoffExternalId,external_revision:input.handoffRevision,
    local_resource:input.handoffLocalResource,artifact_sha256:input.handoffDigest,
  };
  const setHandoffDraft=(next:HandoffBinding)=>editor.editMany(integrationHandoffInput(next));
  const validDigest=/^[0-9a-f]{64}$/.test(draft.digest_sha256);
  const extensionProblem=(()=>{
    try {const value=integrationExtension(input);
      return project.extensions.some(existing=>sameValue(existing,value))?"These exact descriptor fields are already saved.":null;}
    catch(error){return error instanceof Error?error.message:String(error);}
  })();
  const validDraft=extensionProblem===null&&!editor.blocked;
  const activeKinds = useMemo(
    () => new Set(project.extensions.filter((extension) => extension.enabled).map((extension) => extension.kind)),
    [project.extensions],
  );

  useLayoutEffect(() => {
    const epoch = ++runtimeEpoch.current;
    const current = () => mounted.current && runtimeEpoch.current === epoch;
    setRuntimeCompatibility(null);
    setRuntimeProbeFailed(false);
    setRuntimeAction(null);
    setRuntimeActionNote(null);
    void productionRuntimeCompatibility(project)
      .then((status) => {
        if (current()) setRuntimeCompatibility(status);
      })
      .catch(() => {
        if (current()) setRuntimeProbeFailed(true);
      });
    return () => {
      if (runtimeEpoch.current === epoch) runtimeEpoch.current++;
    };
  }, [project.id, project.generation, project.active_branch, project.revision, nativeSdk.mode]);

  const updateRuntimeSelection = async (action: "choose" | "clear" | "font" | "check") => {
    if (runtimeBusy || nativeSdk.mode !== "tauri" || !mounted.current) return;
    // Initial compatibility reads and explicit owner actions share authority.
    // Starting an action revokes older reads; it does not cancel native work.
    const epoch = ++runtimeEpoch.current;
    const current = () => mounted.current && runtimeEpoch.current === epoch;
    setRuntimeCompatibility(null);
    setRuntimeProbeFailed(false);
    setRuntimeAction(action);
    setRuntimeActionNote(null);
    try {
      if (action === "check") {
        const status = await productionRuntimeCompatibility(project);
        if (!current()) return;
        setRuntimeCompatibility(status);
        if (status.status !== "unavailable" && document.activeElement === runtimeRecheckButton.current) {
          runtimeSetupHeading.current?.focus({ preventScroll: true });
        }
        return;
      }
      const changed = action === "choose"
        ? await chooseSemwrightConnection(project)
        : action === "clear"
          ? await clearSavedSemwrightConnection(project)
          : await chooseBrandFontMediaRoot(project);
      if (!current()) return;
      // A canceled native chooser does not install/replace anything.
      // Revoking only the saved pointer never stops an existing provider job.
      const status = await productionRuntimeCompatibility(project);
      if (!current()) return;
      setRuntimeCompatibility(status);
      setRuntimeProbeFailed(false);
      setRuntimeActionNote(action === "font"
        ? (changed
            ? "Font media folder recorded for this project. Font licensing, folder access and render checks still apply."
            : "Folder selection canceled. The previous font folder selection was preserved.")
        : action === "choose"
          ? (changed
              ? "Owner-selected runtime saved for this project."
              : "File selection canceled. The previous runtime selection was preserved.")
          : (changed
              ? "Saved project connection reference removed. Existing native jobs and the owner's original connection file were not touched."
              : "No saved project connection was present. An explicit environment connection may still apply."));
    } catch (error) {
      if (!current()) return;
      if (action === "check") { setRuntimeProbeFailed(true); return; }
      setRuntimeActionNote(error instanceof Error ? error.message : String(error));
      // An invalid selection must not overwrite a previously working
      // connection. Probe again; report its actual live state.
      try {
        const status = await productionRuntimeCompatibility(project);
        if (!current()) return;
        setRuntimeCompatibility(status);
        setRuntimeProbeFailed(false);
      } catch {
        if (current()) setRuntimeProbeFailed(true);
      }
    } finally {
      if (current()) setRuntimeAction(null);
    }
  };

  const runtimePresentation = useMemo(() => {
    if (runtimeProbeFailed) {
      return {
        status: "UNAVAILABLE",
        tone: "stale" as const,
        body: "Studio could not check the runtime. Retry or check the connection.",
      };
    }
    if (!runtimeCompatibility) {
      return {
        status: "CHECKING",
        tone: "unknown" as const,
        body: "Checking the Semwright connection.",
      };
    }
    switch (runtimeCompatibility.status) {
      case "ready":
        return {
          status: "CLI COMPATIBLE",
          tone: "current" as const,
          body: "Project access is checked when opening a workflow.",
        };
      case "incompatible":
        return {
          status: "INCOMPATIBLE",
          tone: "stale" as const,
          body: "The installed Semwright CLI version is unsupported.",
        };
      case "browser_demo":
        return {
          status: "BROWSER DEMO",
          tone: "unknown" as const,
          body: "Open this project in Studio Desktop to use the native runtime.",
        };
      case "unconfigured":
        return {
          status: "UNCONFIGURED",
          tone: "unknown" as const,
          body: "Choose a Semwright connection for this project.",
        };
      case "resource_mismatch":
        return {
          status: "WRONG RESOURCE",
          tone: "stale" as const,
          body: "Choose a connection issued for this project.",
        };
      case "invalid":
        return {
          status: "INVALID",
          tone: "stale" as const,
          body: "Studio could not validate this connection. Choose it again or check the diagnostics.",
        };
      case "unavailable":
        return {
          status: "UNAVAILABLE",
          tone: "stale" as const,
          body: "Studio could not check this connection. Retry or check the diagnostics.",
        };
    }
  }, [runtimeCompatibility, runtimeProbeFailed]);

  const saveDraft=async()=>{if(validDraft)await editor.send("extension");};
  const handoffNeedsDigest=handoffDraft.direction==="artifact_output"||handoffDraft.direction==="evidence_output";
  const handoffProblem=(()=>{
    try {const value=integrationHandoff(input,integrationSnapshot(project).resources);
      return project.handoffs.some(existing=>sameValue(existing,value))?"These exact binding fields are already saved.":null;}
    catch(error){return error instanceof Error?error.message:String(error);}
  })();
  const handoffValid=handoffProblem===null&&!editor.blocked;
  const saveHandoff=async()=>{if(handoffValid)await editor.send("handoff");};
  const startExtension=()=>{
    const empty=integrationEmptyInput(project);
    editor.loadFields(integrationExtensionInput({
      id:empty.extensionId,name:empty.extensionName,kind:empty.extensionKind,package_version:empty.extensionVersion,
      digest_sha256:empty.extensionDigest,license:empty.extensionLicense,source:empty.extensionSource,
      rights_status:empty.extensionRights,enabled:empty.extensionEnabled,permissions:empty.extensionPermissions,
    }));
  };
  const startHandoff=()=>{
    const empty=integrationEmptyInput(project);
    editor.loadFields({handoffId:empty.handoffId,handoffDirection:empty.handoffDirection,handoffKind:empty.handoffKind,
      handoffExternalId:empty.handoffExternalId,handoffRevision:empty.handoffRevision,
      handoffLocalResource:empty.handoffLocalResource,handoffDigest:empty.handoffDigest});
  };
  const setPermission = (permission: ExtensionProfile["permissions"][number], checked: boolean) => {
    setDraft((current) => ({
      ...current,
      permissions: checked
        ? Array.from(new Set([...current.permissions, permission]))
        : current.permissions.filter((candidate) => candidate !== permission),
    }));
  };

  return (
    <div className="workspace-scroll integrations-view" aria-label="Integrations and extension gates">
      <header className="workspace-heading">
        <div>
          <h2 ref={heading} tabIndex={-1}>Integrations</h2>
        </div>
        <span className="count-label">{project.extensions.length} descriptors</span>
      </header>

      <nav className="integration-section-nav" aria-label="Integration sections">
        {[
          { id: "integration-runtime", label: "Runtime", target: runtimeHeading },
          { id: "integration-handoffs", label: "Handoffs", target: handoffHeading },
          { id: "integration-renderers", label: "Renderers", target: rendererHeading },
          { id: "integration-workflows", label: "Workflow memory", target: workflowHeading },
        ].map(({ id, label, target }) => (
          <a href={"#" + id} key={id} onClick={event => {
            event.preventDefault();
            target.current?.focus();
          }}>{label}</a>
        ))}
      </nav>
      <IntegrationRecoveryFeedback editor={editor}/>
      <section className="integration-section" aria-label="Runtime boundaries">
        <div className="integration-section-heading">
          <div>
            <h3 id="integration-runtime" ref={runtimeHeading} tabIndex={-1}>Runtime boundaries</h3>
            <span>Connections and available capabilities.</span>
          </div>
          {fromWorkflows ? (
            <Button size="compact" className="button compact" onClick={backToWorkflows}>
              <ArrowLeft size={13} aria-hidden="true" /> Back to workflow memory
            </Button>
          ) : <ShieldCheck size={17} aria-hidden="true" />}
        </div>
        <div className="integration-boundaries">
          <BoundaryRow
            name="Desktop bridge"
            status={nativeSdk.mode === "tauri" ? "AVAILABLE" : "BROWSER DEMO"}
            tone={nativeSdk.mode === "tauri" ? "current" : "unknown"}
            body={nativeSdk.mode === "tauri" ? "Studio can check the native runtime." : "Local editing is available in the browser."}
          />
          <BoundaryRow
            name="Semwright production runtime"
            status={runtimePresentation.status}
            tone={runtimePresentation.tone}
            body={runtimePresentation.body}
            details={runtimeCompatibility && <details className="integration-runtime-diagnostics">
              <summary><DisclosureChevron />Runtime diagnostics</summary>
              {runtimeCompatibility.reason && <p>{runtimeCompatibility.reason}</p>}
              <dl>
                <div><dt>SDK version</dt><dd>{nativeSdk.version}</dd></div>
                <div><dt>Supported CLI version</dt><dd>{runtimeCompatibility.expected_version}</dd></div>
                {runtimeCompatibility.observed_version && <div><dt>Detected CLI version</dt><dd>{runtimeCompatibility.observed_version}</dd></div>}
                <div><dt>Pinned dependency revision</dt><dd><code>{runtimeCompatibility.pinned_revision}</code></dd></div>
                {runtimeCompatibility.executable_sha256 && <div><dt>Executable digest</dt><dd><code>{runtimeCompatibility.executable_sha256}</code></dd></div>}
                {runtimeCompatibility.connection_identity && <div><dt>Connection identity</dt><dd><code>{runtimeCompatibility.connection_identity}</code></dd></div>}
              </dl>
            </details>}
          />
        </div>
        <section className="integration-runtime-setup" aria-label="Configure Semwright runtime">
          <div>
            <h4 ref={runtimeSetupHeading} tabIndex={-1}>Connect a Semwright runtime</h4>
            <p>Choose the connection file for this project.</p>
            <details><summary><DisclosureChevron />Connection requirements</summary><p>The owner-provided JSON must name <code className="mono">project:{project.id}</code>. Studio checks the executable digest and supported version.</p></details>
          </div>
          <div className="integration-runtime-actions">
            <Button variant={fromDelivery ? "primary" : "secondary"}
              className={fromDelivery ? "button button-primary" : "button"}
              disabled={nativeSdk.mode !== "tauri" || runtimeBusy}
              onClick={() => void updateRuntimeSelection("choose")}
            >
              {runtimeAction === "choose" ? "Validating…" : "Choose Semwright connection"}
            </Button>
            <Button
              className="button secondary"
              disabled={nativeSdk.mode !== "tauri" || runtimeBusy}
              onClick={() => void updateRuntimeSelection("clear")}
            >
              Remove saved selection
            </Button>
            <Button
              className="button secondary"
              disabled={nativeSdk.mode !== "tauri" || runtimeBusy}
              onClick={() => void updateRuntimeSelection("font")}
            >
              Choose font media folder
            </Button>
            {nativeSdk.mode === "tauri" && (runtimeProbeFailed || runtimeCompatibility?.status === "unavailable" || runtimeAction === "check") &&
              <Button className="button secondary" ref={runtimeRecheckButton} aria-disabled={runtimeBusy || undefined}
                onClick={() => void updateRuntimeSelection("check")}>{runtimeAction === "check" ? "Checking…" : "Recheck runtime"}</Button>}
            {deliveryReturn && (
              <Button className="button secondary" disabled={runtimeBusy} onClick={deliveryReturn.onReturn}>
                <ArrowLeft size={13} aria-hidden="true" /> {deliveryReturn.label}
              </Button>
            )}
          </div>
          <p className={"integration-runtime-note" + (!runtimeActionNote && nativeSdk.mode === "tauri" ? " sr-only" : "")}
            role="status">
            {runtimeActionNote ?? (nativeSdk.mode === "tauri" ? null
              : "Runtime selection is available only in the installed desktop app.")}
          </p>
        </section>
        <details className="integration-runtime-details">
          <summary><DisclosureChevron />Other runtime capabilities</summary>
            <BoundaryRow
              name="Remote Semwright Platform"
              status="UPSTREAM GATE"
              body="Remote accounts and workers require a supported Semwright client connection."
            />
            <BoundaryRow
              name="Offline project work"
              status="AVAILABLE"
              tone="current"
              body="Projects and portable bundles can be edited offline."
            />
            <BoundaryRow
              name="Launchwright handoff"
              status="CONTRACT ONLY"
              body="Handoffs use public resource and artifact references."
            />
        </details>
        <CreativeRuntimeDoctorPanel project={project} nativeSdk={nativeSdk}
          runtime={runtimeCompatibility} />
        <RuntimeProfilesPanel project={project} desktop={nativeSdk.mode === "tauri"} />
        {nativeSdk.mode === "tauri" && <SignedObserverPanel project={project} />}
      </section>

      <section className="integration-section" aria-label="Launchwright public handoff bindings">
        <div className="integration-section-heading">
          <div>
            <h3 id="integration-handoffs" ref={handoffHeading} tabIndex={-1}>Launchwright handoff bindings</h3>
            <span>Only public IDs, revisions and artifact digests cross this boundary. No Launchwright storage or private domain model is mounted here.</span>
          </div>
          <span className="status-pill status-unknown">{project.handoffs.length} BINDINGS</span>
        </div>
        <div className="handoff-editor">
          <div className="handoff-form-grid">
            <label>
              <span className="field-label">Direction</span>
              <select
                aria-label="Handoff direction"
                value={handoffDraft.direction}
                onChange={(event) => {
                  const direction = event.target.value as HandoffDirection;
                  // A direction change does not erase a separately authored kind or output digest.
                  setHandoffDraft({...handoffDraft,direction});
                }}
              >
                <option value="context_input">Consume context</option>
                <option value="context_output">Return context binding</option>
                <option value="artifact_output">Return artifact binding</option>
                <option value="evidence_output">Return evidence binding</option>
              </select>
            </label>
            <label>
              <span className="field-label">External kind</span>
              <select
                aria-label="External resource kind"
                value={handoffDraft.external_kind}
                onChange={(event) => setHandoffDraft({ ...handoffDraft, external_kind: event.target.value as ExternalResourceKind })}
              >
                <option value="release">Release</option>
                <option value="target">Target</option>
                <option value="context">Context</option>
                <option value="artifact">Artifact</option>
                <option value="evidence">Evidence</option>
              </select>
            </label>
            <label>
              <span className="field-label">Public resource ID</span>
              <input
                aria-label="External resource ID"
                value={handoffDraft.external_id}
                placeholder="public resource id"
                onChange={(event) => setHandoffDraft({ ...handoffDraft, external_id: event.target.value })}
              />
            </label>
            <label>
              <span className="field-label">External revision</span>
              <input
                aria-label="External resource revision"
                value={handoffDraft.external_revision ?? ""}
                placeholder="optional exact revision"
                onChange={(event) => setHandoffDraft({ ...handoffDraft, external_revision: event.target.value })}
              />
            </label>
            <label className="span-two">
              <span className="field-label">Local binding</span>
              <select
                aria-label="Local handoff resource"
                value={handoffDraft.local_resource}
                onChange={(event) => setHandoffDraft({ ...handoffDraft, local_resource: event.target.value })}
              >
                {!integrationSnapshot(project).resources.includes(handoffDraft.local_resource)&&
                  <option value={handoffDraft.local_resource}>Missing local resource ({handoffDraft.local_resource})</option>}
                <option value={"project:" + project.id}>{project.title} (project)</option>
                {project.scenes.map((scene) => <option key={scene.id} value={"scene:" + scene.id}>{scene.name} (scene)</option>)}
                {project.assets.map((asset) => <option key={asset.id} value={"asset:" + asset.id}>{asset.name} (asset)</option>)}
                {project.deliverables.map((profile) => <option key={profile.id} value={"deliverable:" + profile.id}>{profile.name} (deliverable)</option>)}
              </select>
            </label>
            {handoffNeedsDigest && (
              <label className="span-two">
                <span className="field-label">Exact output SHA-256</span>
                <input
                  className="mono"
                  aria-label="Handoff artifact digest"
                  value={handoffDraft.artifact_sha256 ?? ""}
                  placeholder="64 lowercase hex characters"
                  onChange={(event) => setHandoffDraft({ ...handoffDraft, artifact_sha256: event.target.value })}
                />
              </label>
            )}
          </div>
          <div className="handoff-editor-footer">
            <span>No remote mutation is performed by creating this binding.</span>
            <Button size="compact" className="button secondary compact" disabled={editor.busy||!!editor.draft.pending}
              onClick={startHandoff}>New binding</Button>
            <Button variant="primary" size="compact" className="button button-primary compact" disabled={!handoffValid} onClick={() => void saveHandoff()}>
              Record binding
            </Button>
          </div>
        </div>
        {handoffProblem&&<p className="integration-runtime-note" role="status">{handoffProblem}</p>}
        <div className="handoff-list">
          {project.handoffs.length === 0 ? (
            <div className="integration-empty compact">
              <strong>No external handoff bindings.</strong>
              <span>Record a public Release/Target reference or an exact output digest when a real handoff exists.</span>
            </div>
          ) : project.handoffs.map((binding) => (
            <div className="handoff-row" key={binding.id}>
              <div>
                <strong>{binding.direction.replaceAll("_", " ")}</strong>
                <span>Launchwright {binding.external_kind.replaceAll("_", " ")} <code>{binding.external_id}</code></span>
              </div>
              <span className="mono">{binding.external_revision ?? "unversioned"}</span>
              <span className="mono">{binding.artifact_sha256 ? binding.artifact_sha256.slice(0, 12) + "…" : binding.local_resource}</span>
              <Button size="compact" className="button secondary compact" disabled={editor.blocked}
                onClick={()=>editor.loadFields(integrationHandoffInput(binding))}>Edit binding {binding.external_id}</Button>
              <button className="plain-icon" type="button" aria-label={"Remove handoff " + binding.external_id}
                disabled={editor.blocked} onClick={() => void editor.send("remove_handoff",binding.id)}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="integration-section" aria-label="Optional renderer catalog">
        <div className="integration-section-heading">
          <div>
            <h3 id="integration-renderers" ref={rendererHeading} tabIndex={-1}>Optional capabilities</h3>
            <span>Remotion and ManimGL are separate opt-in identities. The free base path remains independent.</span>
          </div>
          <Button variant="primary" size="compact" className="button button-primary compact" onClick={() => setShowForm((value) => !value)}>
            {showForm ? "Close form" : "Register descriptor"}
          </Button>
          <Button size="compact" className="button secondary compact" disabled={editor.busy||!!editor.draft.pending}
            onClick={startExtension}>New descriptor</Button>
        </div>

        <div className="extension-capability-strip">
          <span><i className={activeKinds.has("remotion-renderer") ? "gate-on" : "gate-off"} /> Remotion {activeKinds.has("remotion-renderer") ? "enabled" : "closed"}</span>
          <span><i className={activeKinds.has("manim-gl-renderer") ? "gate-on" : "gate-off"} /> ManimGL {activeKinds.has("manim-gl-renderer") ? "enabled" : "closed"}</span>
          <span><i className={activeKinds.has("generative-assets") ? "gate-on" : "gate-off"} /> Generative assets {activeKinds.has("generative-assets") ? "enabled" : "closed"}</span>
        </div>

        {showForm && (
          <div className="extension-editor" role="region" aria-label="Extension descriptor editor">
            <div className="extension-form-grid">
              <label>
                <span className="field-label">Capability</span>
                <select
                  aria-label="Extension capability"
                  value={draft.kind}
                  onChange={(event) => setDraft({ ...draft, kind: event.target.value as ExtensionKind, enabled: false })}
                >
                  {Object.entries(kindLabels).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
                </select>
              </label>
              <label>
                <span className="field-label">Display name</span>
                <input aria-label="Extension display name" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
              </label>
              <label>
                <span className="field-label">Package version</span>
                <input aria-label="Extension version" value={draft.package_version} placeholder="1.0.0" onChange={(event) => setDraft({ ...draft, package_version: event.target.value })} />
              </label>
              <label>
                <span className="field-label">License expression</span>
                <input aria-label="Extension license" value={draft.license} placeholder="MIT" onChange={(event) => setDraft({ ...draft, license: event.target.value })} />
              </label>
              <label className="span-two">
                <span className="field-label">Reviewed source / package locator</span>
                <input aria-label="Extension source" value={draft.source} placeholder="https://…" onChange={(event) => setDraft({ ...draft, source: event.target.value })} />
              </label>
              <label className="span-two">
                <span className="field-label">SHA-256 digest</span>
                <input
                  className="mono"
                  aria-label="Extension digest"
                  value={draft.digest_sha256}
                  placeholder="64 lowercase hex characters"
                  onChange={(event) => setDraft({ ...draft, digest_sha256: event.target.value })}
                />
              </label>
              <label>
                <span className="field-label">Rights state</span>
                <select
                  aria-label="Extension rights state"
                  value={draft.rights_status}
                  onChange={(event) => {
                    const rights = event.target.value as RightsStatus;
                    setDraft({ ...draft, rights_status: rights, enabled: rights === "cleared" ? draft.enabled : false });
                  }}
                >
                  <option value="unknown">Unknown</option>
                  <option value="restricted">Restricted</option>
                  <option value="cleared">Cleared</option>
                </select>
              </label>
              <label className="extension-opt-in">
                <input
                  type="checkbox"
                  checked={draft.enabled}
                  disabled={draft.rights_status !== "cleared"}
                  onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })}
                />
                <span><strong>Explicitly enable</strong><small>Never implied by registration.</small></span>
              </label>
            </div>
            <fieldset className="permission-fieldset">
              <legend>Requested project permissions</legend>
              {(["read_project", "read_assets", "write_artifacts", "network"] as const).map((permission) => (
                <label key={permission}>
                  <input
                    type="checkbox"
                    checked={draft.permissions.includes(permission)}
                    onChange={(event) => setPermission(permission, event.target.checked)}
                  />
                  <span>{permission.replace("_", " ")}</span>
                </label>
              ))}
            </fieldset>
            <div className="extension-editor-footer">
              <span className={validDigest ? "descriptor-valid" : "descriptor-warning"}>
                {validDigest ? "Digest shape valid." : "A reviewed SHA-256 digest is required."}
              </span>
              {extensionProblem&&<span role="status">{extensionProblem}</span>}
              <Button variant="primary" className="button button-primary" disabled={!validDraft} onClick={() => void saveDraft()}>
                Register versioned descriptor
              </Button>
            </div>
          </div>
        )}

        <div className="extension-list">
          {project.extensions.length === 0 ? (
            <div className="integration-empty">
              <Package size={20} />
              <strong>No optional package is trusted yet.</strong>
              <span>Base Motion Canvas, MLT, Blender and Manim Community paths remain available without registering an optional package.</span>
            </div>
          ) : project.extensions.map((extension) => (
            <article className="extension-row" key={extension.id}>
              <div className="extension-main">
                <div className="extension-title-line">
                  <strong>{extension.name}</strong>
                  <span className={"status-pill " + (extension.enabled ? "status-current" : "status-unknown")}>
                    {extension.enabled ? "OPTED IN" : "REGISTERED"}
                  </span>
                </div>
                <span>{kindLabels[extension.kind]}, version {extension.package_version} ({extension.license})</span>
                <code>{extension.digest_sha256.slice(0, 16)}…</code>
              </div>
              <div className="extension-permissions">
                {extension.permissions.length ? extension.permissions.map((permission) => <span key={permission}>{permission}</span>) : <span>no permissions</span>}
              </div>
              <div className="extension-actions">
                <Button size="compact" className="button secondary compact" disabled={editor.blocked}
                  onClick={()=>editor.loadFields(integrationExtensionInput(extension))}>Edit descriptor {extension.name}</Button>
                <Button size="compact"
                  className="button compact"
                  disabled={editor.blocked||!extension.enabled && extension.rights_status !== "cleared"}
                  onClick={() => void editor.send("toggle_extension",extension.id)}
                >
                  {extension.enabled ? <LockKeyhole size={13} /> : <CircleCheck size={13} />}
                  {extension.enabled ? "Disable" : "Enable"}
                </Button>
                <button className="plain-icon" type="button" aria-label={"Remove extension " + extension.name} disabled={editor.blocked}
                  onClick={() => void editor.send("remove_extension",extension.id)}>
                  <Trash2 size={14} />
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section ref={workflowSection} className="integration-section integration-workflow-memory" aria-label="Workflow memory">
        <div className="integration-section-heading">
          <div>
            <h3 id="integration-workflows" ref={workflowHeading} tabIndex={-1}>Workflow memory</h3>
            <span>Recorded workflows and the candidates compiled from them.</span>
          </div>
          <Route size={17} aria-hidden="true" />
        </div>
        <WorkflowWorkspace embedded project={project} onOpenRuntime={openRuntimeFromWorkflows} />
      </section>

      <section className="integration-section compact-integration-note" aria-label="Future capability boundary">
        <CircleDashed size={17} />
        <div>
          <strong>Future profiles stay future.</strong>
          <span>Interactive players and monetization are not presented as shipped capabilities. Generative assets require explicit provenance and rights before any output can become project evidence.</span>
        </div>
      </section>
    </div>
  );
}
