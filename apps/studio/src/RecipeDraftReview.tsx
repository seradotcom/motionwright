import { ChevronRight, Save, Trash2 } from "./studioIcons";
import { useRef, type KeyboardEvent, type Ref } from "react";
import type { Project } from "./types";
import { recipeHasWork, type useDeliveryRecipeDraft } from "./deliveryRecipeDraft";

type RecipeDraftController = ReturnType<typeof useDeliveryRecipeDraft>;
export type RecipeFieldDescription = { label: string; controlId?: string };

/** Keep Space's native control action from also starting Studio playback. */
export function containRecipeKeyboard(event: KeyboardEvent<HTMLElement>) {
  if (event.key === " " && event.target instanceof HTMLElement
      && event.target.closest("button, input, textarea, select, summary, audio, video")) event.stopPropagation();
}

/** Shared review of local inputs. Only the existing commit path changes a recipe. */
export function RecipeDraftReview({
  controller, title, revision, fields, saveLabel, clearLabel, hasSavedGroup, blockedReason, onDraftAction,
  saveButtonRef, onOriginalSaved,
}: {
  controller: RecipeDraftController;
  title: string;
  revision: number;
  fields: Record<string, RecipeFieldDescription>;
  saveLabel: string;
  clearLabel: string;
  hasSavedGroup: boolean;
  blockedReason?: string | null;
  onDraftAction?: () => void;
  saveButtonRef?: Ref<HTMLButtonElement>;
  onOriginalSaved?: (receipt: Project, launcher: HTMLButtonElement) => void;
}) {
  const review = useRef<HTMLElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const saving = useRef(false);
  const label = (field: string) => fields[field]?.label ?? field.replaceAll("_", " ");
  const afterAction = (action: () => void, field?: string) => {
    onDraftAction?.();
    action();
    requestAnimationFrame(() => {
      if (!review.current?.isConnected) return;
      const controlId = field ? fields[field]?.controlId : undefined;
      const control = controlId ? document.getElementById(controlId) : null;
      if (control && !(control as HTMLInputElement).disabled) control.focus();
      else status.current?.focus();
    });
  };
  const missingControls = Object.keys(controller.edits).filter(field => !fields[field]?.controlId
    && !controller.conflicts.includes(field));
  const pendingControls = Object.keys(controller.edits).filter(field => fields[field]?.controlId
    && !controller.conflicts.includes(field));
  const cannotSave = !controller.canSave || Boolean(blockedReason);
  const save = async (launcher: HTMLButtonElement) => {
    if (cannotSave || saving.current) return;
    saving.current = true;
    onDraftAction?.();
    try {
      const receipt = await controller.save();
      if (receipt && document.activeElement === launcher) onOriginalSaved?.(receipt, launcher);
    } finally { saving.current = false; }
  };
  const cannotReplace = controller.dirty || controller.awaiting || controller.pending
    || controller.recoveryBlocked || controller.sourceBehind;
  const showValue = (value: string | undefined) => value === "" || value === undefined ? "Not set" : value;
  const downloadInput = <button type="button" className="button" onClick={() => afterAction(controller.download)}>
    Download {title.toLowerCase()} author input
  </button>;
  const comparison = (field: string) => <div className="portable-plan"
    style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 150px), 1fr))" }}>
    {([
      ["Before", controller.edits[field]?.base],
      ["Saved now", controller.savedValues[field]],
      ["My draft", controller.edits[field]?.value],
    ] as const).map(([heading, value]) => <div key={heading}>
      <span>{heading}</span>
      <p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 12 }}>{showValue(value)}</p>
    </div>)}
  </div>;
  return <section className="recipe-draft-review" ref={review} aria-label={title + " draft review"} onKeyDown={containRecipeKeyboard}>
    <p ref={status} tabIndex={-1} role="status"
      className={"production-help" + (cannotReplace || controller.notSent ? "" : " recipe-saved-status")}>
      {controller.pending ? "Save requested; waiting for the project service. You may continue editing recipe inputs."
        : controller.unconfirmed ? "The recipe save result is unconfirmed. Matching saved values cannot acknowledge its original request; your input is retained."
        : controller.notSent ? "The recipe request was not sent. Confirm the recovery copy before an explicit save."
        : controller.dirty ? Object.keys(controller.edits).length + " recipe field(s) have pending input."
        : "Showing saved recipe values at revision r" + revision + "."}
    </p>
    {controller.locked && <p className="portable-message error">The project content lock blocks recipe changes.</p>}
    {controller.sourceBehind && <p className="portable-message error">This draft was edited against a newer project revision. Reopen the current saved project before changing or saving these inputs.</p>}
    {blockedReason && <p className="production-help">{blockedReason}</p>}
    {controller.error && <p className="portable-message error" role="alert">{controller.error}</p>}
    {controller.message && <p className="production-help" role="status">{controller.message}</p>}
    {controller.recoveryBlocked && <div className="portable-operation-copy">
      <p className="production-help">Saving requires a recovery copy and writer pointer that can both be read back. Keep editing here or download the current author input while storage is unavailable.</p>
      <button type="button" className="button" disabled={controller.pending}
        onClick={() => afterAction(controller.retryBackup)}>Retry {title.toLowerCase()} recovery copy</button>
    </div>}
    {controller.unreadableCopy && <div className="portable-operation-copy">
      <p className="production-help">The unreadable copy is retained. Saving and replacing this draft are blocked until you explicitly discard that copy; new input stays in this window.</p>
      <button type="button" className="button" disabled={controller.pending}
        onClick={() => afterAction(controller.discardUnreadableCopy)}>
        Discard unreadable {title.toLowerCase()} copy
      </button>
    </div>}
    {controller.unconfirmed && <section aria-label={title + " unconfirmed save"}>
      <p className="production-help">No request will be replayed. Read this exact saved project and its revision history, then explicitly retain the earlier attempt before creating a separate intent.</p>
      <button type="button" className="button" disabled={controller.pending || controller.reviewing}
        onClick={() => { onDraftAction?.(); void controller.readOutcome(); }}>
        {controller.reviewing ? "Reading saved recipe and history…" : "Read saved recipe and history"}
      </button>
      {controller.review && <div role="status" className="portable-operation-copy">
        <p>Read saved revision r{controller.review.project.revision} and {controller.review.events.length} contiguous change(s).
          {controller.review.matchingValueRevisions.length > 0
            ? " Matching recipe values appear at r" + controller.review.matchingValueRevisions.join(", r") + ". They do not identify the author of this request."
            : " No matching recipe values occur in this history range."}</p>
        <button type="button" className="button" disabled={controller.pending || controller.recoveryBlocked}
          onClick={() => afterAction(controller.continueAfterReview)}>Keep earlier recipe attempt and continue editing</button>
      </div>}
      <p className="production-help">If the saved project changed, reload it and read the history again. The uncertain comparison stays in recovery; reading or continuing never writes the project.</p>
    </section>}
    {controller.conflicts.length > 0 && <section aria-label={title + " conflicts"}>
      <p className="production-help">The saved project changed these fields. Choose each value before saving; resolving a conflict does not save it.</p>
      {controller.conflicts.map(field => <div key={field} aria-label={label(field) + " conflict"} role="group">
        <strong>{label(field)}</strong>
        {comparison(field)}
        <div className="delivery-editor-actions">
          <button type="button" className="button" disabled={controller.pending || controller.sourceBehind || controller.unconfirmed || controller.recoveryBlocked}
            onClick={() => afterAction(() => controller.resolve(field, "saved"), field)}>
            Keep saved {label(field)}
          </button>
          <button type="button" className="button" disabled={controller.pending || controller.sourceBehind || controller.unconfirmed || controller.recoveryBlocked}
            onClick={() => afterAction(() => controller.resolve(field, "draft"), field)}>
            Keep my draft {label(field)}
          </button>
        </div>
      </div>)}
    </section>}
    {missingControls.length > 0 && <section aria-label={title + " inputs outside the current view"}>
      <p className="production-help">These pending fields are outside the current scene selection or refer to a removed source. They are retained until you explicitly discard them.</p>
      {missingControls.map(field => <div key={field}>
        <strong>{label(field)}</strong>
        {comparison(field)}
        <button type="button" className="button" disabled={controller.pending || controller.sourceBehind || controller.unconfirmed || controller.recoveryBlocked}
          onClick={() => afterAction(() => controller.resolve(field, "saved"))}>
          Discard pending {label(field)}
        </button>
      </div>)}
    </section>}
    {pendingControls.length > 0 && <details aria-label={title + " pending fields"}>
      <summary>Review pending fields ({pendingControls.length})</summary>
      {pendingControls.map(field => <div key={field}>
        <strong>{label(field)}</strong>
        {comparison(field)}
        <button type="button" className="button" disabled={controller.pending || controller.sourceBehind || controller.unconfirmed || controller.recoveryBlocked}
          onClick={() => afterAction(() => controller.resolve(field, "saved"), field)}>
          Keep saved {label(field)}
        </button>
      </div>)}
    </details>}
    <div className="delivery-editor-actions">
      <button ref={saveButtonRef} type="button" className="button button-primary"
        disabled={cannotSave && !onOriginalSaved} aria-disabled={onOriginalSaved ? cannotSave : undefined}
        onClick={event => void save(event.currentTarget)}><Save size={14} aria-hidden="true" />
        {controller.pending ? "Saving recipe…" : saveLabel}
      </button>
      <button type="button" className="button"
        disabled={!hasSavedGroup || cannotReplace || controller.locked || Boolean(blockedReason)}
        onClick={() => afterAction(controller.clearGroup)}><Trash2 size={14} aria-hidden="true" />{clearLabel}</button>
      {cannotReplace && downloadInput}
    </div>
    <details className="delivery-recovery" aria-label={title + " recovery copies"}>
      <summary><ChevronRight size={14} aria-hidden="true" />{controller.copies.length > 0 ? "Recovery copies (" + controller.copies.length + ")" : "Draft recovery"}</summary>
      <p className="production-help">Recover a draft from another editing window. Copies are kept on this device.</p>
      <div className="delivery-editor-actions">
        <button type="button" className="button" onClick={controller.refreshCopies}>Refresh {title.toLowerCase()} copies</button>
        {!cannotReplace && downloadInput}
      </div>
      <p className="sr-only" role="status" aria-label={title + " copy refresh status"}>
        {controller.copyRefresh && <span key={controller.copyRefresh.sequence}>{controller.copyRefresh.text}</span>}
      </p>
      {controller.copyReadError ? (
        <p className="portable-message error" role="alert">
          {controller.copyReadError}
          {controller.copies.length > 0 && " Previously listed copies may be out of date."}
        </p>
      ) : controller.limited ? (
        <p className="production-help">Showing the first 64 scoped copies. Discard a copy and refresh to see the remaining results.</p>
      ) : controller.copies.length === 0 && (
        <p className="production-help">No separate copy is currently listed.</p>
      )}
      {controller.copies.map((copy, index) => <div key={copy.key} className="portable-operation"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 180px), 1fr))" }}>
        <div className="portable-operation-copy">
          <strong>Copy {index + 1}</strong>
          <span>{copy.state && !recipeHasWork(copy.state) ? "Saved draft with no pending fields"
            : copy.readable ? "r" + copy.revision + " (" + copy.fields + " pending fields)" : "Unreadable copy. Original bytes retained."}</span>
        </div>
        <div className="delivery-editor-actions">
          <button type="button" className="button" disabled={!copy.state || !recipeHasWork(copy.state) || cannotReplace}
            onClick={() => afterAction(() => controller.recoverCopy(copy.key))}>Recover {title.toLowerCase()} copy {index + 1}</button>
          <button type="button" className="button" disabled={controller.pending}
            onClick={() => afterAction(() => controller.discardCopy(copy.key))}>Discard {title.toLowerCase()} copy {index + 1}</button>
        </div>
      </div>)}
    </details>
  </section>;
}
