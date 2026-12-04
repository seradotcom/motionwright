import { useEffect, useRef, useState } from "react";
import type { RetainedPreviewFrame as Frame } from "./previewRecovery";

export default function RetainedPreviewFrame({ frame, currentRevision, confirmed, thumbnail = false }: {
  frame: Frame; currentRevision: number; confirmed: boolean; thumbnail?: boolean;
}) {
  const [image, setImage] = useState<{ id: string; url: string } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const activeId = useRef<string | null>(frame.id);
  activeId.current = frame.id;
  useEffect(() => {
    activeId.current = frame.id;
    const url = URL.createObjectURL(frame.blob);
    setImage({ id: frame.id, url });
    setFailed(null);
    // This component owns this URL exclusively. A native reader's cleanup can
    // never revoke the retained image, and an old decode cannot clear a new one.
    return () => { activeId.current = null; URL.revokeObjectURL(url); };
  }, [frame.id]); // Immutable IDs bind the bytes; readback may clone the Blob.
  const current = image?.id === frame.id ? image : null;
  const windowOrigin = frame.window;
  const previewLabel = windowOrigin ? "Window preview" : "Preview";
  const decoded = current && failed !== frame.id && <img
    className={thumbnail ? "story-frame-image" : "native-frame-image"}
    src={current.url}
    alt={thumbnail ? `Saved ${previewLabel.toLowerCase()} from revision ${frame.sourceRevision}`
      : `Retained ${previewLabel.toLowerCase()} from revision ${frame.sourceRevision} · frame ${frame.frameIndex + 1} of ${frame.frameCount} · not current`}
    loading={thumbnail ? "lazy" : undefined}
    draggable={false}
    onLoad={event => {
      if (activeId.current !== frame.id) return;
      if (event.currentTarget.naturalWidth !== frame.pixelWidth || event.currentTarget.naturalHeight !== frame.pixelHeight) setFailed(frame.id);
    }}
    onError={() => { if (activeId.current === frame.id) setFailed(frame.id); }} />;
  if (thumbnail) return <div className="story-frame-preview">
    {decoded}
    {decoded && <span className="story-frame-source">{previewLabel} · r{frame.sourceRevision}</span>}
    {failed === frame.id && <span className="story-frame-source">Preview unavailable</span>}
  </div>;

  return <div className="native-frame-stage" role="region" aria-label="Retained historical preview">
    {decoded}
    {failed === frame.id && <div className="native-frame-error" role="alert">
      <strong>The retained preview could not be decoded</strong>
      <span>Its stored copy was preserved. Read recovery again or inspect the original render in Deliver.</span>
    </div>}
    <div className="native-frame-held" role="status">
      HISTORICAL {previewLabel.toUpperCase()} · NOT CURRENT · source r{windowOrigin?.originalRevision ?? frame.sourceRevision} · project r{currentRevision}
    </div>
    <div className="native-frame-caption">
      {windowOrigin ? <>
        <span>Source frame {windowOrigin.sourceStartFrame + frame.frameIndex} · segment frame {windowOrigin.segmentStartFrame + frame.frameIndex}</span>
        <span>Local PNG {frame.frameIndex} / {frame.frameCount} selected · {windowOrigin.scale} raster {frame.pixelWidth} × {frame.pixelHeight} · {windowOrigin.frameRateNum}/{windowOrigin.frameRateDen} fps</span>
      </> : <span>Previously decoded PNG · frame {frame.frameIndex + 1} / {frame.frameCount}</span>}
      <span>{confirmed ? "Local recovery copy verified · no current render authority" : "Memory copy · recovery not yet confirmed"}</span>
    </div>
  </div>;
}
