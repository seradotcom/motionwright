import { ArrowLeftRight, ChevronRight, CircleHelp } from "lucide-react";
import { useMemo } from "react";
import { inspectVariantImpact, type VariantImpact, type VariantImpactReport } from "./deliveryVariantImpact";
import type { DeliverableProfile, Project } from "./types";
import "./delivery-variant-impact.css";

const LABEL:Record<VariantImpact,string>={
  picture:"Picture and layout",sound:"Narration and mix",
  captions:"Caption files and burn-in",master:"AV mastering",
  editorial:"Editorial metadata",
};

function ImpactComparison({report,label}:{report:VariantImpactReport|null;label:string}) {
  const count=report===null?"Unassessed":
    report.state==="NO_BASELINE"?"No baseline":
    report.state==="UNRESOLVED"?"Needs source review":
    report.count===0?"No field differences":
    report.count===1?"1 changed field":report.count+" changed fields";
  return <details className="variant-impact-set">
    <summary>
      <ChevronRight size={15} aria-hidden="true"/>
      <strong>{label}</strong>
      <span>{count}</span>
    </summary>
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
            <div className="variant-impact-head">
              <span>Authored field</span><span>Baseline → Current</span>
            </div>
            <ul>
              {report.changes.map(change=><li key={change.field}>
                <div className="variant-impact-row">
                  <strong>{change.label}</strong>
                  <div className="variant-impact-values">
                    <span>{change.before}</span>
                    <span className="variant-impact-arrow" aria-label="to">→</span>
                    <span>{change.after}</span>
                  </div>
                </div>
                <p>{change.note}</p>
              </li>)}
            </ul>
          </div>
        </>}
      </>}
      <details className="variant-impact-provenance">
        <summary>Comparison details</summary>
        <dl>
          <div><dt>Revision</dt><dd>r{report.revision}</dd></div>
          <div><dt>Generation</dt><dd><code>{report.generation}</code></dd></div>
          <div><dt>Profile</dt><dd><code>{report.profileId}</code></dd></div>
        </dl>
        <p>{report.sourceNote}</p>
      </details>
    </div>}
  </details>;
}

export default function DeliveryVariantImpactReview({
  project,draft,saved,
}:{
  project:Project;draft:DeliverableProfile;saved:DeliverableProfile|null;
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
      parent:draft.parent_profile_id?build(parent,"parent"):undefined,
    };
  },[project,draft,saved]);
  return <section className="delivery-impact-review" aria-label="Delivery variant impact comparison">
    <header className="delivery-impact-heading">
      <ArrowLeftRight size={17} aria-hidden="true"/>
      <div>
        <h3>Variant change impact</h3>
        <p>Compare profile edits. Verify frames in Render.</p>
      </div>
    </header>
    <div className="delivery-impact-ledger">
      <ImpactComparison label="Current draft vs saved profile" report={comparisons.saved}/>
      {comparisons.parent!==undefined &&
        <ImpactComparison label="Variant vs parent profile" report={comparisons.parent}/>}
    </div>
  </section>;
}
