import { useEffect, useRef, useState, type ReactNode } from "react";
import { assetPosterSupported, readAssetPosterSource } from "./assetPreview";
import type { Asset, Project } from "./types";

function reduceFrame(frame: CanvasImageSource, width: number, height: number): Promise<Blob | null> {
  if (!width || !height || width * height > 16 * 1024 * 1024) return Promise.resolve(null);
  const scale = Math.min(1, 320 / width, 180 / height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) return Promise.resolve(null);
  context.drawImage(frame, 0, 0, canvas.width, canvas.height);
  return new Promise(resolve => canvas.toBlob(resolve, "image/webp", 0.86));
}

async function decodeVideoPoster(bytes: Blob) {
  const video = document.createElement("video");
  const url = URL.createObjectURL(bytes);
  let timeout: number | undefined;
  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error("The first video frame is unavailable."));
      timeout = window.setTimeout(() => reject(new Error("The first video frame took too long.")), 2500);
      video.src = url;
    });
    return await reduceFrame(video, video.videoWidth, video.videoHeight);
  } finally {
    window.clearTimeout(timeout);
    video.onloadeddata = video.onerror = null;
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

async function loadPoster(project: Project, asset: Asset) {
  const bytes = await readAssetPosterSource(project, asset);
  if (bytes.type === "video/mp4") return decodeVideoPoster(bytes);
  const bitmap = await createImageBitmap(bytes);
  try {
    return await reduceFrame(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

type PosterJob = { users: number; result: Promise<Blob | null> };

class MediaPosterQueue {
  private previous = Promise.resolve<unknown>(null);
  private jobs = new Map<string, PosterJob>();

  acquire(key: string, project: Project, asset: Asset) {
    let job = this.jobs.get(key);
    if (!job) {
      const queued: PosterJob = { users: 0, result: Promise.resolve(null) };
      queued.result = this.previous.then(() => queued.users > 0 ? loadPoster(project, asset) : null)
        .catch(() => null).then(value => {
          if (!value && this.jobs.get(key) === queued) this.jobs.delete(key);
          return value;
        });
      job = queued;
      this.previous = job.result;
    }
    this.jobs.delete(key);
    this.jobs.set(key, job);
    if (this.jobs.size > 32) {
      const earliest = this.jobs.keys().next().value;
      if (earliest !== undefined) this.jobs.delete(earliest);
    }
    job.users += 1;
    return { result: job.result, release: () => { job.users -= 1; } };
  }
}

const posterQueue = new MediaPosterQueue();

export default function MediaPoster({ asset, project, enabled, className, children }: {
  asset: Asset;
  project: Project;
  enabled: boolean;
  className: string;
  children?: ReactNode;
}) {
  const host = useRef<HTMLSpanElement>(null);
  const [poster, setPoster] = useState<{ key: string; url: string } | null>(null);
  const key = JSON.stringify([project.id, project.generation, project.active_branch, project.revision, asset.id, asset.content_sha256, asset.media_type]);
  useEffect(() => {
    if (!enabled || !assetPosterSupported(asset) || !host.current) return;
    let disposed = false;
    let url: string | undefined;
    let release: (() => void) | undefined;
    const load = () => {
      const acquired = posterQueue.acquire(key, project, asset);
      release = acquired.release;
      void acquired.result.then(value => {
        if (disposed || !value) return;
        url = URL.createObjectURL(value);
        setPoster({ key, url });
      });
    };
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      load();
    });
    observer.observe(host.current);
    return () => {
      disposed = true;
      observer.disconnect();
      release?.();
      if (url) URL.revokeObjectURL(url);
    };
  }, [asset, enabled, key, project]);
  const url = enabled && poster?.key === key ? poster.url : undefined;
  return <span ref={host} className={className} aria-hidden="true">
    {url ? <img src={url} alt="" draggable={false} /> : children}
  </span>;
}
