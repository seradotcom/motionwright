import { Maximize2 } from "./studioIcons";
import { useState } from "react";
import { ExpandedStudyDialog } from "./ExpandedStudy";
import type { CaptureSourceRecord } from "./captureSource";
import type { Project } from "./types";
import { useCaptureSourceImages } from "./useCaptureSourceImages";
import "./capture-evidence-workspace.css";

export function CaptureImageDialog({ capture, original, error, onRetry, onClose }: {
  capture: CaptureSourceRecord;
  original?: { url: string; sha256: string };
  error?: string | null;
  onRetry?: () => void;
  onClose: () => void;
}) {
  return <ExpandedStudyDialog heading={"Original capture at r" + capture.source_revision}
    description={capture.viewport_width + " × " + capture.viewport_height + " pixels"} onClose={onClose}>
    {original ? <img className="capture-expanded-image" src={original.url}
      alt={"Redacted Studio capture at revision " + capture.source_revision}
      width={capture.viewport_width} height={capture.viewport_height} />
      : error ? <div className="capture-image-error">
        <p role="alert">{error}</p>
        {onRetry && <button type="button" className="secondary-button" onClick={onRetry}>Retry original</button>}
      </div> : <p role="status">Checking the saved PNG…</p>}
  </ExpandedStudyDialog>;
}

export default function RegisteredCapturePreview({ project, capture }: {
  project: Project;
  capture: CaptureSourceRecord;
}) {
  const [open, setOpen] = useState(false);
  const source = useCaptureSourceImages(project, null, open ? [capture.id] : []);
  return <>
    <button type="button" className="secondary-button" onClick={() => setOpen(true)}>
      <Maximize2 size={15} aria-hidden="true" /> Open original PNG
    </button>
    {open && <CaptureImageDialog capture={capture} original={source.originals[capture.id]}
      error={source.error} onRetry={source.retry} onClose={() => setOpen(false)} />}
  </>;
}
