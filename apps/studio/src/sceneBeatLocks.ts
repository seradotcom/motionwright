import type { Beat, LockKind, Project } from "./types";

export function sceneBeatPropertyLock(project: Project, beatId: string, kinds: LockKind[]) {
  return project.locks.find(lock =>
    (lock.resource === "beat:" + beatId || lock.resource === "narrative-beat:" + beatId) && kinds.includes(lock.kind));
}

export function sceneBeatEditLock(project: Project, beatId: string, before: Beat | undefined, after: Beat | undefined) {
  if (!before || !after) return sceneBeatPropertyLock(project, beatId, ["content", "timing"]);
  const kinds: LockKind[] = [];
  if (before.label !== after.label || before.objective !== after.objective) kinds.push("content");
  if (before.start.num !== after.start.num || before.start.den !== after.start.den
    || before.duration.num !== after.duration.num || before.duration.den !== after.duration.den) kinds.push("timing");
  return sceneBeatPropertyLock(project, beatId, kinds);
}

export function assertSceneBeatEditUnlocked(project: Project, beatId: string, before: Beat | undefined, after: Beat | undefined) {
  const lock = sceneBeatEditLock(project, beatId, before, after);
  if (lock) throw new Error("resource is locked: " + lock.resource + " (" + lock.kind + ")");
}

export function assertSceneBeatRosterUnlocked(project: Project, before: Beat[], after: Beat[]) {
  for (const beat of before) assertSceneBeatEditUnlocked(project, beat.id, beat, after.find(other => other.id === beat.id));
  for (const beat of after) {
    if (!before.some(other => other.id === beat.id)) assertSceneBeatEditUnlocked(project, beat.id, undefined, beat);
  }
}
