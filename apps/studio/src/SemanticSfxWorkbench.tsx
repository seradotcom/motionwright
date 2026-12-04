import type { Change, Project, RationalTime } from "./types";
import type { TimecodeMode } from "./timecode";
import type { CraftSoundPreset } from "./craftLibrary";
import type { TimelineSoundMoveTarget } from "./timelineSelection";
import SemanticSfxEditor from "./SemanticSfxEditor";

// Existing Audio workspace entry point; Project receipts come from the shared mutation gate.
export default function SemanticSfxWorkbench({ project, commit, onSeek, timingRate, timingMode, craftPreset, focusCueId, soundMove, onCueFocused }: {
  project: Project; commit: (change: Change) => Promise<Project>; onSeek: (seconds: number, at: RationalTime) => void;
  timingRate: RationalTime;
  timingMode: TimecodeMode;
  craftPreset?: CraftSoundPreset;
  focusCueId?: string;
  soundMove?: TimelineSoundMoveTarget;
  onCueFocused?: () => void;
}) {
  return <SemanticSfxEditor project={project} commit={commit} onSeek={onSeek} craftPreset={craftPreset}
    timingRate={timingRate} timingMode={timingMode}
    focusCueId={focusCueId} soundMove={soundMove} onCueFocused={onCueFocused} />;
}
