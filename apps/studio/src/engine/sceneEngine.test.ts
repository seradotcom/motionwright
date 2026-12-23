import { describe, expect, it } from "vitest";
import { sceneEngineProgress, sceneEngineStatus, timeLeft, type SceneEngine } from "./sceneEngine";

const engine = (change: Partial<SceneEngine>): SceneEngine => ({ phase: "working", stage: "downloading", done: 0, total: 200_000_000, problem: null, ...change });

describe("bringing the video engine", () => {
  it("never goes back when the files start to be put in place", () => {
    const steps = [engine({ total: 0, stage: null }), engine({ done: 100_000_000 }), engine({ done: 200_000_000 }),
      engine({ stage: "preparing", done: 0 }), engine({ stage: "preparing", done: 200_000_000 }), engine({ phase: "ready" })].map(sceneEngineProgress);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(steps[0]).toBe(0);
    expect(steps.at(-1)).toBe(1);
  });
  it("says how much is here and that a pause loses nothing", () => {
    expect(sceneEngineStatus(engine({ done: 50_000_000 }))).toBe("50 of 200 MB");
    expect(sceneEngineStatus(engine({ total: 0 }))).toBe("Starting the download");
    expect(sceneEngineStatus(engine({ phase: "paused" }))).toContain("continues from where it stopped");
  });
  it("only guesses the time left once it has seen enough", () => {
    expect(timeLeft([{ at: 0, done: 0 }, { at: 1000, done: 5 }], 100)).toBeNull();
    expect(timeLeft([{ at: 0, done: 10 }, { at: 4000, done: 10 }], 100)).toBeNull();
    expect(timeLeft([{ at: 0, done: 0 }, { at: 10_000, done: 10 }], 100)).toBe("About 2 minutes left");
    expect(timeLeft([{ at: 0, done: 0 }, { at: 10_000, done: 50 }], 100)).toBe("Less than a minute left");
  });
});
