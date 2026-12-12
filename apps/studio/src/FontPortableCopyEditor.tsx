import "./font-portable-copy.css";
import { useId, useLayoutEffect, useRef } from "react";
import { revealDeliverySection } from "./deliveryNavigation";
import type { Change, Project } from "./types";
import { fontCopyCandidates, fontCopyHasClearedRights, fontCopyRightsRequired, prepareFontCopyChange, savedFontCopyRaw, type FontCopyRaw } from "./fontPortableCopyDraft";
import { BrandDraftFeedback, useBrandAuthoringDraft } from "./useBrandAuthoringDraft";
import { Button, DisclosureChevron } from "./ui";

const reviewCopyEn = {
  title: "Review original font",
  shared: "These files share the same original.",
  missing: "The original changed. Check the export requirements again.",
  edit: (file: string) => "Edit declaration for " + file,
  back: "Back to export",
};

export default function FontPortableCopyEditor({ project, commit, busy, desktopMode, reviewRequest, onBackToExport }: {
  project: Project; commit: (change: Change) => Promise<Project>; busy: boolean; desktopMode: boolean;
  reviewRequest?: { digest: string }; onBackToExport?: () => void;
}) {
  const originalField = useRef<HTMLSelectElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const reviewHeadingId = useId();
  useLayoutEffect(() => {
    if (reviewRequest && reviewHeading.current) revealDeliverySection(reviewHeading.current);
  }, [reviewRequest]);
  const editor = useBrandAuthoringDraft(project, "font-copy", commit, busy || !desktopMode);
  const raw = editor.draft.raw as FontCopyRaw;
  const sources = fontCopyCandidates(project);
  const reviewSources = reviewRequest ? sources.filter(asset => asset.content_sha256 === reviewRequest.digest) : [];
  const saved = project.production_design?.font_portable_copies ?? [];
  const hasSource = sources.some(asset => asset.id === raw.assetId);
  const needsUseRights = hasSource && raw.permission === "allowed" && !fontCopyHasClearedRights(project, raw.assetId);
  const patch = (value: Partial<Omit<FontCopyRaw, "kind">>) => editor.edit(current => {
    if (current.kind !== "font-copy") throw new Error("The selected font editor changed.");
    return { ...current, confirmed: false, ...value };
  });
  const choose = (assetId: string) => editor.edit(() => savedFontCopyRaw(project, assetId));
  let invalid: string | null = null;
  try { prepareFontCopyChange(project, raw); }
  catch (reason) { invalid = reason instanceof Error ? reason.message : String(reason); }
  return <section className="font-copy-editor" aria-label="Portable font copy declarations">
    <header className="font-copy-heading">
      <h3>Original font copies</h3>
      <p>Choose which imported fonts can travel with this project.</p>
    </header>
    {!desktopMode && <p className="portable-runtime-note">Open the original project in Desktop to save declarations.</p>}
    {reviewRequest && <section className="font-copy-review" aria-labelledby={reviewHeadingId}>
      <h4 ref={reviewHeading} id={reviewHeadingId} tabIndex={-1}>{reviewCopyEn.title}</h4>
      {reviewSources.length > 1 && <p>{reviewCopyEn.shared}</p>}
      {reviewSources.length ? <ul>{reviewSources.map(asset => <li key={asset.id}>
        <Button className="button" aria-label={reviewCopyEn.edit(asset.name)} disabled={editor.working}
          onClick={() => {
            if (raw.assetId !== asset.id) choose(asset.id);
            if (originalField.current) revealDeliverySection(originalField.current);
          }}>{asset.name}</Button>
      </li>)}</ul> : <p>{reviewCopyEn.missing}</p>}
      <Button size="compact" className="button compact" onClick={onBackToExport}>{reviewCopyEn.back}</Button>
    </section>}
    <BrandDraftFeedback editor={editor} project={project} compactRecovery />
    {!sources.length && <p className="portable-runtime-note">Import a font in Assets to start. Record cleared use rights in Visual language to allow its copy.</p>}
    {(sources.length > 0 || raw.assetId) && <div className="font-copy-fields">
      <label className="production-field"><span>Original portable font</span>
        <select ref={originalField} value={raw.assetId} disabled={editor.working}
          onChange={event => choose(event.target.value)}>
          <option value="">Choose an imported font</option>
          {raw.assetId && !hasSource && <option value={raw.assetId}>Retained unavailable original</option>}
          {sources.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
        </select>
      </label>
      {raw.assetId && <>
        <label className="production-field"><span>Portable font copy permission</span>
          <select value={raw.permission} disabled={editor.working}
            onChange={event => patch({ permission: event.target.value as FontCopyRaw["permission"] })}>
            <option value="">Choose permission</option>
            <option value="allowed">Allowed by the recorded source terms</option>
            <option value="prohibited">Prohibited</option>
          </select>
        </label>
        <label className="production-field"><span>Font original origin</span>
          <input value={raw.origin} disabled={editor.working}
            onChange={event => patch({ origin: event.target.value })}/></label>
        <label className="production-field"><span>Font copy license or terms</span>
          <input value={raw.license} disabled={editor.working}
            onChange={event => patch({ license: event.target.value })}/></label>
        <label className="production-field font-copy-wide"><span>Font copy note</span>
          <textarea rows={2} value={raw.note} disabled={editor.working}
            onChange={event => patch({ note: event.target.value })}/></label>
      </>}
    </div>}
    {raw.assetId && <div className="font-copy-submit">
      {raw.contentSha256 && <details className="font-copy-details">
        <summary><DisclosureChevron />Original SHA-256</summary>
        <code>{raw.contentSha256}</code>
      </details>}
      {needsUseRights && <p className="font-copy-validation" role="status">{fontCopyRightsRequired}</p>}
      <label className="font-copy-confirmation"><input type="checkbox" checked={raw.confirmed} disabled={editor.working}
        onChange={event => patch({ confirmed: event.target.checked })} /> I confirm this font-copy declaration for these original bytes</label>
      {invalid && (raw.confirmed || !hasSource) && (!needsUseRights || invalid !== fontCopyRightsRequired) &&
        <p className="font-copy-validation" role="status">{invalid}</p>}
      <Button variant="primary" className="button button-primary" disabled={editor.blocked || !!invalid}
        onClick={() => void editor.submit("font-copy")}>Save font copy declaration</Button>
    </div>}
    {(sources.length > 0 || saved.length > 0) && <section className="font-copy-records" aria-label="Saved font copy declarations">
      <header>
        <h4>Saved declarations</h4>
        {saved.length > 0 && <span>Revision {project.revision}</span>}
      </header>
      {!saved.length && <p>No font-copy declarations saved.</p>}
      {saved.map(copy => {
        const asset = project.assets.find(value => value.id === copy.asset_id);
        const current = asset?.content_sha256 === copy.content_sha256;
        const needsRights = current && copy.permission === "allowed" && !fontCopyHasClearedRights(project, copy.asset_id);
        const status = !current ? "Earlier original" : needsRights ? "Use rights needed"
          : copy.permission === "allowed" ? "Copy allowed" : "Copy prohibited";
        return <div className="font-copy-record" key={copy.asset_id}>
          <header>
            <strong>{asset?.name ?? "Detached original font"}</strong>
            <span className={!current || needsRights ? "font-copy-validation"
              : copy.permission === "allowed" ? "copy-allowed" : "copy-prohibited"}>
              {status}
            </span>
          </header>
          <details className="font-copy-details">
            <summary><DisclosureChevron />Source details</summary>
            <dl>
              {(!current || needsRights) && <div><dt>Recorded permission</dt>
                <dd>{copy.permission === "allowed" ? "Copy allowed" : "Copy prohibited"}</dd>
              </div>}
              <div><dt>Origin</dt><dd>{copy.origin || "Not recorded"}</dd></div>
              <div><dt>License or terms</dt><dd>{copy.license || "Not recorded"}</dd></div>
              {copy.note && <div><dt>Note</dt><dd>{copy.note}</dd></div>}
              <div><dt>Original SHA-256</dt><dd><code>{copy.content_sha256}</code></dd></div>
            </dl>
          </details>
          {!current && <p className="portable-runtime-note">Recorded for earlier source bytes.</p>}
          {needsRights && !(needsUseRights && raw.assetId === copy.asset_id) &&
            <p className="portable-runtime-note">Record cleared use rights in Visual language to include this font.</p>}
          <div className="font-copy-record-actions">
            {current && <Button size="compact" className="button compact" disabled={editor.working}
              onClick={() => { choose(copy.asset_id); originalField.current?.focus(); }}>Edit font declaration</Button>}
            <Button size="compact" className="button compact" disabled={editor.blocked}
              onClick={() => void editor.submit({ removeFont: copy.asset_id })}>Remove font declaration</Button>
          </div>
        </div>;
      })}
    </section>}
    <details className="font-copy-details font-copy-requirements">
      <summary><DisclosureChevron />Copy requirements</summary>
      <p>An allowed copy needs cleared use rights in Visual language. Studio checks the original bytes and redistribution restrictions before export.</p>
      <p>Removing an allowed declaration blocks copying. A saved declaration does not verify a license or approve publication.</p>
    </details>
  </section>;
}
