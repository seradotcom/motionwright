import { ArrowLeft } from "./studioIcons";
import type { Ref } from "react";
import { RecipeDraftReview, containRecipeKeyboard } from "./RecipeDraftReview";
import type { useDeliveryRecipeDraft } from "./deliveryRecipeDraft";
import { Button } from "./ui";

type TargetController = ReturnType<typeof useDeliveryRecipeDraft>;
const fields = [
  { key: "target_lufs", label: "Integrated loudness target (LUFS)" },
  { key: "target_true_peak_dbtp", label: "True peak ceiling (dBTP)" },
] as const;

/** Editable delivery intent. The native measurement/QC path owns all verdicts. */
export default function DeliveryAudioTargets({ controller, profileId, revision, blockedReason, onDraftAction, sectionRef, onReturnToMix }: {
  controller: TargetController;
  profileId: string;
  revision: number;
  blockedReason?: string | null;
  sectionRef?: Ref<HTMLElement>;
  onReturnToMix?: () => void;
  onDraftAction: () => void;
}) {
  const id = (field: string) => "delivery-audio-target-" + profileId + "-" + field;
  const hasSaved = fields.some(field => controller.savedValues[field.key] !== "");
  const pending = controller.dirty || controller.awaiting || controller.pending || controller.recoveryBlocked || controller.sourceBehind;
  return <section ref={sectionRef} tabIndex={-1} className="caption-export-panel" aria-label="Delivery audio targets" onKeyDown={containRecipeKeyboard}>
    <header>
      <div><strong>Audio targets</strong></div>
      {(pending || onReturnToMix) && <div className="delivery-audio-target-actions">
        {pending && <span className="status-pill status-unknown">Draft</span>}
        {onReturnToMix && <Button className="button" onClick={onReturnToMix}>
          <ArrowLeft size={14} aria-hidden="true" /> Back to original mix
        </Button>}
      </div>}
    </header>
    <div className="delivery-field-grid">
      {fields.map(field => <label key={field.key} htmlFor={id(field.key)}>
        <span className="field-label">{field.label}</span>
        <input id={id(field.key)} type="text" inputMode="decimal" aria-label={field.label}
          value={controller.values[field.key] ?? ""}
          disabled={controller.locked || controller.sourceBehind}
          aria-invalid={controller.conflicts.includes(field.key)}
          aria-describedby={"delivery-audio-target-help-" + profileId}
          onChange={event => { onDraftAction(); controller.set(field.key, event.target.value); }} />
      </label>)}
    </div>
    <p id={"delivery-audio-target-help-" + profileId} className="production-help">
      Leave a field blank to omit its target. Use up to three decimal places.
    </p>
    <RecipeDraftReview controller={controller} title="Audio targets" revision={revision}
      fields={Object.fromEntries(fields.map(field => [field.key, { label: field.label, controlId: id(field.key) }]))}
      saveLabel="Save audio targets" clearLabel="Clear saved audio targets" hasSavedGroup={hasSaved}
      blockedReason={blockedReason} onDraftAction={onDraftAction} />
  </section>;
}
