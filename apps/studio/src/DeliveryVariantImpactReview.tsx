import { ChevronRight, CircleHelp } from "./studioIcons";
import { useMemo } from "react";
import { inspectVariantImpact, type VariantBaseline, type VariantCutOrder, type VariantImpact, type VariantImpactReport } from "./deliveryVariantImpact";
import type { DeliverableProfile, Project } from "./types";
import "./delivery-variant-impact.css";
import { Button } from "./ui";

const LABEL:Record<VariantImpact,string>={
  picture:"Picture and layout",sound:"Narration and mix",
  captions:"Caption files and burn-in",master:"AV mastering",
  editorial:"Editorial metadata",
};

const variantComparisonCopyEn = {
  saved: { heading: "Current draft vs saved profile", before: "Saved profile", after: "Draft" },
  parent: { heading: "Variant vs parent profile", before: "Parent profile", after: "Variant" },
  missingProfile: "Unavailable",
  unnamedProfile: "Unnamed profile",
  addedScenes: "Added scenes",
  removedScenes: "Removed scenes",
  reordered: "Retained scenes change order",
  fullOrder: "Full scene order",
  moreScenes: (count: number) => "+" + count + " more",
  emptyOrder: "No source scenes",
  sceneCount: (count: number, total: number) => count + " of " + total + " source scenes",
  baselineId: "Baseline profile ID",
  sourceRevision: "Recorded source revision",
  recordedAt: (revision: number) => "Recorded source r" + revision,
  currentProjectAt: (revision: number) => "Current project r" + revision,
  back: "Back to profile changes",
} as const;

function SceneOrder({ order, labels }: {
  order: VariantCutOrder;
  labels: typeof variantComparisonCopyEn[VariantBaseline];
}) {
  const beforeIds = new Set(order.before.map(scene => scene.id));
  const afterIds = new Set(order.after.map(scene => scene.id));
  const added = order.after.filter(scene => !beforeIds.has(scene.id));
  const removed = order.before.filter(scene => !afterIds.has(scene.id));
  const retainedBefore = order.before.filter(scene => afterIds.has(scene.id));
  const reordered = order.after.filter(scene => beforeIds.has(scene.id))
    .some((scene, index) => scene.id !== retainedBefore[index]?.id);
  return <div className="variant-impact-cut">
    {(added.length > 0 || removed.length > 0 || reordered) && <div className="variant-impact-cut-summary">
      {([[variantComparisonCopyEn.addedScenes, added], [variantComparisonCopyEn.removedScenes, removed]] as const)
        .map(([label, scenes]) => scenes.length > 0 && <div key={label}>
          <strong>{label}</strong>
          <ul>{scenes.slice(0, 3).map((scene, index) => <li key={scene.id + index}><bdi>{scene.name}</bdi></li>)}
            {scenes.length > 3 && <li>{variantComparisonCopyEn.moreScenes(scenes.length - 3)}</li>}</ul>
        </div>)}
      {reordered && <strong>{variantComparisonCopyEn.reordered}</strong>}
    </div>}
    <details className="variant-impact-order">
      <summary><ChevronRight size={14} aria-hidden="true" />{variantComparisonCopyEn.fullOrder}</summary>
      <div className="variant-impact-values">
        {([[labels.before, order.before], [labels.after, order.after]] as const).map(([label, scenes]) => <div key={label}>
          <strong>{label}</strong>
          {scenes.length ? <ol>{scenes.map((scene, index) => <li key={scene.id + index}><bdi>{scene.name}</bdi></li>)}</ol>
            : <p>{variantComparisonCopyEn.emptyOrder}</p>}
        </div>)}
      </div>
    </details>
  </div>;
}

function ImpactComparison({ report, basis, profile, kind, onBack }: {
  report: VariantImpactReport | null;
  basis: DeliverableProfile | null;
  profile: DeliverableProfile;
  kind: VariantBaseline;
  onBack?: () => void;
}) {
  const labels = variantComparisonCopyEn[kind];
  const count=report===null?"Unassessed":
    report.state==="NO_BASELINE"?"No baseline":
    report.state==="UNRESOLVED"?"Needs source review":
    report.count===0?"No field differences":
    report.count===1?"1 changed field":report.count+" changed fields";
  return <details className="variant-impact-set" data-variant-basis={kind}>
    <summary>
      <ChevronRight size={15} aria-hidden="true"/>
      <strong>{labels.heading}</strong>
      <span>{count}</span>
    </summary>
    <dl className="variant-impact-sources">
      <div>
        <dt>{labels.before}</dt><dd><bdi>{basis?.name || variantComparisonCopyEn.missingProfile}</bdi></dd>
        {kind === "parent" && basis && report && <dd className="variant-impact-source-revision">
          {variantComparisonCopyEn.currentProjectAt(report.revision)}
        </dd>}
      </div>
      <div>
        <dt>{labels.after}</dt><dd><bdi>{profile.name || variantComparisonCopyEn.unnamedProfile}</bdi></dd>
        {kind === "parent" && profile.source_revision !== null && <dd className="variant-impact-source-revision">
          {variantComparisonCopyEn.recordedAt(profile.source_revision)}
        </dd>}
      </div>
    </dl>
    {onBack && <Button size="compact" className="button compact delivery-impact-return" onClick={onBack}>
      {variantComparisonCopyEn.back}
    </Button>}
    {report===null ? <div className="variant-impact-inner" role="status">
      Studio couldn’t compare these profile fields.
    </div> : <div className="variant-impact-inner">
      {report.issues.length>0 && <div className="variant-impact-issues">
        <strong><CircleHelp size={14} aria-hidden="true"/> Unresolved provenance</strong>
        <ul>{report.issues.map(item=><li key={item}>{item}</li>)}</ul>
      </div>}
      {!report.baselineId && <p className="variant-impact-empty">
        Choose a saved profile or an existing parent to compare these fields.
      </p>}
      {report.baselineId && <>
        {report.changes.length===0 ? <p className="variant-impact-empty">
          The compared profile fields match.
        </p> : <>
          {report.impactedStages.length>0 && <div className="variant-impact-scope">
            <strong>Stages to review</strong>
            <ul aria-label="Stages to review">
              {report.impactedStages.map(stage=><li key={stage}>{LABEL[stage]}</li>)}
            </ul>
          </div>}
          <div className="variant-impact-diff">
            <ul>
              {report.changes.map(change=><li key={change.field}>
                <div className="variant-impact-row">
                  <strong>{change.label}</strong>
                  <dl className="variant-impact-values">
                    <div><dt>{labels.before}</dt><dd>{change.cutOrder
                      ? variantComparisonCopyEn.sceneCount(change.cutOrder.before.length, change.cutOrder.total) : change.before}</dd></div>
                    <div><dt>{labels.after}</dt><dd>{change.cutOrder
                      ? variantComparisonCopyEn.sceneCount(change.cutOrder.after.length, change.cutOrder.total) : change.after}</dd></div>
                  </dl>
                </div>
                {change.cutOrder && <SceneOrder order={change.cutOrder} labels={labels} />}
                <p>{change.note}</p>
              </li>)}
            </ul>
          </div>
        </>}
      </>}
      <details className="variant-impact-provenance">
        <summary><ChevronRight size={14} aria-hidden="true" /> Comparison details</summary>
        <dl>
          <div><dt>Revision</dt><dd>r{report.revision}</dd></div>
          <div><dt>Generation</dt><dd><code>{report.generation}</code></dd></div>
          <div><dt>Profile</dt><dd><code>{report.profileId}</code></dd></div>
          {report.baselineId && <div><dt>{variantComparisonCopyEn.baselineId}</dt><dd><code>{report.baselineId}</code></dd></div>}
          {kind === "parent" && profile.source_revision !== null &&
            <div><dt>{variantComparisonCopyEn.sourceRevision}</dt><dd>r{profile.source_revision}</dd></div>}
        </dl>
        <p>{report.sourceNote}</p>
      </details>
    </div>}
  </details>;
}

export default function DeliveryVariantImpactReview({
  project,draft,saved,returnBasis,onBack,
}:{
  project:Project;draft:DeliverableProfile;saved:DeliverableProfile|null;
  returnBasis?: VariantBaseline;
  onBack?: () => void;
}) {
  const comparisons=useMemo(()=>{
    const parent=draft.parent_profile_id
      ?project.deliverables.find(p=>p.id===draft.parent_profile_id)??null:null;
    const build=(base:DeliverableProfile|null,kind:"saved"|"parent")=>{
      try{return inspectVariantImpact(project,draft,base,kind);}
      catch{return null;}
    };
    return {
      saved:build(saved,"saved"),
      parent:draft.parent_profile_id?{ basis: parent, report: build(parent,"parent") }:undefined,
    };
  },[project,draft,saved]);
  return <section id="delivery-variant-impact" className="delivery-impact-review" tabIndex={-1} aria-labelledby="delivery-variant-impact-title">
    <header className="delivery-impact-heading">
      <div>
        <h3 id="delivery-variant-impact-title">Profile comparison</h3>
        <p>Compare profile settings. Verify frames in Render.</p>
      </div>
    </header>
    <div className="delivery-impact-ledger">
      <ImpactComparison kind="saved" report={comparisons.saved} basis={saved} profile={draft}
        onBack={returnBasis === "saved" ? onBack : undefined}/>
      {comparisons.parent!==undefined &&
        <ImpactComparison kind="parent" {...comparisons.parent} profile={draft}
          onBack={returnBasis === "parent" ? onBack : undefined}/>}
    </div>
  </section>;
}
