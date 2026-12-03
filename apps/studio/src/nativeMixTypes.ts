import type { OriginalMixRecipe } from "./deliveryRecipe";

/** Desktop mixer policy; it is deliberately not an editable recipe field. */
export const ORIGINAL_MIX_SAMPLE_PEAK_GUARD_DBFS = -1;

export const ORIGINAL_MIX_WINDOW_FRAMES = 48_000 * 15;
export const MAX_ORIGINAL_MIX_FRAMES = 48_000 * 180;

export type OriginalMixAuditionWindow = { start_frame: number; frame_count: number };

export function validateOriginalMixAuditionWindow(window: OriginalMixAuditionWindow, outputFrames: number) {
  if (!Number.isSafeInteger(outputFrames) || outputFrames > MAX_ORIGINAL_MIX_FRAMES
      || !Number.isSafeInteger(window.start_frame) || window.start_frame < 0
      || !Number.isSafeInteger(window.frame_count) || window.frame_count < 1
      || window.frame_count > ORIGINAL_MIX_WINDOW_FRAMES || window.start_frame > outputFrames - window.frame_count)
    throw new Error("Choose complete samples within a saved mix window of up to 15 seconds.");
}

export interface OriginalMixPreviewOptions extends Pick<OriginalMixRecipe, "sfx_gain_db" | "duck_attenuation_db" | "duck_attack_samples" | "duck_release_samples"> {
  deliverable_profile_id:string;
  music_asset_id:string | null;
  sfx_asset_id:string | null;
  output_window?: OriginalMixAuditionWindow;
  /** Explicit for this audition only. Never written into the saved recipe. */
  owner_attests_preview_rights:boolean;
}
