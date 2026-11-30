import type { ProductionJobProjection, Project } from "./types";

interface MotionRenderWait {
  requestId: string;
  jobRefs: readonly string[];
}

const storagePrefix = "motionwright.original-motion-wait.v1:";
const retainedWaits = new Map<string, MotionRenderWait | null>();
const listeners = new Set<() => void>();

function validJobRef(ref: unknown): ref is string {
  return typeof ref === "string" && /^[\x21-\x7e]{1,512}$/.test(ref);
}

export const motionRenderWaits = {
  read(key: string): MotionRenderWait | null {
    if (!key) return null;
    if (retainedWaits.has(key)) return retainedWaits.get(key) ?? null;
    let wait: MotionRenderWait | null = null;
    try {
      const raw = localStorage.getItem(storagePrefix + key);
      if (raw && raw.length <= 56_000) {
        const value: unknown = JSON.parse(raw);
        if (value && typeof value === "object" && "requestId" in value && "jobRefs" in value
          && typeof value.requestId === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value.requestId)
          && Array.isArray(value.jobRefs) && value.jobRefs.length <= 100
          && value.jobRefs.every(validJobRef) && new Set(value.jobRefs).size === value.jobRefs.length) {
          wait = { requestId: value.requestId, jobRefs: value.jobRefs };
        }
      }
    } catch {
      // The local view can still use live receipts when storage is unavailable.
    }
    if (wait) retainedWaits.set(key, wait);
    return wait;
  },
  save(key: string, wait: MotionRenderWait | null) {
    retainedWaits.set(key, wait);
    try {
      if (wait) localStorage.setItem(storagePrefix + key, JSON.stringify(wait));
      else localStorage.removeItem(storagePrefix + key);
    } catch {
      // Keep the in-session wait when the browser refuses to store it.
    }
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    const syncWait = (event: StorageEvent) => {
      if (event.key === null) retainedWaits.clear();
      else if (event.key.startsWith(storagePrefix)) retainedWaits.delete(event.key.slice(storagePrefix.length));
      else return;
      listener();
    };
    window.addEventListener("storage", syncWait);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", syncWait);
    };
  },
};

export function isOriginalMotionJob(project: Project, profileId: string, requestId: string, job: ProductionJobProjection) {
  const prefix = requestId + ":motion:";
  return job.provider === "driver:motion-canvas" && job.applicability === "current"
    && job.generation === project.generation && job.revision === project.revision
    && job.source_profile_id === profileId && validJobRef(job.job_ref)
    && job.root_request_id.startsWith(prefix) && /^(0|[1-9]\d*):render-start$/.test(job.root_request_id.slice(prefix.length));
}

export function localMotionWaitEnded(job: ProductionJobProjection): boolean {
  return job.provider === "driver:motion-canvas" && job.state === "outcome_unknown"
    && job.last_observation === "outcome_unknown" && job.last_command === "motionwright.motion-canvas.render.wait";
}

export function hasTerminalMotionObservation(job: ProductionJobProjection): boolean {
  return job.last_observation === "observed"
    && (job.state === "succeeded" || job.state === "failed" || job.state === "cancelled");
}
