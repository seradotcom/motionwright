import { describe, expect, it } from "vitest";
import { webVideoDuration, webVideoProblemText, webVideoProgress, webVideoSize, webVideoStatus, type FinishedWebVideo, type WebVideo } from "./webVideo";

const working = (clips: [WebVideo["clips"][number]["state"], number][], joined = 0): WebVideo => ({
  request_id: "r", deliverable_id: "d", revision: 1, phase: "working", joined, total: 200, problem: null, video: null,
  clips: clips.map(([state, done], index) => ({ scene_id: "s" + index, state, done, total: 100 })),
});

describe("video in progress", () => {
  it("moves forward while scenes are recorded and then joined", () => {
    const steps = [
      working([["waiting", 0], ["waiting", 0]]), working([["recording", 50], ["waiting", 0]]),
      working([["ready", 100], ["ready", 100]]), working([["ready", 100], ["ready", 100]], 200),
    ].map(webVideoProgress);
    expect(steps).toEqual([0, 0.225, 0.9, 1]);
  });

  it("says what is happening", () => {
    expect(webVideoStatus(working([["recording", 1], ["waiting", 0]]))).toBe("Recording the scenes");
    expect(webVideoStatus(working([["ready", 100], ["recording", 0]]))).toBe("1 of 2 scenes ready");
    expect(webVideoStatus(working([["ready", 100]]))).toBe("Joining the scenes and the sound");
  });
});

describe("finished video", () => {
  it("shows its length and size at any scale", () => {
    const video = (frames: number) => ({ frames, fps_num: 30, fps_den: 1 }) as FinishedWebVideo;
    expect([1080, 30 * 600, 30 * 5400].map(frames => webVideoDuration(video(frames)))).toEqual(["0:36", "10:00", "1:30:00"]);
    expect([400, 9_570_000, 3_200_000_000].map(webVideoSize)).toEqual(["1 KB", "9.6 MB", "3.2 GB"]);
  });

  it("names the scene that needs a correction", () => {
    expect(webVideoProblemText({ scene_id: "s", code: "scene_did_not_render", detail: "" }, "Opening").title)
      .toBe("“Opening” could not be recorded");
    expect(webVideoProblemText({ scene_id: null, code: "something_new", detail: "" }, null).title)
      .toBe("The video could not be finished");
  });
});
